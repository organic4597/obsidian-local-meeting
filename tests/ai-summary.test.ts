import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requestSummary,responseText,summaryInput,summaryMarkdown,validateSummary,chooseSummaryPath,validateSpeakerEvidence,buildSummaryInstructions} from '../src/ai-summary';
import {Meeting} from '../src/model';
const value={summary:'검토를 진행했습니다.',decisions:[{description:'수정본 검토',evidence:['a']}],tasks:[{title:'자료 확인',assignee:null,due:null,evidence:['note']}],events:[{title:'다음 회의',start:null,end:null,whenText:'다음 주',evidence:['a']}],openQuestions:[],terms:[]};
const meeting:Meeting={id:'m',note:'meeting.md',directory:'/tmp/m',started:'2026-10-28T00:00:00Z',speakers:{},segments:[{id:'a',start:0,end:5000,text:'과거 ASR 텍스트',speaker:'speaker_1'}],rendered:{}};
const sse=(v:unknown)=>`data: ${JSON.stringify({type:'response.output_text.delta',delta:JSON.stringify(v)})}\n\ndata: ${JSON.stringify({type:'response.completed',response:{status:'completed'}})}\n\n`;
test('OpenAI summary sends current edited document with supported OAuth request contract',async()=>{const input=summaryInput(meeting,'직접 고친 회의 내용과 필기');const r=await requestSummary(input,'synthetic-model','synthetic-bearer',async(url,method,headers,body)=>{assert.equal(url,'https://api.openai.com/v1/responses');const req=JSON.parse(body!);assert.equal(req.store,false);assert.equal(req.stream,true);assert.equal(req.max_output_tokens,undefined);assert.equal(req.input[0].role,'user');assert.match(req.input[0].content,/직접 고친/);assert.doesNotMatch(req.input[0].content,/과거 ASR 텍스트/);return {status:200,headers:{},text:sse(value)};});assert.equal(r.value.tasks[0]!.assignee,null);assert.doesNotMatch(summaryMarkdown(r,input,'meeting.md'),/담당: 미정|근거:/);});
test('incomplete SSE and late usage failures never become a saved success',()=>{assert.throws(()=>responseText('data: {"type":"response.output_text.delta","delta":"partial"}\n\n'));assert.throws(()=>responseText(sse(value)+'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n'),/사용 한도/);});
test('invented evidence IDs and invalid exact event times are rejected',()=>{assert.throws(()=>validateSummary({...value,decisions:[{description:'없는 결정',evidence:['invented']}]},new Set(['a'])));assert.throws(()=>validateSummary({...value,events:[{...value.events[0],start:'2026-10-28T10:00:00',end:'2026-10-28T11:00:00'}]},new Set(['a'])));});
test('edits change summary source hash while preserving input note',()=>{const before='회의 원문';const first=summaryInput(meeting,before),second=summaryInput(meeting,before+' 추가 필기');assert.notEqual(first.sourceHash,second.sourceHash);assert.equal(before,'회의 원문');});

test('summary input includes timed notes with nearby speech and source hash follows note timing changes',async()=>{
 const document='회의 원문\n내 필기';
 const m:Meeting={...structuredClone(meeting),noteTimingSnapshot:document,noteTimings:[{id:'n1',from:6,to:10,start:4000,end:4500,updated:'2026-10-28T00:00:04.000Z',source:'capture-clock',uncertaintyMs:350}]};
 const input=summaryInput(m,document);
 assert.equal(input.timedNotes?.length,1);
 assert.equal(input.timedNotes![0]!.text,'내 필기');
 assert.equal(input.timedNotes![0]!.start,4000);
 assert.equal(input.timedNotes![0]!.end,4500);
 assert.equal(input.timedNotes![0]!.uncertaintyMs,350);
 assert.deepEqual(input.timedNotes![0]!.nearbySpeech,['a']);
 const moved=structuredClone(m);moved.noteTimings![0]!.start=4100;
 const changed=summaryInput(moved,document);
 assert.notEqual(input.sourceHash,changed.sourceHash);
 assert.equal(summaryInput(structuredClone(m),document).sourceHash,input.sourceHash);
 let sent:Record<string,any>|undefined;
 await requestSummary(input,'synthetic-model','synthetic-bearer',async(_url,_method,_headers,body)=>{sent=JSON.parse(body!);return {status:200,headers:{},text:sse(value)};});
 assert.match(sent!.instructions,/시간상 근접함은 관련성이나 사실의 증명이 아니다/);
 const content=JSON.parse(sent!.input[0].content) as {timedNotes?:Array<{text:string;nearbySpeech:string[];overlappingSpeech:string[]}>};
 assert.equal(content.timedNotes?.[0]?.text,'내 필기');
 assert.deepEqual(content.timedNotes?.[0]?.nearbySpeech,['a']);
 assert.deepEqual(content.timedNotes?.[0]?.overlappingSpeech,['a']);
});

test('generated text cannot render third-party images or raw HTML in summary notes',()=>{const input=summaryInput(meeting,'원문');const result={sourceHash:input.sourceHash,model:'test',created:'now',value:{...value,summary:'![원문](https://example.test/pixel) <img src="https://example.test/other">'}};const md=summaryMarkdown(result,input,'meeting.md');assert.ok(md.includes('\\!\\[원문\\]'));assert.ok(md.includes('&lt;img'));assert.ok(!md.includes('<img'));});

test('evidence excerpts come from the current editor rather than stale ASR fields',()=>{const m=structuredClone(meeting);m.anchors={a:{from:0,to:9,locked:true}};const input=summaryInput(m,'사용자 수정 대사와 별도 메모');assert.equal(input.sources[0]!.text,'사용자 수정 대사');assert.ok(!JSON.stringify(input).includes('과거 ASR 텍스트'));});

test('new summaries allocate a fresh readable note while matching cached summaries preserve edited notes',()=>{const base='회의 - 회의 정리.md',prior={sourceHash:'old',model:'model',note:base,created:'now',stale:false};assert.equal(chooseSummaryPath(base,prior,'new','model',p=>p===base),'회의 - 회의 정리 2.md');assert.equal(chooseSummaryPath(base,prior,'old','model',p=>p===base),base);assert.equal(chooseSummaryPath(base,prior,'old','other-model',p=>p===base),'회의 - 회의 정리 2.md');});

 test('person summaries reject evidence from another person and retain playback links',()=>{
 const input={sourceHash:'h',started:'2026-11-03T00:00:00Z',document:'수정한 발언',sources:[{id:'a',start:0,end:5000,speaker:'민수',speakerId:'s1'},{id:'b',start:9000,end:12000,speaker:'지영',speakerId:'s2'}]};
 const good={...value,speakerSummaries:[{speakerId:'s1',points:[{description:'검토를 제안함',evidence:['a']}]}]};validateSpeakerEvidence(good,input);
 const md=summaryMarkdown({sourceHash:'h',created:'now',model:'test',value:good},input,'meeting.md');assert.match(md,/인물별 발언 요약/);assert.match(md,/### 민수/);assert.match(md,/local-meeting:\/\/audio/);
 assert.throws(()=>validateSpeakerEvidence({...good,speakerSummaries:[{speakerId:'s1',points:[{description:'다른 사람 의견',evidence:['b']}]}]},input),/일치/);
 assert.throws(()=>validateSummary({...value,speakerSummaries:[{speakerId:'s1',points:[]}]},new Set(['a'])),/인물별/);
 });

test('English summary input, instructions, cache identity, and markdown are localized',()=>{
  const input=summaryInput(meeting,'# 12-16 Meeting Notes\n\n## Notes\n\n- Ship Friday',undefined,undefined,'en');
  assert.equal(input.locale,'en');
  assert.notEqual(input.sourceHash,summaryInput(meeting,'# 12-16 Meeting Notes\n\n## Notes\n\n- Ship Friday',undefined,undefined,'ko').sourceHash);
  const instructions=buildSummaryInstructions(input);
  assert.match(instructions,/English/);
  assert.doesNotMatch(instructions,/[가-힣]/);
  const result={sourceHash:input.sourceHash,model:'test',created:'now',value:{summary:'Ship on Friday.',decisions:[{description:'Ship Friday',evidence:['a']}],tasks:[{title:'Share notes',assignee:'Minsoo',due:'Friday',evidence:['a']}],events:[],openQuestions:[],terms:[],speakerSummaries:[]}};
  const md=summaryMarkdown(result,input,'meeting.md');
  for(const heading of ['# Meeting Summary','## Summary','## Decisions','## Tasks','## Events','## Open Questions'])assert.ok(md.includes(heading),heading);
  assert.match(md,/Assignee: Minsoo/);
  assert.match(md,/Due: Friday/);
  assert.doesNotMatch(md,/[가-힣]/);
});
