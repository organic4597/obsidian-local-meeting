import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ErrorLogStore, redactLogText} from '../src/error-log';

test('redactLogText strips bearer tokens, API keys, OAuth tokens and JWT payloads', () => {
  const sample = 'Request failed with Bearer eyJhbGciOiJIUzI1NiJ9.secret and sk-proj-1234567890abcdef and authorization: "topsecret123"';
  const redacted = redactLogText(sample);
  assert.doesNotMatch(redacted, /eyJhbGciOiJIUzI1NiJ9/);
  assert.doesNotMatch(redacted, /sk-proj-1234567890abcdef/);
  assert.doesNotMatch(redacted, /topsecret123/);
  assert.match(redacted, /Bearer \[REDACTED\]/);
  assert.match(redacted, /sk-\[REDACTED\]/);
  const oauth=redactLogText('{"access_token":"at_secret_123","refresh_token":"rt_secret_456","id_token":"idt_secret_789"}');
  assert.doesNotMatch(oauth,/at_secret_123|rt_secret_456|idt_secret_789/);
  const jwt=redactLogText('token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl');
  assert.doesNotMatch(jwt,/eyJzdWIiOiIxMjM0In0/);
  assert.match(jwt,/eyJ\[REDACTED_JWT\]/);
  const authorization=redactLogText('authorization: Bearer secret_token_12345');
  assert.doesNotMatch(authorization,/secret_token_12345/);
  assert.match(authorization,/\[REDACTED\]/);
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
      context:{accessToken:'context_secret_token',refreshToken:'hf_contextsecret123',safe:'value'},
    });
    const initial = await store.recent(10);
    assert.equal(initial.length, 1);
    assert.equal(initial[0]!.source, 'ai-summary');
    assert.equal(initial[0]!.notePath, '회의/테스트.md');
    assert.doesNotMatch(initial[0]!.message, /secret_token_12345/);
    assert.ok(initial[0]!.stack);
    assert.deepEqual(initial[0]!.context,{accessToken:'[REDACTED]',refreshToken:'hf_[REDACTED]',safe:'value'});
    assert.doesNotMatch(JSON.stringify(initial[0]),/Bearer secret_token_12345/);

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
