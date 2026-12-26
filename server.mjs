// Static local viewer. Do not expose the working directory or build tools.
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {readFile,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {extname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const source='photo_2026-12-26_15-15-06.jpg';
const paths=new Set([
  '/index.html', '/'+source, '/src/style.css', '/src/app.mjs', '/src/controls.mjs',
  '/src/camera.mjs','/src/stage.mjs','/src/geometry.mjs','/src/vendor/meshopt_decoder.mjs',
  '/src/outlets.mjs','/src/drops.mjs','/src/record.mjs',
  '/src/toyota.mjs','/src/strands.mjs','/src/horse.mjs','/src/pulse.mjs','/assets/toyota/plate.png','/assets/toyota/finish.png',
  '/assets/toyota/fine.bin','/assets/toyota/light.bin','/Toyota.glb',
  '/src/stains.mjs','/assets/radiotrauma-preview.jpg',
  '/src/vendor/meshoptimizer-LICENSE.md', '/src/film.vert', '/src/film.frag',
  '/src/sculpture.vert','/src/sculpture.frag','/assets/fine.bin','/assets/light.bin',
  '/assets/finish.png', '/RadioTrauma.glb'
]);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.jpg':'image/jpeg','.png':'image/png',
  '.glb':'model/gltf-binary','.bin':'application/octet-stream'};

// Static hosts use the image in the public repository. The Node server can
// supply the canonical page and serve the card from the site itself.
export function pageFor(html,site) {
  const page=new URL(site);
  if(!['https:','http:'].includes(page.protocol) || page.username || page.password)
    throw Error('Invalid SITE_URL');
  page.search=page.hash='';
  if(!page.pathname.endsWith('/'))page.pathname+='/';
  const escape=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;');
  const card=new URL('assets/radiotrauma-preview.jpg',page);
  return html.replace('  <meta property="og:type"',()=>
    '  <meta property="og:url" content="'+escape(page.href)+'">\n  <meta property="og:type"')
    .replace(/(<meta (?:property="og:image"|name="twitter:image") content=")[^"]+"/g,
      (_,prefix)=>prefix+escape(card.href)+'"');
}

export function server() {
  return createServer(async(req,res)=>{
    if(!['GET','HEAD'].includes(req.method)){
      res.writeHead(405,{Allow:'GET, HEAD'}).end();
      return;
    }
    try {
      const url=new URL(req.url,'http://127.0.0.1');
      const path=url.pathname==='/'?'/index.html':url.pathname;
      if(!paths.has(path))return res.writeHead(404).end();
      const file=fileURLToPath(new URL('.'+path,import.meta.url));
      let page;
      if(path==='/index.html') {
        const host=req.headers.host;
        if(!/^[a-z\d.\-[\]:]+$/i.test(host||''))return res.writeHead(400).end();
        const scheme=req.headers['x-forwarded-proto']==='https'?'https:':'http:';
        page=Buffer.from(pageFor(await readFile(file,'utf8'),process.env.SITE_URL||scheme+'//'+host));
      }
      const data=page?null:await stat(file);
      const tag=page?'"'+createHash('sha256').update(page).digest('hex')+'"':
        '"'+data.size+'-'+Math.trunc(data.mtimeMs)+'"';
      res.setHeader('Cache-Control','no-cache');
      res.setHeader('ETag',tag);
      res.setHeader('X-Content-Type-Options','nosniff');
      if(req.headers['if-none-match']===tag)return res.writeHead(304).end();
      res.writeHead(200,{'Content-Type':mime[extname(file)]||'text/plain; charset=utf-8',
        'Content-Length':page?.length??data.size});
      if(req.method==='HEAD')return res.end();
      if(page)return res.end(page);
      const input=createReadStream(file);
      input.on('error',()=>res.destroy());
      res.on('close',()=>input.destroy());
      input.pipe(res);
    } catch {
      if(!res.headersSent)res.writeHead(404);
      res.end();
    }
  });
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const app=server();
  const host='127.0.0.1', port=Number(process.env.PORT||4178);
  app.listen(port,host,()=>console.log('RadioTrauma  http://'+host+':'+app.address().port+'/'));
}
