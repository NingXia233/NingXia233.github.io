import {createNotebookEditor} from '/notebook-editor.js';
import {createMindMaps} from '/maps.js';
const $=id=>document.getElementById(id);
const fields=['title','topic','description'];
const preview=new URL(location.origin);
preview.port=Number(location.port)+1;
$('site-preview').href=preview.origin;
let catalog={drafts:[],posts:[]}, note, dirty=false, revision=0, busy=false;
let saveTimer, queue=Promise.resolve();
const editor=createNotebookEditor($('body'),edit);
const maps=createMindMaps({api,report,action,catalog:()=>catalog,openReference});

async function api(route,data) {
  const response=await fetch('/api/'+route,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'本机工作台未响应');
  return result;
}
function alertUser(message='') {
  $('alert').hidden=!message;
  $('alert').querySelector('span').textContent=message;
  $('login').hidden=!/authenticat|credentials?|登录本机 Git|Invalid username|403/i.test(message);
}
function report(error){alertUser(error.message);}
function setBusy(value) {
  busy=value;
  for(const id of [...fields,'new','save','publish','login','inline','display','filter','write-tab','map-tab','to-map'])$(id).disabled=value;
  $('library').inert=value;
  $('mapping').inert=value;
  editor.setLocked(value);
}
async function action(task) {
  if(busy)return;
  setBusy(true);alertUser();
  try{await task();}catch(e){report(e);}finally{setBusy(false);}
}
function remember(id){try{localStorage.setItem('notebook.last',id);}catch{}}
function fresh(){
  return {id:crypto.randomUUID(),version:null,title:'',topic:'研究随笔',description:'',body:''};
}
function display(doc) {
  note=doc;dirty=false;revision=0;
  fields.forEach(key=>$(key).value=doc[key]||'');
  $('status').textContent=doc.version?'已保存在本机':'新草稿';
  editor.value=doc.body||'';remember(doc.id);library();
}
function library() {
  const topics=[...new Set(['凝聚态物理','数值方法','机器学习','研究随笔',...catalog.drafts.map(d=>d.topic),...catalog.posts.map(p=>p.topic),note?.topic].filter(Boolean))];
  const filter=$('filter').value;
  $('filter').replaceChildren(new Option('全部分类',''),...topics.map(t=>new Option(t,t)));
  $('filter').value=topics.includes(filter)?filter:'';
  $('topics').replaceChildren(...topics.map(t=>new Option(t,t)));
  const list=$('library');list.replaceChildren();
  const group=(label,items,load)=>{
    const matches=items.filter(n=>!$('filter').value||n.topic===$('filter').value);
    if(!matches.length)return;
    const heading=document.createElement('h3');heading.textContent=label;list.append(heading);
    for(const item of matches){
      const btn=document.createElement('button'),sub=document.createElement('small');
      btn.textContent=item.title||'未命名笔记';sub.textContent=item.topic||'未分类';btn.append(sub);
      btn.setAttribute('aria-current',String(Boolean(note&&(item.id?item.id===note.id:item.file===note.file))));
      btn.onclick=()=>action(async()=>{await flush();display(await load(item));});list.append(btn);
    }
  };
  group('本地文稿',catalog.drafts,d=>api('draft?id='+d.id));
  group('站点笔记',catalog.posts.filter(p=>!catalog.drafts.some(d=>d.file===p.file)),async p=>{
    const doc=await api('open-note',{file:p.file});upsert(doc);return doc;
  });
}
function upsert(doc){
  const {id,title,topic,file}=doc;
  catalog.drafts=[{id,title,topic,file},...catalog.drafts.filter(d=>d.id!==id)];
}
function flush(){
  clearTimeout(saveTimer);
  const run=queue.catch(()=>{}).then(async()=>{
    if(!dirty||!note)return;
    const seq=revision, values=Object.fromEntries(fields.map(k=>[k,$(k).value]));
    const saved=await api('draft',{id:note.id,version:note.version,...values,body:editor.value});
    note=saved;remember(note.id);upsert(note);library();
    if(seq===revision){dirty=false;$('status').textContent='已保存在本机';}
  });
  queue=run;
  return run;
}
function edit(key){
  dirty=true;revision++;$('status').textContent='正在保存…';alertUser();
  clearTimeout(saveTimer);saveTimer=setTimeout(()=>flush().catch(report),650);
}
fields.forEach(key=>$(key).addEventListener('input',()=>edit(key)));
$('filter').onchange=library;
$('new').onclick=()=>action(async()=>{await flush();const n=fresh();if($('filter').value)n.topic=$('filter').value;display(n);});
$('save').onclick=()=>action(async()=>{await flush();$('status').textContent=note.version?'已保存在本机':'空白草稿';});
$('publish').onclick=()=>action(async()=>{
  if(!editor.value.trim()||!fields.filter(k=>k!=='description').every(k=>$(k).value.trim()))throw Error('请填写标题、分类和正文后再同步。');
  await flush();$('status').textContent='正在同步…';
  try{
    const result=await api('sync-note',{id:note.id,version:note.version});
    note=result.note;upsert(note);library();
    if(result.blocked)throw Error(result.blocked);
    $('status').textContent='已推送 '+result.commit.slice(0,8)+' · 等待 Pages 部署';
  }catch(e){$('status').textContent='草稿已保存在本机';throw e;}
});
$('login').onclick=()=>action(async()=>{await api('login',{});$('status').textContent='Git 已登录，可以重试同步';});
function pane(mapping) {
  $('writing').hidden=mapping;$('mapping').hidden=!mapping;
  $('write-tab').setAttribute('aria-pressed',String(!mapping));
  $('map-tab').setAttribute('aria-pressed',String(mapping));
}
async function showMaps() {
  await flush();await maps.open();pane(true);
}
async function openReference(ref,anchor) {
  await maps.flush();await flush();
  const doc=ref.startsWith('draft:')?await api('draft?id='+encodeURIComponent(ref.slice(6))):
    await api('open-note',{file:ref.slice(5)});
  upsert(doc);display(doc);pane(false);
  editor.setLocked(false);
  if(anchor&&!editor.locate(anchor))alertUser('已打开笔记。原文片段可能已改写，未找到匹配的位置。');
}
$('map-tab').onclick=()=>action(showMaps);
$('write-tab').onclick=()=>action(async()=>{await maps.flush();pane(false);});
$('to-map').onclick=()=>{
  const anchor=editor.selectedText().trim();
  action(async()=>{
    if(!anchor||anchor.length>500)throw Error('请先在正文选中 1 至 500 个字符作为知识点。');
    await showMaps();maps.addFromNote(anchor,'draft:'+note.id);
  });
};
$('inline').onclick=()=>editor.insertFormula(false);
$('display').onclick=()=>editor.insertFormula(true);
window.notebookFlush=async()=>{
  if(busy)throw Error('操作正在进行，请稍后关闭。');
  await flush();await maps.flush();
};
window.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();$($('mapping').hidden?'save':'save-map').click();}
});
window.addEventListener('beforeunload',e=>{if(dirty||maps.dirty){e.preventDefault();e.returnValue='';}});
await action(async()=>{
  catalog=await api('library');
  let last;try{last=localStorage.getItem('notebook.last');}catch{}
  const draft=catalog.drafts.find(d=>d.id===last)||catalog.drafts[0];
  display(draft?await api('draft?id='+draft.id):fresh());
});
