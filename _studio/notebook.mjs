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
  const fileFor=id=>{
    if(typeof id!=='string'||!/^[a-f\d-]{36}$/i.test(id)) throw Error('无效的草稿编号');
    return path.join(dir,id+'.json');
  };
  async function get(id) {
    const bytes=await fs.readFile(fileFor(id));
    return {...JSON.parse(bytes),version:hash(bytes)};
  }
  async function persist(note) {
    const {version:unused,...fields}=note;
    const data=JSON.stringify({...fields,updated:new Date().toISOString()});
    await fs.mkdir(dir,{recursive:true});
    const target=fileFor(note.id), tmp=target+'.'+randomUUID()+'.tmp';
    try {await fs.writeFile(tmp,data,{flag:'wx'});await fs.rename(tmp,target);}
    finally {await fs.rm(tmp,{force:true});}
    return {...JSON.parse(data),version:hash(data)};
  }
  async function drafts() {
    const files=await fs.readdir(dir).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const notes=await Promise.all(files.filter(f=>f.endsWith('.json')).map(f=>get(f.slice(0,-5))));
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
  return {library,get,open,write,sync,render:body=>markdown('render',{body})};
}
