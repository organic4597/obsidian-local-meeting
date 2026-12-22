import {mkdir, appendFile, readFile, stat, rename, unlink, chmod} from 'node:fs/promises';
import {dirname} from 'node:path';

export type ErrorLogLevel = 'error' | 'warn';

export interface ErrorLogEntry {
  timestamp: string;
  level: ErrorLogLevel;
  source: string;
  message: string;
  stack?: string;
  sessionId?: string;
  notePath?: string;
  state?: string;
  pluginVersion?: string;
  context?: Record<string, string | number | boolean | null>;
}

export interface ErrorLogRecordInput {
  level?: ErrorLogLevel;
  source: string;
  error: unknown;
  sessionId?: string;
  notePath?: string;
  state?: string;
  pluginVersion?: string;
  context?: Record<string, string | number | boolean | null>;
}

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_STACK_LENGTH = 8000;

/** Redact OAuth tokens, JWTs, bearer tokens and API keys before persisting log text. */
export function redactLogText(text: string): string {
  return text
    .replace(/\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g, 'eyJ[REDACTED_JWT]')
    .replace(/((?:access|refresh|id)_?token["']?\s*[:=]\s*)(["'])([^"']*)\2/gi, '$1$2[REDACTED]$2')
    .replace(/((?:access|refresh|id)_?token\s*[:=]\s*)([^"'\s,}&]+)/gi, '$1[REDACTED]')
    .replace(/(authorization["']?\s*[:=]\s*)(["'])([^"']*)\2/gi, '$1$2[REDACTED]$2')
    .replace(/(authorization["']?\s*[:=]\s*)([^\r\n,}]+)/gi, '$1[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, 'sk-[REDACTED]')
    .replace(/\bhf_[A-Za-z0-9]{8,}\b/g, 'hf_[REDACTED]');
}

function redactContextValue(key:string,value:string):string{
  const redacted=redactLogText(value);
  return /token|secret|authorization|api[-_]?key|cookie/i.test(key)&&redacted===value?'[REDACTED]':redacted;
}

function clamp(text: string, max: number): string {
  const cleaned = redactLogText(text).trim();
  return cleaned.length <= max ? cleaned : cleaned.slice(0, max) + '…';
}

function extractMessageAndStack(error: unknown): {message: string; stack?: string} {
  if (error instanceof Error) {
    const message = clamp(error.message || error.name || 'Unknown error', MAX_MESSAGE_LENGTH);
    const stack = error.stack ? clamp(error.stack, MAX_STACK_LENGTH) : undefined;
    return stack ? {message, stack} : {message};
  }
  const text = typeof error === 'string' ? error : String(error);
  return {message: clamp(text || 'Unknown error', MAX_MESSAGE_LENGTH)};
}

/**
 * Append-only JSONL error logger with bounded size rotation and 0600 permissions.
 * Stored outside the Obsidian Vault so logs never pollute user notes or sync.
 */
export class ErrorLogStore {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    readonly file: string,
    private readonly maxBytes = DEFAULT_MAX_BYTES,
  ) {}

  get backupFile(): string {
    return this.file.endsWith('.jsonl')
      ? this.file.replace(/\.jsonl$/, '.1.jsonl')
      : `${this.file}.1`;
  }

  record(input: ErrorLogRecordInput): Promise<void> {
    const {message, stack} = extractMessageAndStack(input.error);
    const entry: ErrorLogEntry = {
      timestamp: new Date().toISOString(),
      level: input.level ?? 'error',
      source: clamp(input.source || 'general', 80),
      message,
      ...(stack ? {stack} : {}),
      ...(input.sessionId ? {sessionId: clamp(input.sessionId, 120)} : {}),
      ...(input.notePath ? {notePath: clamp(input.notePath, 400)} : {}),
      ...(input.state ? {state: clamp(input.state, 200)} : {}),
      ...(input.pluginVersion ? {pluginVersion: clamp(input.pluginVersion, 40)} : {}),
      ...(input.context && Object.keys(input.context).length ? {context: Object.fromEntries(Object.entries(input.context).map(([key,value])=>[key,typeof value==='string'?redactContextValue(key,value):value]))} : {}),
    };
    const line = JSON.stringify(entry) + '\n';
    const work = this.chain.then(async () => {
      await mkdir(dirname(this.file), {recursive: true, mode: 0o700});
      try {
        const info = await stat(this.file);
        if (info.size + Buffer.byteLength(line, 'utf8') > this.maxBytes) {
          await rename(this.file, this.backupFile);
        }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      await appendFile(this.file, line, {encoding: 'utf8', mode: 0o600});
      await chmod(this.file, 0o600).catch(() => {});
    });
    this.chain = work.catch(() => {});
    return work.catch(() => {});
  }

  async recent(limit = 50): Promise<ErrorLogEntry[]> {
    await this.chain;
    const files = [this.backupFile, this.file];
    const entries: ErrorLogEntry[] = [];
    for (const path of files) {
      let raw: string;
      try {
        raw = await readFile(path, 'utf8');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw e;
      }
      for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as ErrorLogEntry;
          if (parsed && typeof parsed.timestamp === 'string' && typeof parsed.message === 'string') {
            entries.push(parsed);
          }
        } catch {
          // Ignore malformed partial line.
        }
      }
    }
    return entries.slice(-Math.max(1, limit)).reverse();
  }

  async clear(): Promise<void> {
    const work = this.chain.then(async () => {
      for (const path of [this.file, this.backupFile]) {
        try {
          await unlink(path);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
      }
    });
    this.chain = work.catch(() => {});
    await work;
  }
}
