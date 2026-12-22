import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appendInputWarning,INPUT_WARNING_MARKER,mergeInputErrorRanges,parseInputErrorRanges} from '../src/audio-input-warning';

test('input error ranges are validated, deduplicated and rendered once',()=>{
 assert.deepEqual(parseInputErrorRanges('bad'),[]);
 assert.deepEqual(parseInputErrorRanges([{startMs:1000,endMs:1500,status:'overflow\n'},{startMs:-1,endMs:2},{startMs:2,endMs:1},null]),[{startMs:1000,endMs:1500,status:'overflow'}]);
 const merged=mergeInputErrorRanges([{startMs:0,endMs:100}],[{startMs:0,endMs:100},{startMs:200,endMs:300}]);
 assert.deepEqual(merged,[{startMs:0,endMs:100},{startMs:200,endMs:300}]);
 const note='# 회의록\n\n## 필기\n\n내 메모';
 const once=appendInputWarning(note,merged);
 assert.match(once,/확인 필요/);
 assert.match(once,/00:00:00–00:00:00/);
 assert.ok(once.includes(INPUT_WARNING_MARKER));
 assert.equal(appendInputWarning(once,merged),once);
 assert.equal(appendInputWarning(note,[]),note);
});
