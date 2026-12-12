// Regenerate the static navigation and controls with node scripts/site.mjs.
// After committing, publish with git subtree push --prefix site origin gh-pages.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HStack } from '@astryxdesign/core';
import postcss from 'postcss';

const read = path => readFileSync(path,'utf8');
const repo = 'https://github.com/organic4597/obsidian-local-meeting';
const nav = h(HStack, { gap: 4, align: 'center' },
  h('a', {className:'brand',href:'./'},h('img',{src:'wave.svg',width:36,alt:'',loading:'lazy'}),'Local Meeting'),
  h('a', {href:'#tour','data-en':'Settings'},'설정 둘러보기'),
  h('a', {href:'#install','data-en':'Install'},'설치 방법'),
  h('a', {href:repo},'GitHub ↗'),
  h('fieldset',{className:'languages','aria-label':'언어 / Language'},
    h('button',{lang:'ko','aria-pressed':true},'한국어'),
    h('button',{lang:'en','aria-pressed':false},'English')));
const chapters = h(HStack,{gap:2,align:'center',justify:'space-evenly'},
  h('button',{'data-time':0,'data-en':'00:00 Transcript'},'00:00　전사'),
  h('button',{'data-time':4,'data-en':'00:04 Speakers'},'00:04　화자 구분'),
  h('button',{'data-time':6,'data-en':'00:06 Summary'},'00:06　AI 정리'));
let page = read('site/index.html');
for (const [tag,element] of [['nav',nav],['figcaption',chapters]]) {
  const region = new RegExp('<'+tag+'>[\\s\\S]*?</'+tag+'>');
  page = page.replace(region,'<'+tag+'>'+renderToStaticMarkup(element)+'</'+tag+'>');
}
writeFileSync('site/index.html',page);
// Ship just the StyleX rules for the rendered stacks.
const css = postcss.parse(read(createRequire(import.meta.url).resolve('@astryxdesign/core/astryx.css')));
const rules = [];
css.walkRules(rule => {
  if(rule.selector.startsWith('.') && page.includes(rule.selector.slice(1).split(':')[0])) rules.push(rule.selector.split(':')[0]+'{'+rule.nodes.join(';')+'}');
});
writeFileSync('site/astryx.css','/* Astryx — MIT, see astryx-license.txt */\n'+rules.join('\n')+'\n');
