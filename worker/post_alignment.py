"""Native Cohere word timing helper: immutable text, exact character offsets."""
import json
from pathlib import Path

try:
    from .i18n import t
except ImportError:
    from i18n import t


def offsets(text,words,start_ms,end_ms):
    import unicodedata
    kept=lambda ch:ch=="'" or unicodedata.category(ch).startswith(('L','N'))
    positions=[i for i,ch in enumerate(text) if kept(ch)];clean=''.join(text[i] for i in positions);cursor=0;out=[]
    for word in words:
        token=''.join(ch for ch in word.text if kept(ch));index=clean.find(token,cursor)
        if not token or index<0:raise ValueError(t('정렬 결과가 원문과 일치하지 않습니다.'))
        a=start_ms+round(float(word.start_time)*1000);b=start_ms+round(float(word.end_time)*1000)
        if a<start_ms-100 or b>end_ms+300 or b<a or out and a<out[-1]['start']-100:raise ValueError(t('정렬 시간이 음성 범위를 벗어났습니다.'))
        a=max(start_ms,min(end_ms,a));b=min(end_ms,max(a,b))
        out.append({'from':positions[index],'to':positions[index+len(token)-1]+1,'start':a,'end':b});cursor=index+len(token)
    if cursor<len(clean):raise ValueError(t('정렬에서 일부 문자가 누락됐습니다.'))
    return out


def native_align(root,turns=None):
    """Reuse word timings produced natively by Cohere Transcribe 2."""
    root=Path(root);native_path=root/'native-alignment.json';transcript_path=root/'transcript.json'
    if not native_path.exists() or not transcript_path.exists():return None
    saved=json.loads(native_path.read_text()).get('segments',{})
    if not isinstance(saved,dict):return None
    segments=json.loads(transcript_path.read_text()).get('segments',[])
    results={}
    for s in segments:
        if not s.get('text','').strip():continue
        if turns is not None:
            duration={}
            for t in turns:
                overlap=max(0,min(s['end'],t['end'])-max(s['start'],t['start']))
                duration[t['speaker']]=duration.get(t['speaker'],0)+overlap
            if sum(ms>=250 for ms in duration.values())<2:continue
        entry=saved.get(s['id'])
        if entry and entry.get('text')==s['text']:
            results[s['id']]=entry
    return results
