import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ErrorLogStore, redactLogText} from '../src/error-log';

test('redactLogText strips bearer tokens, OpenAI keys, and authorization headers', () => {
  const sample = 'Request failed with Bearer eyJhbGciOiJIUzI1NiJ9.secret and sk-proj-1234567890abcdef and authorization: "topsecret123"';
  const redacted = redactLogText(sample);
  assert.doesNotMatch(redacted, /eyJhbGciOiJIUzI1NiJ9/);
  assert.doesNotMatch(redacted, /sk-proj-1234567890abcdef/);
  assert.doesNotMatch(redacted, /topsecret123/);
  assert.match(redacted, /Bearer \[REDACTED\]/);
  assert.match(redacted, /sk-\[REDACTED\]/);
});

test('ErrorLogStore records entries with stack traces, rotates on size limit, and clears cleanly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lm-errlog-'));
  try {
    const store = new ErrorLogStore(join(root, 'logs', 'error-log.jsonl'), 600);
    await store.record({
      source: 'ai-summary',
      error: new Error('Bearer secret_token_12345 failed'),
      sessionId: 'sess-1',
      notePath: '회의/테스트.md',
      state: 'OpenAI 문서 정리 중',
      pluginVersion: '0.17.1',
    });
    const initial = await store.recent(10);
    assert.equal(initial.length, 1);
    assert.equal(initial[0]!.source, 'ai-summary');
    assert.equal(initial[0]!.notePath, '회의/테스트.md');
    assert.doesNotMatch(initial[0]!.message, /secret_token_12345/);
    assert.ok(initial[0]!.stack);

    // Trigger rotation by writing multiple entries beyond 600 bytes.
    for (let i = 0; i < 6; i++) {
      await store.record({
        source: 'worker',
        error: `오류 메시지 ${i} ${'x'.repeat(120)}`,
        level: i % 2 === 0 ? 'error' : 'warn',
      });
    }
    const backupStat = await stat(store.backupFile);
    assert.ok(backupStat.size > 0);

    const recent = await store.recent(10);
    assert.ok(recent.length >= 2);
    assert.match(recent[0]!.message, /오류 메시지 5/);

    await store.clear();
    assert.deepEqual(await store.recent(10), []);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});
