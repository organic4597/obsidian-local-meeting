import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import {join,dirname} from 'node:path';import {tmpdir} from 'node:os';import {supportFile,supportSetComplete} from '../src/support-files';
test('three-file plugin prefers exact companion version and reuses latest installed companion or plugin folder across plugin updates',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-support-'));try{const plugin=join(root,'plugin'),v17=join(root,'Library/Application Support/obsidian-local-meeting/runtime/support/0.17.1/worker/main.py'),v18=join(root,'Library/Application Support/obsidian-local-meeting/runtime/support/0.18.0/worker/main.py');await mkdir(dirname(v17),{recursive:true});await writeFile(v17,'v17');assert.equal(supportFile(plugin,root,'0.17.1','worker/main.py'),v17);assert.equal(supportFile(plugin,root,'0.18.1','worker/main.py'),v17);await mkdir(dirname(v18),{recursive:true});await writeFile(v18,'v18');assert.equal(supportFile(plugin,root,'0.18.1','worker/main.py'),v18);assert.equal(supportFile(plugin,root,'0.17.1','worker/main.py'),v17);const legacy=join(plugin,'worker/main.py');await mkdir(dirname(legacy),{recursive:true});await writeFile(legacy,'legacy');assert.equal(supportFile(plugin,root,'0.18.1','worker/main.py'),v18);await rm(v17);await rm(v18);assert.equal(supportFile(plugin,root,'0.18.1','worker/main.py'),legacy);}finally{await rm(root,{recursive:true,force:true});}});
test('support resolution rejects paths outside the published support trees',()=>{for(const path of ['../token','worker/../token','/etc/passwd','native\\file','worker//main.py'])assert.throws(()=>supportFile('/plugin','/home','0.15.0',path));assert.throws(()=>supportFile('/plugin','/home','../other','worker/main.py'));});

test('0.20 support never mixes an old worker with new locale files',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-support-i18n-'));try{const home=join(root,'home'),plugin=join(root,'plugin'),old=join(home,'Library/Application Support/obsidian-local-meeting/runtime/support/0.19.0');await mkdir(join(old,'worker'),{recursive:true});await writeFile(join(old,'worker/main.py'),'old');await mkdir(join(plugin,'worker/locales'),{recursive:true});await mkdir(join(plugin,'locales'),{recursive:true});await writeFile(join(plugin,'worker/main.py'),'new');await writeFile(join(plugin,'worker/i18n.py'),'new');await writeFile(join(plugin,'worker/locales/en.json'),'{}');await writeFile(join(plugin,'locales/en.json'),'{}');const required=['worker/main.py','worker/i18n.py','worker/locales/en.json','locales/en.json'];assert.equal(supportFile(plugin,home,'0.20.0','worker/main.py',true),join(plugin,'worker/main.py'));assert.equal(supportSetComplete(plugin,home,'0.20.0',required),true);const empty=join(root,'empty');await mkdir(empty);assert.equal(supportFile(empty,home,'0.20.0','worker/main.py',true),join(home,'Library/Application Support/obsidian-local-meeting/runtime/support/0.20.0/worker/main.py'));assert.equal(supportSetComplete(empty,home,'0.20.0',required),false);}finally{await rm(root,{recursive:true,force:true});}});

test('support status distinguishes missing, outdated, incompatible, and complete trees',async()=>{
  const {supportStatus}=await import('../src/support-files');
  const root=await mkdtemp(join(tmpdir(),'lm-support-status-'));
  try{
    const home=join(root,'home'),plugin=join(root,'plugin'),required=['worker/main.py','locales/en.json'];
    await mkdir(plugin,{recursive:true});
    assert.deepEqual(supportStatus(plugin,home,'0.21.0',required),{state:'missing',required:'0.21.0'});
    const old=join(home,'Library/Application Support/obsidian-local-meeting/runtime/support/0.20.1');
    await mkdir(join(old,'worker/locales'),{recursive:true});
    await writeFile(join(old,'worker/main.py'),'old');
    await writeFile(join(old,'worker/i18n.py'),'old');
    await writeFile(join(old,'worker/locales/en.json'),'{}');
    assert.deepEqual(supportStatus(plugin,home,'0.21.0',required),{state:'outdated',required:'0.21.0',installed:'0.20.1'});
    const current=join(home,'Library/Application Support/obsidian-local-meeting/runtime/support/0.21.0');
    await mkdir(join(current,'worker'),{recursive:true});
    await writeFile(join(current,'worker/main.py'),'new');
    assert.deepEqual(supportStatus(plugin,home,'0.21.0',required),{state:'incompatible',required:'0.21.0',installed:'0.21.0'});
    await mkdir(join(current,'worker/locales'),{recursive:true});
    await writeFile(join(current,'worker/i18n.py'),'new');
    await writeFile(join(current,'worker/locales/en.json'),'{}');
    await mkdir(join(current,'locales'),{recursive:true});
    await writeFile(join(current,'locales/en.json'),'{}');
    assert.deepEqual(supportStatus(plugin,home,'0.21.0',required),{state:'ok',required:'0.21.0'});
  }finally{await rm(root,{recursive:true,force:true});}
});
