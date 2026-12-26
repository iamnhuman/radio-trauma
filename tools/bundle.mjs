// Single-file edition for opening directly from disk. All textures, mesh
// streams, the WebAssembly decoder and GLSL programs live in this document.
import fs from 'node:fs';
import vm from 'node:vm';

const text=path=>fs.readFileSync(path,'utf8');
const embed=(path,type)=>'data:'+type+';base64,'+fs.readFileSync(path).toString('base64');
const files=['vendor/meshopt_decoder','geometry','camera','outlets','toyota','drops','horse','pulse','strands','stains','stage','record','controls','app'];
const modules=files.map(name=>text('src/'+name+'.mjs')
  .replace(/^import .*;$/gm,'')
  .replace(/^export \{.*;$/gm,'')
  .replace(/^export /gm,''));

const resources={
  'assets/fine.bin':embed('assets/fine.bin','application/octet-stream'),
  'assets/light.bin':embed('assets/light.bin','application/octet-stream'),
  'assets/finish.png':embed('assets/finish.png','image/png'),
  'assets/toyota/fine.bin':embed('assets/toyota/fine.bin','application/octet-stream'),
  'assets/toyota/light.bin':embed('assets/toyota/light.bin','application/octet-stream'),
  'assets/toyota/plate.png':embed('assets/toyota/plate.png','image/png'),
  'assets/toyota/finish.png':embed('assets/toyota/finish.png','image/png'),
};
for (const shader of ['sculpture.vert','sculpture.frag','film.vert','film.frag']) {
  const name='src/'+shader;
  resources[name]=embed(name,'text/plain');
}
const src=modules.join('\n')
  .replace('const bundled = {};',()=> 'const bundled = '+JSON.stringify(resources)+';')
  .replaceAll(/<\/script/gi,'<\\/script');
new vm.Script('"use strict";\n'+src);
const photo='photo_2026-12-26_15-15-06.jpg';
const html=text('index.html')
  .replace(/  <script id="disk">.*?<\/script>\n/,'')
  .replace('<link rel="stylesheet" href="src/style.css">',()=>'<style>\n'+text('src/style.css')+'</style>')
  .replace('src="'+photo+'"',()=> 'src="'+embed(photo,'image/jpeg')+'"')
  .replace('<script type="module" src="src/app.mjs"></script>',()=>
    '<!--\n'+text('src/vendor/meshoptimizer-LICENSE.md')+'\n-->\n<script type="module">\n'+src+'\n</script>');
if (html.includes('src="src/') || html.includes('id="disk"') || !src.includes('data:application/octet-stream')) {
  throw Error('Incomplete standalone document');
}
const path='RadioTrauma.html';
fs.writeFileSync(path,html);
console.log(path,Buffer.byteLength(html),'bytes');
