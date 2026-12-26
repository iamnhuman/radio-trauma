import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('RadioTrauma viewer embeds its meshes, modules and textures',()=>{
  const html=readFileSync('RadioTrauma.html','utf8');
  assert.ok(html.includes('<title>RadioTrauma</title>'));
  assert.ok(html.includes('id="erase"'));
  assert.doesNotMatch(html, /<script[^>]* src=|<link rel="stylesheet"|<img[^>]*src="(?!data:)/);
  const start=html.indexOf('<script type="module">')+'<script type="module">'.length;
  const end=html.indexOf('</script>',start);
  const code=html.slice(start,end);
  new vm.Script('"use strict";\n'+code);
  assert.doesNotMatch(code,/^import |^export /m);
  const table=JSON.parse(code.match(/^const bundled = (.*);$/m)[1]);
  const files=['assets/light.bin','assets/fine.bin','assets/finish.png',
    'src/sculpture.vert','src/sculpture.frag','src/film.vert','src/film.frag'];
  assert.deepEqual(Object.keys(table).sort(),files.sort());
  for(const path of files) {
    const data=table[path];
    assert.ok(data.startsWith('data:'),path);
    assert.deepEqual(Buffer.from(data.slice(data.indexOf(',')+1),'base64'),readFileSync(path));
  }
  const plate=html.match(/id="plate" src="data:image\/jpeg;base64,([^"]+)"/)[1];
  assert.deepEqual(Buffer.from(plate,'base64'),readFileSync('photo_2026-12-26_15-15-06.jpg'));
});
