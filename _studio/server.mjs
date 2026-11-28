import { notebook } from './notebook.mjs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const studio = path.join(root, '_studio');
const output = path.join(root, '_site');
const host = '127.0.0.1';
const port = Number(process.env.STUDIO_PORT || 4173);
const editorOrigin = 'http://' + host + ':' + port;
const previewOrigin = 'http://' + host + ':' + (port + 1);
const branch = 'gh-pages';
const remote = 'https://github.com/NingXia233/NingXia233.github.io.git';
const home = '_data/home.json';
const execute = promisify(execFile);
const digest = data => createHash('sha256').update(data).digest('hex');
const missing = err => err.code === 'ENOENT';
let busy = false;
let previewError = '';

async function run(program, args, timeout = 60000) {
  try {
    return (await execute(program, args, {cwd: root, windowsHide:true, timeout,
      maxBuffer: 8*1024*1024, encoding:'utf8', env:{...process.env, LANG:'en_US.UTF-8', GIT_TERMINAL_PROMPT:'0'}})).stdout;
  } catch (e) {
    throw Error([e.stderr,e.stdout,e.code === 'ENOENT' ? '找不到 '+program : ''].filter(Boolean).join('\n').slice(-3800) || e.message);
  }
}
const git = (...args) => run('git', args);
async function build() {
  const ruby = "require 'rubygems'; ENV['GEM_PATH']=([File.expand_path('.studio-gems')]+Gem.path).join(File::PATH_SEPARATOR); Gem.clear_paths; load Gem.bin_path('bundler','bundle')";
  try {
    await run('ruby', ['-EUTF-8', '-e', ruby, '--', 'exec','jekyll','build'], 120000);
    previewError = '';
  } catch (err) {
    previewError = err.message;
    throw Error('Jekyll 构建失败。草稿仍在磁盘。\n'+err.message);
  }
}
async function listFiles() {
  const files=[home];
  for (const dir of ['_posts','menu','_gallery']) {
    const entries=await fs.readdir(path.join(root,dir),{withFileTypes:true});
    files.push(...entries.filter(e=>e.isFile() && /\.(md|html)$/.test(e.name)).map(e=>dir+'/'+e.name).sort().reverse());
  }
  return files;
}
async function checkedPath(file) {
  const full = path.resolve(root,file);
  const parent = await fs.realpath(path.dirname(full));
  if (parent !== path.resolve(root,path.posix.dirname(file))) throw Error('不支持链接目录');
  const stat = await fs.lstat(full).catch(e=>{if(!missing(e)) throw e;});
  if (stat && !stat.isFile()) throw Error('目标不是普通文件');
  return full;
}
async function readFile(file) {
  if (!(await listFiles()).includes(file)) throw Error('请选择已有文稿');
  const raw=await fs.readFile(await checkedPath(file));
  return {file,source:raw.toString('utf8'),version:digest(raw)};
}
async function save({file,source,version}) {
  if (typeof source!=='string' || !source.trim()) throw Error('内容不能为空');
  const existing=(await listFiles()).includes(file);
  if (!existing && !/^_posts\/\d{4}-\d{2}-\d{2}-[\p{L}\p{N}_-]{1,90}\.md$/u.test(file)) throw Error('新文章需要日期和有效的文件名');
  const target=await checkedPath(file);
  if (file===home) {
    const scenes=JSON.parse(source);
    if (!Array.isArray(scenes)||scenes.length!==4 || !scenes.every(s=>['title','subtitle','body'].every(k=>typeof s?.[k]==='string'&&s[k].trim()))) throw Error('四个章节都需要标题、副标题和正文');
  }
  if (existing) {
    const previous=await fs.readFile(target);
    if (digest(previous)!==version) throw Error('磁盘上的文件已经改变。请保留你的文字并重新载入。');
    if (previous.includes(Buffer.from('\r\n'))) source=source.replace(/\r?\n/g,'\r\n');
    const tmp=target+'.'+randomUUID()+'.tmp';
    try { await fs.writeFile(tmp,source,{flag:'wx'}); await fs.rename(tmp,target); }
    finally { await fs.rm(tmp,{force:true}); }
  } else {
    if(version!==null) throw Error('原文稿已移动，请重新载入');
    await fs.writeFile(target,source,{flag:'wx'});
  }
  return {file,version:digest(source)};
}

async function review(only) {
  if((await git('branch','--show-current')).trim()!==branch) throw Error('当前分支不是 gh-pages');
  const fingerprint=createHash('sha256');
  const head=(await git('rev-parse','HEAD')).trim();
  fingerprint.update(head);
  const editable=await listFiles();
  const changed=(await git('diff','--no-renames','--name-only','-z','HEAD','--')).split('\0').filter(Boolean);
  const added=(await git('ls-files','--others','--exclude-standard','-z')).split('\0').filter(Boolean);
  const files=[...new Set([...changed,...added.filter(f=>editable.includes(f))])].filter(f=>!only||f===only).sort();
  for(const f of files) {
    const bytes=await fs.readFile(path.join(root,f)).catch(e=>{if(missing(e)) return null;throw e;});
    fingerprint.update(JSON.stringify([f,bytes===null?null:digest(bytes)]));
  }
  const commits=(await git('log','--format=%h %s','origin/'+branch+'..HEAD')).trim();
  return {head,files,commits,ignored:added.filter(f=>!editable.includes(f)),stamp:fingerprint.digest('hex')};
}
async function checkRemote() {
  if((await git('remote','get-url','--push','origin')).trim()!==remote) throw Error('origin 的推送地址与主页仓库不一致');
  await git('fetch','origin',branch);
  await git('merge-base','--is-ancestor','origin/'+branch,'HEAD').catch(()=>{throw Error('GitHub 有更新。请先在仓库中整合远端提交，再重新预览发布。');});
}
const pushGit = (...args)=>git('-c','credential.https://github.com.username=NingXia233','push',...args);
function pushError(err) {
  const auth=/authenticat|invalid username|could not read (?:username|password)|interactivity|permission.*denied|403/i.test(err.message);
  return Error((auth?'请登录本机 Git，再重试同步。':'推送受阻，请检查网络或远端分支后重试。')+'\n'+err.message);
}
async function preflight() {
  await checkRemote();
  try {await pushGit('--dry-run','origin','HEAD:refs/heads/'+branch);}
  catch(err){throw pushError(err);}
}
async function publish({stamp,message},only) {
  await checkRemote();
  const before=await review(only);
  if(!stamp || before.stamp!==stamp) throw Error('待发布内容已改变，请重新查看发布清单');
  if(!before.files.length && !before.commits) return {commit:before.head};
  await build();
  const after=await review(only);
  if(after.stamp!==stamp) throw Error('构建期间文件已改变，请重新检查');
  if(after.files.length) {
    const msg=typeof message==='string' && message.trim() || 'Update site from local studio';
    await git('add','--',...after.files);
    await git('commit','--only','-m',msg,'--',...after.files);
  }
  const commit=(await git('rev-parse','HEAD')).trim();
  try { await pushGit('origin',commit+':refs/heads/'+branch); }
  catch(err) {throw pushError(err);}
  return {commit};
}
const notes=notebook({root,save,review,publish,preflight});

function send(res,status,body,type='application/json; charset=utf-8') {
  res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body));
}
async function body(req) {
  const chunks=[]; let length=0;
  for await (const chunk of req) {
    length+=chunk.length;
    if(length>2*1024*1024) throw Error('文稿超过 2 MB');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.jpg':'image/jpeg','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.xml':'application/xml','.woff2':'font/woff2'};
async function editor(req,res) {
  if(req.headers.host!==new URL(editorOrigin).host) return send(res,403,{error:'无效主机'});
  const url=new URL(req.url,editorOrigin);
  try {
    if(req.method==='GET') {
      if(url.pathname==='/api/state') return send(res,200,{files:await listFiles(),preview:previewOrigin,previewError});
      if(url.pathname==='/api/file') return send(res,200,await readFile(url.searchParams.get('file')));
      if(url.pathname==='/api/review') return send(res,200,await review());
      if(url.pathname==='/api/library') return send(res,200,await notes.library());
      if(url.pathname==='/api/draft') return send(res,200,await notes.get(url.searchParams.get('id')));
      if(url.pathname==='/api/app') return send(res,200,{app:'ning-research-notebook',root:path.resolve(root)});
      if(url.pathname==='/api/maps') return send(res,200,await notes.listMaps());
      if(url.pathname==='/api/map') return send(res,200,await notes.getMap(url.searchParams.get('id')));
      if(url.pathname==='/mathjax.js') return send(res,200,await fs.readFile(path.join(root,'assets/vendor/mathjax/tex-svg-full.js')),types['.js']);
      const asset={'/maps.js':'maps.js','/maps.css':'maps.css','/math-config.js':'math-config.js','/notebook-editor.js':'vendor/notebook-editor.js','/':'writer.html','/site':'index.html','/writer.css':'writer.css','/writer.js':'writer.js','/studio.js':'studio.js','/studio.css':'studio.css'}[url.pathname];
      if(typeof asset!=='string') return send(res,404,{error:'未找到'});
      res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src "+previewOrigin+"; object-src 'none'; frame-ancestors 'none'; base-uri 'none'");
      return send(res,200,await fs.readFile(path.join(studio,asset)),types[path.extname(asset)]);
    }
    if(req.method!=='POST' || req.headers.origin!==editorOrigin || !req.headers['content-type']?.startsWith('application/json')) return send(res,403,{error:'仅接受本机工作台请求'});
    if(url.pathname==='/api/render') {
      const {body:source}=await body(req);
      if(typeof source!=='string') throw Error('无效的正文');
      return send(res,200,await notes.render(source));
    }
    if(busy) return send(res,409,{error:'另一项操作正在进行，请稍后重试'});
    busy=true;
    try {
      const data=await body(req);
      if(url.pathname==='/api/map') return send(res,200,await notes.saveMap(data));
      if(url.pathname==='/api/draft') return send(res,200,await notes.write(data));
      if(url.pathname==='/api/open-note') return send(res,200,await notes.open(data));
      if(url.pathname==='/api/sync-note') return send(res,200,await notes.sync(data));
      if(url.pathname==='/api/login') {
        await run('git',['credential-manager','github','login','--username','NingXia233','--browser','--force'],300000);
        return send(res,200,{ok:true});
      }
      if(url.pathname==='/api/save') return send(res,200,await save(data));
      if(url.pathname==='/api/build') {await build(); return send(res,200,{ok:true});}
      if(url.pathname==='/api/publish') return send(res,200,await publish(data));
      return send(res,404,{error:'未找到'});
    } finally {busy=false;}
  } catch(e) {send(res,400,{error:e.message});}
}
async function preview(req,res) {
  if(req.headers.host!==new URL(previewOrigin).host || !['GET','HEAD'].includes(req.method)) return send(res,403,{error:'仅供本机预览'});
  try {
    const url=decodeURIComponent(new URL(req.url,previewOrigin).pathname);
    const proofFiles={'/__proof/':'proof.html','/__proof/proof.js':'proof.js','/__proof/proof.css':'proof.css'};
    if(Object.hasOwn(proofFiles,url)) {
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors "+editorOrigin+"; base-uri 'none'; form-action 'none'");
      const asset=proofFiles[url];
      return send(res,200,await fs.readFile(path.join(studio,asset)),types[path.extname(asset)]);
    }
    if(url==='/assets/vendor/mathjax/tex-svg-full.js') return send(res,200,await fs.readFile(path.join(root,url)),types['.js']);
    if(/[\\:\0]/.test(url)||url.split('/').some(s=>s.startsWith('.'))) throw Error();
    let target=path.join(output,url);
    if(url.endsWith('/')) target=path.join(target,'index.html');
    else if(!(await fs.stat(target).catch(()=>null))?.isFile()) {
      target=(await fs.stat(target).catch(()=>null))?.isDirectory()?path.join(target,'index.html'):target+'.html';
    }
    const canonical=await fs.realpath(target);
    if(!canonical.startsWith(path.resolve(output)+path.sep)) throw Error();
    return send(res,200,req.method==='HEAD'?'':await fs.readFile(canonical),types[path.extname(target)]||'application/octet-stream');
  } catch {send(res,404,'本地预览尚未生成，或页面不存在。','text/plain; charset=utf-8');}
}
const servers=[http.createServer(editor),http.createServer(preview)];
for(const [i,server] of servers.entries()) {
  server.on('error',e=>{console.error('无法启动端口 '+(port+i)+': '+e.message);process.exit(1);});
  server.listen(port+i,host);
}
console.log('编辑 '+editorOrigin+'    预览 '+previewOrigin);
busy=true;
try { await build(); } catch(e) {console.error(e.message);} finally {busy=false;}
if (process.argv.includes('--open') && process.platform==='win32') {
  spawn('cmd.exe',['/d','/c','start','',editorOrigin],{windowsHide:true,stdio:'ignore'}).unref();
}
