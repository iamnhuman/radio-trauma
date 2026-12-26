import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pageFor} from '../server.mjs';

const html=readFileSync('index.html','utf8');
const imagePath='assets/radiotrauma-preview.jpg';
const fallback='https://raw.githubusercontent.com/iamnhuman/radio-trauma/main/'+imagePath;

function metadata(html) {
  // Only read what an HTTP crawler sees before any script executes.
  const head=html.slice(0,html.indexOf('</head>')).split('<script')[0];
  const entries=[...head.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]+)"/g)]
    .map(([,key,value])=>[key,value]);
  const fields=Object.fromEntries(entries);
  assert.equal(Object.keys(fields).length,entries.length);
  return fields;
}

test('a JPEG of the declared size is present for link previews',()=>{
  const data=readFileSync(imagePath);
  assert.equal(data.readUInt16BE(0),0xffd8);
  assert.equal(data.readUInt16BE(data.length-2),0xffd9);
  let p=2;
  while(p<data.length-9 && ![0xffc0,0xffc2].includes(data.readUInt16BE(p))) {
    p+=2+data.readUInt16BE(p+2);
  }
  assert.ok(p<data.length-9,'missing JPEG frame header');
  const width=data.readUInt16BE(p+7),height=data.readUInt16BE(p+5);
  assert.deepEqual([width,height],[1200,630]);
  const fields=metadata(html);
  assert.equal(fields['og:image:type'],'image/jpeg');
  assert.equal(+fields['og:image:width'],width);
  assert.equal(+fields['og:image:height'],height);
});

for(const file of ['index.html','RadioTrauma.html'])test(file+' has static Open Graph and large image card tags',()=>{
  const fields=metadata(readFileSync(file,'utf8'));
  assert.equal(fields['og:type'],'website');
  assert.equal(fields['twitter:card'],'summary_large_image');
  assert.ok(fields.description?.length>20);
  assert.ok(fields['og:image:alt']?.length>20);
  for(const service of ['og','twitter']) {
    assert.equal(fields[service+':title'],'RadioTrauma');
    assert.equal(fields[service+':description'],fields.description);
    assert.equal(fields[service+':image'],fallback);
    assert.equal(fields[service+':image:alt'],fields['og:image:alt']);
  }
});

test('server card links use the public address without tracking parameters',()=>{
  const fields=metadata(pageFor(html,'https://example.org/studio?ref=feed#share'));
  assert.equal(fields['og:url'],'https://example.org/studio/');
  assert.equal(fields['og:image'],fields['og:url']+imagePath);
  assert.equal(fields['twitter:image'],fields['og:image']);
  assert.throws(()=>pageFor(html,'file:///index.html'),/SITE_URL/);
});
