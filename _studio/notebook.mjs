import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash, randomUUID } from 'node:crypto';

export function notebook({root,save,review,publish,preflight}) {
  const dir=path.join(root,'.studio-drafts');
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  let worker;
  function markdown(op,params={}) {
    if (!worker) {
      const child=spawn('ruby',['-EUTF-8','_studio/markdown.rb'],{cwd:root,windowsHide:true,stdio:['pipe','pipe','pipe']});
      const waiting=[];
      let diagnostics='';
      worker={child,waiting};
      child.stderr.on('data',data=>{diagnostics=(diagnostics+data).slice(-800);});
      const fail=error=>{
        if (worker?.child===child) worker=null;
        for(const entry of waiting.splice(0)) entry.reject(Error(diagnostics || error.message));
      };
      child.on('error',fail);
      child.once('exit',()=>fail(Error('本机 Markdown 渲染进程已退出')));
      child.stdin.on('error',fail);
      createInterface({input:child.stdout}).on('line',line=>{
        const entry=waiting.shift();
        if(!entry) return;
        try {const msg=JSON.parse(line);if(msg.error)throw Error(msg.error);entry.resolve(msg.value);}
        catch(error){entry.reject(error);}
      });
    }
    return new Promise((resolve,reject)=>{
      worker.waiting.push({resolve,reject});
      worker.child.stdin.write(JSON.stringify({op,...params})+'\n');
    });
  }
  const fileFor=(id,collection=dir)=>{
    if(typeof id!=='string'||!/^[a-f\d-]{36}$/i.test(id)) throw Error('无效的草稿编号');
    return path.join(collection,id+'.json');
  };
  async function get(id,collection=dir) {
    const bytes=await fs.readFile(fileFor(id,collection));
    return {...JSON.parse(bytes),version:hash(bytes)};
  }
  async function persist(note,collection=dir) {
    const {version:unused,...fields}=note;
    const data=JSON.stringify({...fields,updated:new Date().toISOString()});
    await fs.mkdir(collection,{recursive:true});
    const target=fileFor(note.id,collection), tmp=target+'.'+randomUUID()+'.tmp';
    try {await fs.writeFile(tmp,data,{flag:'wx'});await fs.rename(tmp,target);}
    finally {await fs.rm(tmp,{force:true});}
    return {...JSON.parse(data),version:hash(data)};
  }
  async function drafts(collection=dir) {
    const files=await fs.readdir(collection).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const notes=await Promise.all(files.filter(f=>f.endsWith('.json')).map(f=>get(f.slice(0,-5),collection)));
    return notes.sort((a,b)=>b.updated.localeCompare(a.updated));
  }
  async function library() {
    const [all,posts]=await Promise.all([drafts(),markdown('posts')]);
    return {drafts:all.map(({id,title,topic,file})=>({id,title,topic,file})),posts};
  }
  async function open({file}) {
    const existing=(await drafts()).find(n=>n.file===file);
    if(existing)return existing;
    return persist({id:randomUUID(),file,...await markdown('open',{file})});
  }
  async function write({id,version,title,topic,description,body}) {
    for(const [value,limit] of [[title,240],[topic,80],[description,800],[body,1500000]]) {
      if(typeof value!=='string'||value.length>limit)throw Error('笔记字段不合法或超过长度限制');
    }
    const old=await get(id).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if((old?.version??null)!==version) throw Error('这篇草稿已在另一个窗口更改。请先复制未保存的文字，再重新打开。');
    return persist({...old,id,title,topic,description,body});
  }
  async function sync({id,version}) {
    let note=await get(id);
    if(note.version!==version)throw Error('草稿已改变，请先重新载入');
    if(!note.title.trim()||!note.topic.trim()||!note.body.trim())throw Error('发布前请填写标题、分类和正文');
    await preflight();
    if(!note.file) {
      const now=new Date(), date=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
      const slug=Array.from(note.title.trim().normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu,'-').replace(/^-+|-+$/g,'')).slice(0,78).join('') || 'note';
      const names=await fs.readdir(path.join(root,'_posts'));
      const taken=names.some(n=>n.replace(/^\d{4}-\d{1,2}-\d{1,2}-/,'').toLowerCase()===slug.toLowerCase()+'.md');
      note.file='_posts/'+date+'-'+slug+(taken?'-'+id.slice(0,8):'')+'.md';
    }
    const source=await markdown('source',{note});
    const saved=await save({file:note.file,source,version:note.base??null});
    note=await persist({...note,base:saved.version});
    try {
      const change=await review(note.file);
      const result=await publish({stamp:change.stamp,message:'发布笔记：'+note.title},note.file);
      return {note,commit:result.commit};
    } catch(e) {
      // Advance the draft revision even when authentication fails. A retry
      // reuses the same post and already-created commit.
      return {note,blocked:e.message};
    }
  }
  const maps=path.join(dir,'maps');
  const getMap=id=>get(id,maps);
  const listMaps=async()=>(await drafts(maps)).map(({id,title})=>({id,title}));
  async function saveMap({id,version,title,nodes,edges}) {
    const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
    const string=(v,n)=>typeof v==='string' && v.length<=n;
    if(!uuid.test(id)||!string(title,160)||!Array.isArray(nodes)||nodes.length>300||!Array.isArray(edges)||edges.length>1000)throw Error('导图格式或大小不符合要求');
    const ids=new Set(), pairs=new Set();
    for(const n of nodes) {
      if(!uuid.test(n.id)||ids.has(n.id)||!string(n.label,160)||!string(n.anchor,500)||
          !Number.isFinite(n.x)||n.x<0||n.x>2200||!Number.isFinite(n.y)||n.y<0||n.y>1500||
          !(n.ref===''||(typeof n.ref==='string'&&(n.ref.startsWith('draft:')&&uuid.test(n.ref.slice(6))||/^post:_posts\/[^/\\\x00]+\.md$/.test(n.ref)))))throw Error('无效的知识点');
      ids.add(n.id);
    }
    for(const e of edges) {
      const key=e.from+'/'+e.to;
      if(!ids.has(e.from)||!ids.has(e.to)||e.from===e.to||pairs.has(key)||!string(e.label,100))throw Error('无效或重复的连线');
      pairs.add(key);
    }
    const old=await getMap(id).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if((old?.version??null)!==version)throw Error('导图已在其他窗口更新。当前修改尚未保存，请保留后再重新打开。');
    return persist({id,title,nodes,edges},maps);
  }
  return {library,get,open,write,sync,getMap,listMaps,saveMap,render:body=>markdown('render',{body})};
}
