import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {AddressInfo} from 'node:net';
import {
  coerceLocalSummary,
  extractJsonObject,
  fetchLocalLlmModels,
  localLlmRequest,
  localModelCacheKey,
  normalizeLocalLlmUrl,
  requestLocalSummary
} from '../src/local-llm';
import {buildSummaryInstructions,summaryInput,summaryMarkdown} from '../src/ai-summary';
import {Meeting} from '../src/model';

const meeting:Meeting={
  id:'m-local',
  note:'meeting.md',
  directory:'/tmp/m-local',
  started:'2026-10-27T00:00:00Z',
  speakers:{s1:'민수',s2:'지영'},
  segments:[
    {id:'seg1',start:0,end:5000,text:'내일 검토회의를 진행합니다.',speaker:'s1'},
    {id:'seg2',start:6000,end:11000,text:'Cohere Transcribe 모델을 적용하죠.',speaker:'s2'}
  ],
  rendered:{}
};

test('normalizeLocalLlmUrl allows localhost variants and rejects remote or credentialed URLs',()=>{
  assert.equal(normalizeLocalLlmUrl('http://127.0.0.1:11434'),'http://127.0.0.1:11434/v1');
  assert.equal(normalizeLocalLlmUrl('http://127.0.0.1:11434/v1/'),'http://127.0.0.1:11434/v1');
  assert.equal(normalizeLocalLlmUrl('http://localhost:8080/v1'),'http://localhost:8080/v1');
  assert.equal(normalizeLocalLlmUrl('http://[::1]:1234/v1'),'http://[::1]:1234/v1');

  assert.throws(()=>normalizeLocalLlmUrl(''),/주소를 입력/);
  assert.throws(()=>normalizeLocalLlmUrl('https://api.openai.com/v1'),/localhost/);
  assert.throws(()=>normalizeLocalLlmUrl('http://example.com:11434/v1'),/localhost/);
  assert.throws(()=>normalizeLocalLlmUrl('http://192.168.0.10:11434/v1'),/localhost/);
  assert.throws(()=>normalizeLocalLlmUrl('http://user:pass@127.0.0.1:11434/v1'),/인증 정보/);
  assert.throws(()=>normalizeLocalLlmUrl('file:///etc/passwd'),/http/);
});

test('extractJsonObject strips reasoning tags, code fences, and surrounding prose',()=>{
  assert.deepEqual(extractJsonObject('{"summary":"직접 JSON"}'),{summary:'직접 JSON'});
  assert.deepEqual(extractJsonObject('```json\n{"summary":"펜스 JSON"}\n```'),{summary:'펜스 JSON'});
  assert.deepEqual(
    extractJsonObject('<think>내부 추론 {"ignored":true}</think>\n```json\n{"summary":"추론 모델 JSON"}\n```'),
    {summary:'추론 모델 JSON'}
  );
  assert.deepEqual(extractJsonObject('응답입니다:\n{"summary":"설명 포함"}\n감사합니다.'),{summary:'설명 포함'});
  assert.throws(()=>extractJsonObject('JSON이 없는 일반 텍스트'),/JSON 객체/);
});

test('coerceLocalSummary tolerates omitted arrays and noisy small-model fields without weakening validation',()=>{
  const input=summaryInput(meeting,'내일 검토회의를 진행합니다. Cohere Transcribe 모델을 적용합니다.');
  const coerced=coerceLocalSummary({
    summary:'로컬 모델 요약 결과',
    decisions:[{description:'모델 적용 결정',evidence:['seg2','hallucinated-id']},{description:'근거 누락 결정',evidence:[]}],
    tasks:[{title:'검토 문서 작성',assignee:'  ',due:null,evidence:['unknown']}],
    events:[{title:'검토회의',start:'2026-10-28T10:00:00',end:'2026-10-28T09:00:00',whenText:'내일',date:'2026-10-28',endDate:'2026-10-27',evidence:['seg1']}],
    speakerSummaries:[
      {speakerId:'pending',points:[{description:'제외 대상',evidence:['seg1']}]},
      {speakerId:'s1',points:[{description:'잘못된 화자 근거',evidence:['seg2']},{description:'내일 회의 제안',evidence:['seg1']}]}
    ]
  },input);

  assert.equal(coerced.summary,'로컬 모델 요약 결과');
  assert.deepEqual(coerced.decisions[0]!.evidence,['seg2']);
  assert.deepEqual(coerced.decisions[1]!.evidence,['note']);
  assert.equal(coerced.tasks[0]!.assignee,null);
  assert.deepEqual(coerced.tasks[0]!.evidence,['note']);
  assert.equal(coerced.events[0]!.start,null);
  assert.equal(coerced.events[0]!.end,null);
  assert.equal(coerced.events[0]!.date,'2026-10-28');
  assert.equal(coerced.events[0]!.endDate,null);
  assert.deepEqual(coerced.openQuestions,[]);
  assert.deepEqual(coerced.terms,[]);
  assert.equal(coerced.speakerSummaries?.length,1);
  assert.equal(coerced.speakerSummaries![0]!.speakerId,'s1');
  assert.equal(coerced.speakerSummaries![0]!.points.length,1);
  assert.deepEqual(coerced.speakerSummaries![0]!.points[0]!.evidence,['seg1']);
});

test('local LLM client fetches models, never sends authorization, retries response_format, and produces valid markdown',async()=>{
  let seenAuth:string|undefined;
  let completionAttempts=0;
  const server=createServer((req,res)=>{
    if(req.headers.authorization)seenAuth=req.headers.authorization;
    if(req.method==='GET'&&req.url==='/v1/models'){
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify({data:[{id:'qwen2.5:7b'},{id:'mlx-community/Qwen2.5-7B-Instruct-4bit'}]}));
      return;
    }
    if(req.method==='POST'&&req.url==='/v1/chat/completions'){
      let raw='';
      req.setEncoding('utf8');
      req.on('data',chunk=>raw+=chunk);
      req.on('end',()=>{
        completionAttempts++;
        const payload=JSON.parse(raw) as Record<string,unknown>;
        if(completionAttempts===1&&payload.response_format){
          res.writeHead(400,{'content-type':'application/json'});
          res.end(JSON.stringify({error:{message:'unsupported parameter: response_format'}}));
          return;
        }
        assert.equal(payload.model,'qwen2.5:7b');
        assert.equal(payload.stream,false);
        const content='<think>계획 정리</think>\n```json\n'+JSON.stringify({
          summary:'Cohere Transcribe 적용 및 내일 검토회의를 확정했습니다.',
          decisions:[{description:'Cohere Transcribe 모델 적용',evidence:['seg2']}],
          tasks:[{title:'검토회의 준비',assignee:'민수',due:'2026-10-28',evidence:['seg1']}],
          events:[{title:'검토회의',start:null,end:null,whenText:'내일',date:'2026-10-28',endDate:null,evidence:['seg1']}],
          openQuestions:[],
          terms:[{canonicalCandidate:'Cohere Transcribe',observedForms:['Cohere Transcribe'],category:'product',evidence:['seg2']}],
          speakerSummaries:[{speakerId:'s1',points:[{description:'내일 검토회의 일정을 안내함',evidence:['seg1']}]}]
        })+'\n```';
        res.writeHead(200,{'content-type':'application/json'});
        res.end(JSON.stringify({choices:[{message:{role:'assistant',content}}]}));
      });
      return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {port}=server.address() as AddressInfo;
  const baseUrl=`http://127.0.0.1:${port}/v1`;
  try{
    const probe=await localLlmRequest(`${baseUrl}/models`,'GET',{authorization:'Bearer secret-token',accept:'application/json'});
    assert.equal(probe.status,200);
    assert.equal(seenAuth,undefined);

    const models=await fetchLocalLlmModels(baseUrl);
    assert.deepEqual(models.map(m=>m.id),['qwen2.5:7b','mlx-community/Qwen2.5-7B-Instruct-4bit']);

    const input=summaryInput(meeting,'내일 검토회의를 진행합니다. Cohere Transcribe 모델을 적용합니다.');
    const result=await requestLocalSummary(input,baseUrl,'qwen2.5:7b');
    assert.equal(completionAttempts,2);
    assert.equal(result.model,localModelCacheKey('qwen2.5:7b'));
    assert.equal(result.value.events[0]!.date,'2026-10-28');
    const md=summaryMarkdown(result,input,'meeting.md');
    assert.match(md,/Cohere Transcribe 적용/);
    assert.match(md,/### 민수/);
    assert.match(md,/local-meeting:\/\/audio/);
  }finally{
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
});

test('local LLM summary sends the same timedNote input and proximity instructions as OpenAI',async()=>{
  const document='회의 원문\n내 필기';
  const m:Meeting={...structuredClone(meeting),noteTimingSnapshot:document,noteTimings:[{id:'n1',from:6,to:10,start:4000,end:4500,updated:'2026-10-28T00:00:04.000Z',source:'capture-clock',uncertaintyMs:350}]};
  const input=summaryInput(m,document);
  assert.equal(input.timedNotes?.[0]?.text,'내 필기');
  assert.deepEqual(input.timedNotes?.[0]?.nearbySpeech,['seg1','seg2']);
  let sent:{model:string;messages:Array<{role:string;content:string}>}|undefined;
  await requestLocalSummary(input,'http://127.0.0.1:11434/v1','qwen2.5:7b',async(_url,_method,_headers,body)=>{
    sent=JSON.parse(body!) as typeof sent;
    const answer={summary:'요약',decisions:[],tasks:[],events:[],openQuestions:[],terms:[],speakerSummaries:[]};
    return {status:200,headers:{},text:JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(answer)}}]})};
  });
  assert.ok(sent);
  assert.ok(sent!.messages[0]!.content.startsWith(buildSummaryInstructions(input)));
  assert.match(sent!.messages[0]!.content,/시간상 근접함은 관련성이나 사실의 증명이 아니다/);
  const content=JSON.parse(sent!.messages[1]!.content) as {timedNotes?:Array<{text:string;start:number;end:number;uncertaintyMs:number;nearbySpeech:string[]}>};
  assert.equal(content.timedNotes?.[0]?.text,'내 필기');
  assert.equal(content.timedNotes?.[0]?.start,4000);
  assert.equal(content.timedNotes?.[0]?.end,4500);
  assert.equal(content.timedNotes?.[0]?.uncertaintyMs,350);
  assert.deepEqual(content.timedNotes?.[0]?.nearbySpeech,['seg1','seg2']);
});

test('localLlmRequest preserves oversized response error instead of reporting server unavailable',async()=>{
  const server=createServer((_req,res)=>{
    res.writeHead(200,{'content-type':'text/plain'});
    const chunk='a'.repeat(1024*1024);
    for(let i=0;i<9;i++)res.write(chunk);
    res.end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {port}=server.address() as AddressInfo;
  try{
    await assert.rejects(()=>localLlmRequest(`http://127.0.0.1:${port}/v1/chat/completions`,'POST',{},'{}'),/응답이 너무 큽니다/);
  }finally{
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
});

test('local LLM English requests use localized instructions and valid JSON guides',async()=>{
  const input=summaryInput(meeting,'# Meeting Notes\n\n## Notes\n\n- Ship Friday',undefined,undefined,'en');
  let body:any;
  await requestLocalSummary(input,'http://127.0.0.1:11434/v1','test-model',async(_url,_method,_headers,raw)=>{body=JSON.parse(raw!);return {status:200,headers:{},text:JSON.stringify({choices:[{message:{content:JSON.stringify({summary:'Ship Friday.',decisions:[],tasks:[],events:[],openQuestions:[],terms:[],speakerSummaries:[]})}}]})};});
  assert.doesNotMatch(body.messages[0].content,/[가-힣]/);
  assert.match(body.messages[0].content,/Return only one JSON object/);
  const userPayload=JSON.parse(body.messages[1].content);
  assert.equal(userPayload.locale,'en');
  assert.match(userPayload.dateContext.weekdays,/Mon=0/);
  assert.equal(userPayload.document,'# Meeting Notes\n\n## Notes\n\n- Ship Friday');
});
