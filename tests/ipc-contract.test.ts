import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseEvent} from '../src/model';

const FIXTURE_DIR=join(process.cwd(),'tests','fixtures','ipc');

describe('IPC v2 contract fixtures (TypeScript)',()=>{
  it('accepts every canonical valid protocol v2 event',()=>{
    const lines=readFileSync(join(FIXTURE_DIR,'valid-events-v2.jsonl'),'utf8').trim().split('\n');
    assert.ok(lines.length>=10);
    const types=new Set<string>();
    for(const line of lines){
      const parsed=parseEvent(line);
      types.add(parsed.type);
    }
    for(const required of ['hello','ready','capture_clock','status','segment','config_applied','postprocess_stage','speaker_refinement','error','stopped']){
      assert.ok(types.has(required),`missing event type: ${required}`);
    }
  });

  it('rejects every invalid or unsafe event payload',()=>{
    const lines=readFileSync(join(FIXTURE_DIR,'invalid-events-v2.jsonl'),'utf8').trim().split('\n');
    assert.ok(lines.length>=8);
    for(const line of lines){
      assert.throws(()=>parseEvent(line),`expected rejection for: ${line}`);
    }
  });
});
