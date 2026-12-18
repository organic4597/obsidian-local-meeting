import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {supportFile,supportSetComplete,supportStatus} from '../src/support-files';
import {readInstalledBundle} from '../src/asr-bundle';

async function seedSupport(home:string, version:string){
  const root=join(home,'Library','Application Support','obsidian-local-meeting','runtime','support',version);
  for(const rel of ['worker/main.py','worker/i18n.py','worker/locales/en.json','locales/en.json']){
    const full=join(root,rel);
    await mkdir(join(full,'..'),{recursive:true});
    await writeFile(full,`${version}:${rel}\n`);
  }
  return root;
}

test('E5: paired rollback from 0.23.0 to 0.22.0 resolves matching support tree without mixing versions',async()=>{
  const tmp=await mkdtemp(join(tmpdir(),'lm-e5-ts-'));
  try{
    const home=join(tmp,'home');
    const plugin=join(tmp,'plugin');
    await mkdir(plugin,{recursive:true});
    await seedSupport(home,'0.22.0');
    await seedSupport(home,'0.23.0');
    const runtimeDir=join(home,'Library','Application Support','obsidian-local-meeting','runtime');
    const req=['worker/main.py','worker/i18n.py','worker/locales/en.json','locales/en.json'];

    // On 0.23.0
    assert.equal(supportStatus(plugin,home,'0.23.0',req).state,'ok');
    assert.match(supportFile(plugin,home,'0.23.0','worker/main.py',true),/support\/0\.23\.0\/worker\/main\.py$/);

    // Roll back plugin + receipt to 0.22.0 pair (even while 0.23.0 support folder stays or is removed).
    await writeFile(join(runtimeDir,'installation.json'),JSON.stringify({
      schemaVersion:1,version:'0.22.0',bundleVersion:'1.0.0',recipe:{id:'r1',bundleVersion:'1.0.0'},runtime:{python:'/p'},
    }));
    assert.equal(supportStatus(plugin,home,'0.22.0',req).state,'ok');
    assert.equal(supportSetComplete(plugin,home,'0.22.0',req),true);
    assert.match(supportFile(plugin,home,'0.22.0','worker/main.py',true),/support\/0\.22\.0\/worker\/main\.py$/);
    assert.equal(readInstalledBundle(home)?.pluginVersion,'0.22.0');
    assert.equal(readInstalledBundle(home)?.mode,'asr-only');
  }finally{
    await rm(tmp,{recursive:true,force:true});
  }
});
