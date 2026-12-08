import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scanIncompleteSessions} from '../src/recovery-scan';

describe('scanIncompleteSessions',()=>{
  it('detects interrupted ASR, failed diarization, and uncommitted previews while skipping completed or corrupt sessions',async()=>{
    const root=await mkdtemp(join(tmpdir(),'lm-recover-scan-'));
    try{
      const doneDir=join(root,'s-done');
      const asrDir=join(root,'s-asr');
      const diaDir=join(root,'s-dia');
      const ghostDir=join(root,'s-ghost');
      const corruptDir=join(root,'s-corrupt');
      for(const d of [doneDir,asrDir,diaDir,ghostDir,corruptDir])await mkdir(d,{recursive:true});

      await writeFile(join(doneDir,'meeting.json'),JSON.stringify({id:'s-done',note:'Meetings/done.md',started:'2026-12-08T01:00:00Z',pipelineVersion:3,presentation:'document',speakerPassId:'p1',segments:[]}));
      await writeFile(join(doneDir,'postprocess-v1.json'),JSON.stringify({schemaVersion:1,stages:{asr:{status:'succeeded'},diarization:{status:'succeeded'},commit:{status:'succeeded'}}}));

      await writeFile(join(asrDir,'meeting.json'),JSON.stringify({id:'s-asr',note:'Meetings/asr.md',started:'2026-12-08T02:00:00Z',pipelineVersion:3,presentation:'ghost',segments:[]}));
      await writeFile(join(asrDir,'postprocess-v1.json'),JSON.stringify({schemaVersion:1,stages:{asr:{status:'running'}}}));

      await writeFile(join(diaDir,'meeting.json'),JSON.stringify({id:'s-dia',note:'Meetings/dia.md',started:'2026-12-08T04:00:00Z',pipelineVersion:3,presentation:'ghost',segments:[]}));
      await writeFile(join(diaDir,'postprocess-v1.json'),JSON.stringify({schemaVersion:1,stages:{asr:{status:'succeeded'},diarization:{status:'failed'}}}));

      await writeFile(join(ghostDir,'meeting.json'),JSON.stringify({id:'s-ghost',note:'Meetings/ghost.md',started:'2026-12-08T03:00:00Z',pipelineVersion:3,presentation:'ghost',speakerPassId:'p2',segments:[]}));

      await writeFile(join(corruptDir,'meeting.json'),'{not valid json');

      const found=await scanIncompleteSessions({
        's-done':{directory:doneDir,notes:[{path:'Meetings/done.md',role:'source'}]},
        's-asr':{directory:asrDir,notes:[{path:'Meetings/asr.md',role:'source'}]},
        's-dia':{directory:diaDir,notes:[{path:'Meetings/dia-renamed.md',role:'source'}]},
        's-ghost':{directory:ghostDir,notes:[{path:'Meetings/ghost.md',role:'source'}]},
        's-corrupt':{directory:corruptDir,notes:[]}
      });

      assert.deepEqual(found.map(x=>[x.sessionId,x.reason,x.notePath]),[
        ['s-dia','interrupted-postprocess','Meetings/dia-renamed.md'],
        ['s-ghost','uncommitted-preview','Meetings/ghost.md'],
        ['s-asr','interrupted-asr','Meetings/asr.md']
      ]);
    }finally{
      await rm(root,{recursive:true,force:true});
    }
  });

  it('treats completed diarizationEnabled=false sessions as complete and flags uncommitted ones as uncommitted-preview',async()=>{
    const root=await mkdtemp(join(tmpdir(),'lm-recover-nodia-'));
    try{
      const doneDir=join(root,'s-nodia-done');
      const ghostDir=join(root,'s-nodia-ghost');
      await mkdir(doneDir,{recursive:true});
      await mkdir(ghostDir,{recursive:true});
      await writeFile(join(doneDir,'meeting.json'),JSON.stringify({id:'s-nodia-done',note:'Meetings/nodia.md',started:'2026-12-09T01:00:00Z',pipelineVersion:3,diarizationEnabled:false,presentation:'document',segments:[]}));
      await writeFile(join(ghostDir,'meeting.json'),JSON.stringify({id:'s-nodia-ghost',note:'Meetings/nodia-ghost.md',started:'2026-12-09T02:00:00Z',pipelineVersion:3,diarizationEnabled:false,presentation:'ghost',segments:[]}));
      const found=await scanIncompleteSessions({
        's-nodia-done':{directory:doneDir,notes:[{path:'Meetings/nodia.md',role:'source'}]},
        's-nodia-ghost':{directory:ghostDir,notes:[{path:'Meetings/nodia-ghost.md',role:'source'}]}
      });
      assert.deepEqual(found.map(x=>[x.sessionId,x.reason]),[['s-nodia-ghost','uncommitted-preview']]);
    }finally{
      await rm(root,{recursive:true,force:true});
    }
  });
});
