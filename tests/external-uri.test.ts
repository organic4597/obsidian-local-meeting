import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {ExternalUriActions,handleExternalUri} from '../src/external-uri';

function actions(calls:string[]):ExternalUriActions{
 return {
  time:()=>{calls.push('time');},minimize:()=>{calls.push('minimize');},calendar:()=>{calls.push('calendar');},
  ai:()=>{calls.push('ai');},dictionary:()=>{calls.push('dictionary');},review:()=>{calls.push('review');},controls:()=>{calls.push('controls');},
 };
}

test('external URIs expose only non-destructive view actions',async()=>{
 const calls:string[]=[];
 for(const op of ['stop','recover','test','start','unknown']){
  assert.equal(await handleExternalUri({op,note:'Local Meeting Tests/test.md'},actions(calls)),false);
 }
 assert.deepEqual(calls,[]);
 assert.equal(await handleExternalUri({op:'time'},actions(calls)),true);
 assert.equal(await handleExternalUri({op:'controls'},actions(calls)),true);
 assert.deepEqual(calls,['time','controls']);
 const main=readFileSync(join(process.cwd(),'src/main.ts'),'utf8');
 assert.doesNotMatch(main,/params\.op==='(?:stop|recover|test)'/);
});