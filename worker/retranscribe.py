"""Bounded offline candidates. Never rewrites accepted text, speakers or user notes."""
import hashlib,json,time,contextlib,sys,wave
from pathlib import Path
from quality import write_atomic

try:
    from .i18n import configure,get_language,is_supported,language_code,set_language,t
except ImportError:
    from i18n import configure,get_language,is_supported,language_code,set_language,t

def reason(s):
    if s.get('suspect'):return t('사용자가 표시한 의심 구간')
    if s.get('streamRewrites',0)>=2:return t('스트리밍 결과 반복 변경')
    text=s.get('rawText',s.get('text',''))
    import re
    if re.search(r'(.{2,20}?)\1{3,}',text):return t('반복 인식 의심')
    return ''

def run(root,session,context='',ids=None,budget=180,limit=64,segments_override=None,output_root=None,language=None,locale_dirs=None,priority_ids=None,additional=None):
    if locale_dirs:configure(locale_dirs)
    if language is None:language=get_language()
    if not is_supported(language):language='ko'
    asr_language=language_code(language)
    context=''  # Vocabulary lists are never decoder prompts (prompt echo risk).
    root=Path(root);source=json.loads((root/'transcript.json').read_text());segments=source['segments'] if segments_override is None else segments_override;out=Path(output_root) if output_root else root;out.mkdir(parents=True,exist_ok=True);path=out/'retranscription.json'
    try:saved=json.loads(path.read_text())
    except FileNotFoundError:saved={'schemaVersion':1,'items':{}}
    if saved.get('schemaVersion')!=1 or not isinstance(saved.get('items'),dict):raise ValueError(t('재전사 후보 형식을 확인해 주세요.'))
    priority=set(priority_ids or ())
    jobs=[]
    for s in segments:
        if (ids is None and reason(s) or ids is not None and s['id'] in ids) and s.get('text','').strip() and .18<= (s['end']-s['start'])/1000<=24:
            jobs.append({'id':s['id'],'start':s['start'],'end':s['end'],'sourceText':s['text'],'rawText':s.get('rawText',s['text']),'reason':reason(s) or t('사용자 요청'),'kind':'segment','rank':0 if s['id'] in priority else 1 if s.get('suspect') else 2})
    known={job['id'] for job in jobs}
    for item in additional or ():
        if not isinstance(item,dict) or not isinstance(item.get('id'),str) or item['id'] in known:continue
        if not isinstance(item.get('start'),(int,float)) or not isinstance(item.get('end'),(int,float)) or not .16<=(item['end']-item['start'])/1000<=24:continue
        neighbors=item.get('neighbors')
        if neighbors is None:
            neighbors=[s.get('text','') for s in segments if s.get('text','').strip() and s.get('end',0)>=item['start']-2000 and s.get('start',0)<=item['end']+2000]
        jobs.append({'id':item['id'],'start':item['start'],'end':item['end'],'sourceText':'','rawText':'','reason':item.get('reason') or t('누락 의심 구간'),'kind':'gap','rank':3,'neighbors':[text for text in neighbors if isinstance(text,str)],'meta':{k:item[k] for k in ('speaker','speechMs','ratio','windowStart','windowEnd') if k in item}})
        known.add(item['id'])
    jobs.sort(key=lambda job:(job['rank'],job['start'],job['id']))
    began=time.monotonic();completed=0;pending=[]
    import numpy as np
    with wave.open(str(root/'recording.wav'),'rb') as w:
        if (w.getframerate(),w.getnchannels(),w.getsampwidth())!=(16000,1,2):raise ValueError('PCM16 16kHz mono required')
        duration=w.getnframes()/16
        def audio(a,b):w.setpos(round(a*16));return np.frombuffer(w.readframes(round((b-a)*16)),dtype='<i2').astype(np.float32)/32768
        for job in jobs:
            ident=job['id'];signature=hashlib.sha256(json.dumps([job['start'],job['end'],job['rawText'],context],ensure_ascii=False).encode()).hexdigest()
            old=saved['items'].get(ident)
            if old and old.get('signature')==signature and (ids is None or job['kind']=='gap'):continue
            if job['kind']=='gap':
                filtered=saved.get('filtered',{}).get(ident)
                if filtered and filtered.get('signature')==signature:continue
            if completed>=limit or time.monotonic()-began>=budget:pending.append(ident);continue
            a,b=job['start'],job['end'];lo=max(0,a-2000);hi=min(duration,b+2000)
            try:
                with contextlib.redirect_stdout(sys.stderr):
                    target=session.transcribe((audio(a,b),16000),language=asr_language,context=context,max_new_tokens=512).text.strip()
                    extended=session.transcribe((audio(lo,hi),16000),language=asr_language,context=context,max_new_tokens=640).text.strip()
                if job['kind']=='gap':
                    from missed_speech import acceptable_text
                    if not acceptable_text(target,job['neighbors']):
                        saved.setdefault('filtered',{})[ident]={'signature':signature,'text':target,'reason':t('이웃 발언과 겹치거나 근거가 약함')}
                        saved.get('errors',{}).pop(ident,None);completed+=1;write_atomic(path,saved);continue
                    saved['items'][ident]={'signature':signature,'sourceText':'','text':target,'start':a,'end':b,'contextStart':lo,'contextEnd':hi,'contextText':extended,'reason':job['reason'],'state':'candidate','kind':'gap',**job.get('meta',{})}
                else:
                    saved['items'][ident]={'signature':signature,'sourceText':job['sourceText'],'text':target,'start':a,'end':b,'contextStart':lo,'contextEnd':hi,'contextText':extended,'reason':job['reason'],'state':'candidate'}
                completed+=1;saved.get('errors',{}).pop(ident,None)
            except Exception as e:
                saved.setdefault('errors',{})[ident]=str(e);pending.append(ident)
            write_atomic(path,saved)
    saved['pending']=pending;write_atomic(path,saved);return saved

if __name__=='__main__':
    import argparse,os
    os.environ.update(HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1')
    p=argparse.ArgumentParser();p.add_argument('--session',required=True);p.add_argument('--model',required=True);p.add_argument('--id',required=True);p.add_argument('--request');p.add_argument('--output-root');p.add_argument('--language');p.add_argument('--locale-dir',action='append',default=[]);a=p.parse_args()
    if a.locale_dir:configure(a.locale_dir)
    with contextlib.redirect_stdout(sys.stderr):
        from asr_backend import load_asr_backend
        root=Path(a.session);config=json.loads((root/'pipeline.json').read_text());language=a.language or config.get('language','ko')
        if not is_supported(language):language='ko'
        set_language(language)
        session=load_asr_backend(a.model,transcript_mode=config.get('transcriptMode','clean'));override=None
        if a.request:
            request=Path(a.request)
            if request.stat().st_size>100000:raise ValueError(t('재전사 요청이 너무 큽니다.'))
            item=json.loads(request.read_text())
            if item.get('id')!=a.id or not isinstance(item.get('text'),str) or len(item['text'])>10000 or not isinstance(item.get('start'),(int,float)) or not isinstance(item.get('end'),(int,float)) or item['start']<0 or not 0<item['end']-item['start']<=24000:raise ValueError(t('재전사 요청 범위가 잘못됐습니다.'))
            override=[item]
        result=run(root,session,'',ids=[a.id],limit=1,segments_override=override,output_root=a.output_root,language=language,locale_dirs=a.locale_dir)
    print(json.dumps(result,ensure_ascii=False))
