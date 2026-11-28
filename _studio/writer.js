const $=id=>document.getElementById(id);
const fields=['title','topic','description','body'];
const preview=new URL(location.origin);
preview.port=Number(location.port)+1;
$('site-preview').href=preview.origin;
let catalog={drafts:[],posts:[]}, note, dirty=false, revision=0, busy=false;
let saveTimer, renderTimer, renderSeq=0, queue=Promise.resolve(), proofHtml='', proofReady=false;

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
  for(const id of [...fields,'new','save','publish','login','inline','display','filter'])$(id).disabled=value;
  $('library').inert=value;
}
async function action(task) {
  if(busy)return;
  setBusy(true);alertUser();
  try{await task();}catch(e){report(e);}finally{setBusy(false);}
}
function sendProof(){
  if(proofReady)$('proof').contentWindow.postMessage({type:'proof',html:proofHtml},preview.origin);
}
window.addEventListener('message',e=>{
  if(e.origin!==preview.origin||e.source!==$('proof').contentWindow)return;
  if(e.data?.type==='proof-ready'){proofReady=true;sendProof();}
  if(e.data?.type==='proof-error')alertUser('公式排版失败：'+e.data.message);
});
$('proof').src=preview.origin+'/__proof/';
function render() {
  const seq=++renderSeq;
  clearTimeout(renderTimer);
  const body=$('body').value;
  if(!body.trim()){proofHtml='';sendProof();return;}
  renderTimer=setTimeout(async()=>{
    try{
      const {html}=await api('render',{body});
      if(seq===renderSeq){proofHtml=html;sendProof();}
    }catch(e){if(seq===renderSeq)report(e);}
  },140);
}
function remember(id){try{localStorage.setItem('notebook.last',id);}catch{}}
function fresh(){
  return {id:crypto.randomUUID(),version:null,title:'',topic:'研究随笔',description:'',body:''};
}
function display(doc) {
  note=doc;dirty=false;revision=0;
  fields.forEach(key=>$(key).value=doc[key]||'');
  $('status').textContent=doc.version?'已保存在本机':'新草稿';
  remember(doc.id);render();library();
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
    const saved=await api('draft',{id:note.id,version:note.version,...values});
    note=saved;remember(note.id);upsert(note);library();
    if(seq===revision){dirty=false;$('status').textContent='已保存在本机';}
  });
  queue=run;
  return run;
}
function edit(key){
  dirty=true;revision++;$('status').textContent='正在保存…';alertUser();
  if(key==='body')render();
  clearTimeout(saveTimer);saveTimer=setTimeout(()=>flush().catch(report),650);
}
fields.forEach(key=>$(key).addEventListener('input',()=>edit(key)));
$('filter').onchange=library;
$('new').onclick=()=>action(async()=>{await flush();const n=fresh();if($('filter').value)n.topic=$('filter').value;display(n);});
$('save').onclick=()=>action(async()=>{await flush();$('status').textContent=note.version?'已保存在本机':'空白草稿';});
$('publish').onclick=()=>action(async()=>{
  if(!fields.filter(k=>k!=='description').every(k=>$(k).value.trim()))throw Error('请填写标题、分类和正文后再同步。');
  await flush();$('status').textContent='正在同步…';
  try{
    const result=await api('sync-note',{id:note.id,version:note.version});
    note=result.note;upsert(note);library();
    if(result.blocked)throw Error(result.blocked);
    $('status').textContent='已推送 '+result.commit.slice(0,8)+' · 等待 Pages 部署';
  }catch(e){$('status').textContent='草稿已保存在本机';throw e;}
});
$('login').onclick=()=>action(async()=>{await api('login',{});$('status').textContent='Git 已登录，可以重试同步';});
function insert(displayMath) {
  const el=$('body'),start=el.selectionStart,end=el.selectionEnd;
  const tex=el.value.slice(start,end)||'E=mc^2';
  const before=displayMath?'\n\n$$\n':'$',after=displayMath?'\n$$\n\n':'$';
  el.setRangeText(before+tex+after,start,end,'end');
  el.focus();el.setSelectionRange(start+before.length,start+before.length+tex.length);
  edit('body');
}
$('inline').onclick=()=>insert(false);
$('display').onclick=()=>insert(true);
window.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();$('save').click();}
});
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
await action(async()=>{
  catalog=await api('library');
  let last;try{last=localStorage.getItem('notebook.last');}catch{}
  const draft=catalog.drafts.find(d=>d.id===last)||catalog.drafts[0];
  display(draft?await api('draft?id='+draft.id):fresh());
});
