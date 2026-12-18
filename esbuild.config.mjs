import {build} from 'esbuild';
import {mkdir,copyFile,rm,cp,readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
if(process.platform==='darwin')execFileSync('sh',['scripts/build_native.sh'],{stdio:'inherit'});
await mkdir('dist/worker',{recursive:true});
const notices=await readFile('LICENSE','utf8');
await build({banner:{js:'/*! Local Meeting license\n'+notices+'\n*/'},entryPoints:['src/main.ts'],bundle:true,external:['obsidian','electron','@codemirror/state','@codemirror/view'],platform:'node',format:'cjs',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'},target:'es2022',outfile:'dist/main.js',sourcemap:true});
await writeFile('dist/support-version.json',JSON.stringify({version:JSON.parse(await readFile('manifest.json','utf8')).version})+'\n');
for(const file of ['manifest.json','styles.css']) await copyFile(file,`dist/${file}`);
for(const file of ['asr_backend.py','warm_asr.py','asr_guard.py','i18n.py','main.py','source_audio.py','store.py','capture.py','system_capture.py','recording.py','pcm.py','legacy_recovery.py','dictionary.py','quality.py','endpoints.py','text_worker.py','community_pipeline.py','community_diarize.py','voice_features.py','live_speakers.py','streaming_phrase.py','worker_cleanup.py','stage_artifacts.py','postprocess_rescan.py','retranscribe.py','post_alignment.py','requirements-community.txt','requirements.txt']) await copyFile(`worker/${file}`,`dist/worker/${file}`);

for(const file of ['diarization.py','quality_worker.py','finalize_diarization.py']) await rm(`dist/worker/${file}`,{force:true});

await cp('worker/locales','dist/worker/locales',{recursive:true});
await cp('skills','dist/skills',{recursive:true});
await cp('third-party','dist/third-party',{recursive:true});
