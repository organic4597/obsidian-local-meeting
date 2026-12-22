import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {ProcessSupervisor} from '../src/ipc/process-supervisor';

describe('ProcessSupervisor',()=>{
  it('runs a short-lived command and captures stdout/stderr',async()=>{
    const sup=new ProcessSupervisor();
    const res=await sup.run({
      command:'python3',
      args:['-c','import sys; data=sys.stdin.read(); print("echo:"+data.strip()); sys.stderr.write("diag")'],
      stdin:'hello\n',
      timeoutMs:5000
    });
    assert.equal(res.code,0);
    assert.equal(res.stdout.trim(),'echo:hello');
    assert.equal(res.stderr,'diag');
    assert.equal(sup.activeCount,0);
  });

  it('preserves split UTF-8 in JSON and diagnostics at the byte limit',async()=>{
    const json=JSON.stringify({term:'한글🎙'});
    const script=[
      'import os,sys,time',
      'data=sys.argv[1].encode("utf-8")',
      'for byte in data:',
      '    os.write(1,bytes([byte]))',
      '    os.write(2,bytes([byte]))',
      '    time.sleep(0.01)'
    ].join('\n');
    const result=await new ProcessSupervisor().run({
      command:'python3',args:['-c',script,json],timeoutMs:5000,
      maxStdoutBytes:Buffer.byteLength(json),maxStderrBytes:Buffer.byteLength(json)
    });
    assert.deepEqual(JSON.parse(result.stdout),{term:'한글🎙'});
    assert.equal(result.stderr,json);
  });

  it('counts UTF-8 bytes and drops an incomplete leading character from the diagnostic tail',async()=>{
    const sup=new ProcessSupervisor();
    const opts={command:'python3',args:['-c','import sys; sys.stdout.write("한글"); sys.stderr.write("한글")'],timeoutMs:5000};
    assert.equal((await sup.run({...opts,maxStderrBytes:5})).stderr,'글');
    assert.equal((await sup.run({...opts,maxStderrBytes:0})).stderr,'');
    await assert.rejects(sup.run({...opts,maxStdoutBytes:5,overflowMessage:'too large'}),/too large/);
  });

  it('escalates from SIGTERM to SIGKILL when a timed-out child ignores SIGTERM',async()=>{
    const sup=new ProcessSupervisor();
    const started=Date.now();
    await assert.rejects(
      sup.run({
        command:'python3',
        args:['-c','import signal,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(30)'],
        timeoutMs:150,
        killGraceMs:150,
        timeoutMessage:'timed out'
      }),
      /timed out/
    );
    // Wait briefly for SIGKILL escalation to reap child and clear tracking set.
    const deadline=Date.now()+2000;
    while(sup.activeCount>0&&Date.now()<deadline)await new Promise(r=>setTimeout(r,30));
    assert.equal(sup.activeCount,0);
    assert.ok(Date.now()-started<3000);
  });

  it('aborts and cleans up when stdout exceeds maxStdoutBytes',async()=>{
    const sup=new ProcessSupervisor();
    await assert.rejects(
      sup.run({
        command:'python3',
        args:['-c','print("x"*50000)'],
        timeoutMs:5000,
        maxStdoutBytes:1024,
        killGraceMs:100,
        overflowMessage:'too large'
      }),
      /too large/
    );
    const deadline=Date.now()+2000;
    while(sup.activeCount>0&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20));
    assert.equal(sup.activeCount,0);
  });

  it('disposeAll terminates tracked long-running children including SIGTERM-ignoring ones',async()=>{
    const sup=new ProcessSupervisor();
    const child=sup.spawn('python3',['-c','import signal,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(30)']);
    assert.equal(sup.activeCount,1);
    const closed=new Promise<void>(resolve=>child.once('close',()=>resolve()));
    // Wait briefly so Python installs the SIGTERM handler before disposeAll runs.
    await new Promise(r=>setTimeout(r,100));
    sup.disposeAll(150);
    await closed;
    assert.equal(sup.activeCount,0);
  });
});
