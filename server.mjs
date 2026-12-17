import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Rocket,cleanRoom,safeName,embeddedJSON} from './core.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.RC_EXPORT_PORT || 4317);
const origin = 'http://127.0.0.1:' + port;
const sessions = new Map(), jobs = new Map();
const staticFiles = {'/':'app.html','/app.js':'app.js','/style.css':'style.css'};
const send = (res,status,data) => {res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
async function body(req) {
  let text = '';
  for await (const chunk of req) { text += chunk; if (text.length > 65536) throw new Error('Request too large'); }
  return JSON.parse(text || '{}');
}
async function createArchive(job, session, rooms) {
  const exportsRoot = path.join(root,'exports');
  await mkdir(exportsRoot,{recursive:true});
  const folder = new Date().toISOString().replace(/[:.]/g,'-') + '-' + job.id;
  const destination = path.join(exportsRoot,folder);
  await mkdir(destination);
  const chats = [];
  job.folder = destination; job.files = new Set();
  for (let i=0;i<rooms.length;i++) {
    const room = rooms[i];
    job.current = room.label; job.done = i; job.detail = 'Reading history…';
    try {
      const chat = await session.client.conversation(room, detail => {job.detail = detail;});
      if (!chat.messages.length && chat.complete) {
        job.results.push({name:room.label,skipped:true,reason:'No messages',complete:true,count:0,warnings:[]});
        continue;
      }
      const filename = safeName(room.label) + '-' + safeName(room._id) + '.json';
      await writeFile(path.join(destination,filename),JSON.stringify(chat,null,2),{flag:'wx'});
      job.files.add(filename);
      chats.push(chat); job.results.push({name:room.label,filename,complete:chat.complete,count:chat.messages.length,warnings:chat.warnings,notices:chat.notices});
    } catch(e) { job.results.push({name:room.label,complete:false,error:e.message}); }
  }
  job.done = rooms.length;
  const archive = {schemaVersion:1,exportedAt:new Date().toISOString(),me:{_id:session.me._id,username:session.me.username,name:session.me.name},
    discoveryWarnings:session.warnings,results:job.results,chats};
  const nonce = randomBytes(18).toString('base64');
  const [css,js] = await Promise.all(['style.css','viewer.js'].map(f => readFile(path.join(root,f),'utf8')));
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; script-src &apos;nonce-' + nonce +
    '&apos;; style-src &apos;unsafe-inline&apos;; img-src https://giphy.com https://*.giphy.com; base-uri &apos;none&apos;; form-action &apos;none&apos;">' +
    '<title>Rocket.Chat archive</title><style>' + css + '</style></head><body><div id="viewer"></div><script id="archive" type="application/json" nonce="' +
    nonce + '">' + embeddedJSON(archive) + '</script><script nonce="' + nonce + '">' + js + '</script></body></html>';
  await writeFile(path.join(destination,'index.html'),html,{flag:'wx'}); job.files.add('index.html');
  await writeFile(path.join(destination,'manifest.json'),JSON.stringify({...archive,chats:chats.map(c => ({room:c.room,complete:c.complete,count:c.messages.length}))},null,2),{flag:'wx'});
  job.files.add('manifest.json');
  job.state = job.results.every(r => r.complete) && !session.warnings.length ? 'complete' : 'finished-with-warnings';
  job.detail = 'Archive ready'; job.url = '/exports/' + job.id + '/index.html';
}
const server = http.createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Frame-Options','DENY');
  try {
    if (req.headers.host !== '127.0.0.1:' + port) return send(res,403,{error:'Use ' + origin});
    if (req.headers.origin && req.headers.origin !== origin) return send(res,403,{error:'Origin not allowed'});
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(res,403,{error:'Cross-site request blocked'});
    const url = new URL(req.url,origin), route = url.pathname;
    const sid = /(?:^|;\s*)rcsession=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
    const session = sessions.get(sid);
    if (req.method === 'GET' && staticFiles[route]) {
      const file = staticFiles[route];
      const mime = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
      res.writeHead(200,{'Content-Type':mime + '; charset=utf-8'});
      return res.end(await readFile(path.join(root,file)));
    }
    if (req.method === 'POST' && route === '/api/connect') {
      const data = await body(req), client = new Rocket(data);
      const discovery = await client.discover();
      if (session?.job && jobs.get(session.job)?.state === 'running') return send(res,409,{error:'Wait for your current export before reconnecting.'});
      if (sid) sessions.delete(sid);
      const id = randomBytes(32).toString('hex');
      sessions.set(id,{client,...discovery});
      res.setHeader('Set-Cookie','rcsession=' + id + '; HttpOnly; SameSite=Strict; Path=/');
      return send(res,200,{me:discovery.me,rooms:discovery.rooms.map(cleanRoom),warnings:discovery.warnings});
    }
    if (!session) return send(res,401,{error:'Connect to your Rocket.Chat workspace first.'});
    if (req.method === 'POST' && route === '/api/disconnect') {
      if (session.job && jobs.get(session.job)?.state === 'running') return send(res,409,{error:'An export is still running.'});
      sessions.delete(sid);
      res.setHeader('Set-Cookie','rcsession=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/');
      return send(res,200,{success:true});
    }
    if (req.method === 'POST' && route === '/api/export') {
      if (session.job && jobs.get(session.job)?.state === 'running') return send(res,409,{error:'An export is already running.'});
      const data = await body(req);
      if (!Array.isArray(data.ids)) throw new Error('Select conversations to export.');
      const ids = new Set(data.ids), rooms = session.rooms.filter(r => ids.has(r._id));
      if (!rooms.length) throw new Error('Select at least one conversation.');
      const id = randomBytes(8).toString('hex');
      const job = {id,owner:sid,state:'running',total:rooms.length,done:0,current:'',detail:'Starting…',results:[]};
      jobs.set(id,job); session.job=id;
      createArchive(job,session,rooms).catch(() => {job.state='failed';job.detail='Archive could not be written. Check disk space and directory permissions.';});
      return send(res,202,{id});
    }
    const status = /^\/api\/jobs\/([a-f0-9]+)$/.exec(route);
    if (req.method === 'GET' && status) {
      const job = jobs.get(status[1]);
      if (!job || job.owner !== sid) return send(res,404,{error:'Export not found'});
      const {owner,files,folder,...publicJob} = job;
      return send(res,200,{...publicJob,directory:folder});
    }
    const download = /^\/exports\/([a-f0-9]+)\/([^/]+)$/.exec(route);
    if (req.method === 'GET' && download) {
      const job = jobs.get(download[1]), filename = decodeURIComponent(download[2]);
      if (!job || job.owner !== sid || !job.files?.has(filename)) return send(res,404,{error:'File not found'});
      res.writeHead(200,{'Content-Type':filename.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8'});
      return res.end(await readFile(path.join(job.folder,filename)));
    }
    send(res,404,{error:'Not found'});
  } catch(e) { send(res,400,{error:e.message}); }
});
server.listen(port,'127.0.0.1',() => console.log('Rocket.Chat Export is ready: ' + origin + '\nKeep this window open. Press Ctrl+C to stop.'));
server.on('error',e => {console.error('Cannot start local server: ' + e.message);process.exitCode=1;});