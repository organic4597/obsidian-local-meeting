import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,chmod,rm,readFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {discoverRuntime,rememberRuntime,missingRuntime,validRuntimePath,modelHasNativeAlignment,LocalRuntime} from '../src/local-runtime';

async function fixture(run:(root:string)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'lm-auto-runtime-'));try{await run(root);}finally{await rm(root,{recursive:true,force:true});}}
async function touch(path:string,text='fixture'){await mkdir(join(path,'..'),{recursive:true});await writeFile(path,text);}
async function engine(root:string):Promise<LocalRuntime>{
 const config={python:join(root,'.venv/bin/python'),communityPython:join(root,'.venv-community/bin/python'),model:join(root,'models/qwen3-asr-1.7b-ko-8bit'),communityModel:join(root,'models/community-1'),alignerModel:join(root,'models/forced-aligner')};
 for(const key of ['python','communityPython'] as const){await touch(config[key],'#!/bin/sh\nexit 0\n');await chmod(config[key],0o700);}
 for(const key of ['model','alignerModel'] as const){await touch(join(config[key],'config.json'),JSON.stringify({model_type:'qwen3_asr'}));await touch(join(config[key],'tokenizer_config.json'),'{}');await touch(join(config[key],'model.safetensors'));}
 for(const path of ['config.yaml','segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz'])await touch(join(config.communityModel,path));return config;
}
test('a second Vault discovers the verified shared installation with no path settings',()=>fixture(async root=>{const one=await engine(join(root,'engine')),first=await discoverRuntime(one,join(root,'vault-one'),root);assert.deepEqual(first.missing,[]);await rememberRuntime(first.sharedFile,one);const second=await discoverRuntime({},join(root,'vault-two'),root);assert.deepEqual(second.runtime,one);assert.deepEqual(second.missing,[]);assert.equal((JSON.parse(await readFile(first.sharedFile,'utf8'))).schemaVersion,1);}));
test('usable explicit paths remain selected while broken paths recover from the shared installation',()=>fixture(async root=>{const shared=await engine(join(root,'shared')),custom=await engine(join(root,'custom'));const first=await discoverRuntime(shared,join(root,'plugin'),root);await rememberRuntime(first.sharedFile,shared);const found=await discoverRuntime({...custom,model:join(root,'deleted-model')},join(root,'plugin'),root);assert.equal(found.runtime.python,custom.python);assert.equal(found.runtime.model,shared.model);assert.equal(found.runtime.communityModel,custom.communityModel);assert.deepEqual(found.missing,[]);}));
test('a legacy three-field manifest discovers ASR files beside its environments without scanning the computer',()=>fixture(async root=>{const installed=await engine(join(root,'engine')),plugin=join(root,'plugin');await touch(join(plugin,'local-runtime.json'),JSON.stringify({communityPython:installed.communityPython,communityModel:installed.communityModel,alignerModel:installed.alignerModel}));const found=await discoverRuntime({},plugin,root);assert.deepEqual(found.runtime,installed);assert.deepEqual(found.missing,[]);}));
test('incomplete models and non-executable environments are reported and never replace the shared installation',()=>fixture(async root=>{const installed=await engine(join(root,'engine'));const found=await discoverRuntime(installed,join(root,'plugin'),root);await rememberRuntime(found.sharedFile,installed);const before=await readFile(found.sharedFile,'utf8');await chmod(installed.python,0o600);await rm(join(installed.communityModel,'embedding/pytorch_model.bin'));const broken=await discoverRuntime(installed,join(root,'plugin'),root);assert.ok(broken.missing.includes('python'));assert.ok(broken.missing.includes('communityModel'));await assert.rejects(()=>rememberRuntime(found.sharedFile,installed),/준비되지 않은/);assert.equal(await readFile(found.sharedFile,'utf8'),before);}));
test('sharded models require every referenced local shard; path traversal is rejected',()=>fixture(async root=>{const config=await engine(root);await rename(join(config.model,'model.safetensors'),join(config.model,'part-1.safetensors'));await touch(join(config.model,'model.safetensors.index.json'),JSON.stringify({weight_map:{one:'part-1.safetensors',two:'part-2.safetensors'}}));assert.ok(missingRuntime(config).includes('model'));await touch(join(config.model,'part-2.safetensors'));assert.ok(validRuntimePath('model',config.model));await touch(join(config.model,'model.safetensors.index.json'),JSON.stringify({weight_map:{one:'../part-1.safetensors'}}));assert.equal(validRuntimePath('model',config.model),false);}));

test('cohere_asr_v2 requires no separate alignerModel and takes discovery priority over legacy qwen3_asr',()=>fixture(async root=>{
 const base=join(root,'engine');
 const cohere=join(base,'models/cohere-transcribe-2.0-8bit');
 const qwen=join(base,'models/qwen3-asr-1.7b-ko-8bit');
 const python=join(base,'.venv/bin/python'),communityPython=join(base,'.venv-community/bin/python'),communityModel=join(base,'models/community-1');
 for(const p of [python,communityPython]){await touch(p,'#!/bin/sh\nexit 0\n');await chmod(p,0o700);}
 await touch(join(cohere,'config.json'),JSON.stringify({model_type:'cohere_asr_v2'}));
 await touch(join(cohere,'tokenizer_config.json'),'{}');
 await touch(join(cohere,'model.safetensors'));
 await touch(join(qwen,'config.json'),JSON.stringify({model_type:'qwen3_asr'}));
 await touch(join(qwen,'tokenizer_config.json'),'{}');
 await touch(join(qwen,'model.safetensors'));
 for(const path of ['config.yaml','segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz'])await touch(join(communityModel,path));
 assert.equal(modelHasNativeAlignment(cohere),true);
 assert.equal(modelHasNativeAlignment(qwen),false);
 const found=await discoverRuntime({},base,root);
 assert.equal(found.runtime.model,cohere);
 assert.equal(found.runtime.alignerModel,undefined);
 assert.deepEqual(found.missing,[]);
 await rememberRuntime(found.sharedFile,found.runtime);
 const saved=JSON.parse(await readFile(found.sharedFile,'utf8')) as Record<string,string>;
 assert.equal(saved.model,cohere);
 assert.equal(saved.alignerModel,'');
}));

test('diarizationEnabled=false only requires ASR python and model (no Community-1 or aligner)',()=>fixture(async root=>{
 const base=join(root,'asr-only');
 const python=join(base,'.venv/bin/python');
 const model=join(base,'models/cohere-transcribe-2.0-8bit');
 await touch(python,'#!/bin/sh\nexit 0\n');await chmod(python,0o700);
 await touch(join(model,'config.json'),JSON.stringify({model_type:'cohere_asr_v2'}));
 await touch(join(model,'tokenizer_config.json'),'{}');
 await touch(join(model,'model.safetensors'));
 const foundOff=await discoverRuntime({},base,root,{diarizationEnabled:false});
 assert.deepEqual(foundOff.missing,[]);
 await rememberRuntime(foundOff.sharedFile,foundOff.runtime,{diarizationEnabled:false});
 const foundOn=await discoverRuntime({},base,root,{diarizationEnabled:true});
 assert.deepEqual(foundOn.missing,['communityPython','communityModel']);
}));
