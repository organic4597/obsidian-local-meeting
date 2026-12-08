import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {SilenceMonitor} from '../src/audio-health';

describe('SilenceMonitor',()=>{
  it('warns once after 3 seconds of continuous silence on startup',()=>{
    const monitor=new SilenceMonitor('microphone',3);
    assert.equal(monitor.observe({samples:16000,sampleRate:16000,rmsDbfs:-120,peakDbfs:-120}),'ok');
    assert.equal(monitor.observe({samples:32000,sampleRate:16000,rmsDbfs:-120,peakDbfs:-120}),'ok');
    assert.equal(monitor.observe({samples:48000,sampleRate:16000,rmsDbfs:-120,peakDbfs:-120}),'silent');
    assert.equal(monitor.isSilentWarningActive,true);
    // Does not repeat warning while still silent.
    assert.equal(monitor.observe({samples:64000,sampleRate:16000,rmsDbfs:-120,peakDbfs:-120}),'ok');
    assert.match(monitor.warningMessage(),/마이크 권한/);
  });

  it('clears warning when audible audio arrives later',()=>{
    const monitor=new SilenceMonitor('system',3);
    assert.equal(monitor.observe({samples:48000,sampleRate:16000,rmsDbfs:-120,peakDbfs:-120}),'silent');
    assert.match(monitor.warningMessage(),/시스템 오디오 기록 권한/);
    assert.equal(monitor.observe({samples:64000,sampleRate:16000,rmsDbfs:-32,peakDbfs:-20}),'recovered');
    assert.equal(monitor.isSilentWarningActive,false);
  });

  it('never warns for mid-meeting silence once audio was heard',()=>{
    const monitor=new SilenceMonitor('microphone',3);
    assert.equal(monitor.observe({samples:16000,sampleRate:16000,rmsDbfs:-35,peakDbfs:-18}),'ok');
    assert.equal(monitor.observe({samples:160000,sampleRate:16000,rmsDbfs:-120,peakDbfs:-120}),'ok');
    assert.equal(monitor.isSilentWarningActive,false);
  });
});
