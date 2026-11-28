const $=id=>document.getElementById(id);
const home='_data/home.json', chapters=['intro','physics-taste','writing','making'];
let file='', version=null, scenes=[], dirty=false, origin='', reviewStamp='', small=false, locked=false;
async function api(url, payload) {
  const response=await fetch('/api/'+url,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const result=await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}
function notify(message,error=false){$('message').textContent=message;$('message').classList.toggle('error',error);}
function mark(value){dirty=value;$('dirty').textContent=value?'有未保存的修改':'已保存';}
function discard(){return !dirty || window.confirm('放弃当前未保存的修改？');}
async function action(task){
  if(locked) return;
  locked=true;
  const controls=[...document.querySelectorAll('button,input,select,textarea')];
  controls.forEach(el=>el.disabled=true);
  try{await task();}catch(e){notify(e.message,true);}
  finally{locked=false;controls.forEach(el=>el.disabled=false);}
}
function renderScene(){
  const scene=scenes[$('chapter').selectedIndex];
  for(const key of ['title','subtitle','body']) $(key).value=scene[key];
}
function previewPath(){
  if(file===home) return '/#'+chapters[$('chapter').selectedIndex];
  const permalink=$('source').value.match(/^permalink:\s*["']?(\/[^"'\s]+)["']?\s*$/m);
  if(permalink) return permalink[1];
  if(file.startsWith('_posts/')) return '/'+encodeURIComponent(file.split('/').pop().replace(/^\d+-\d+-\d+-/,'').replace(/\.md$/,''));
  if(file.startsWith('_gallery/')) return '/gallery/'+encodeURIComponent(file.split('/').pop().replace(/\.md$/,''))+'.html';
  return '/';
}
function preview(reload=false){
  const url=new URL(previewPath(),origin);
  if(reload) url.searchParams.set('rev',Date.now());
  $('frame').src=url.href;$('open').href=url.href;
}
function size(){
  const box=$('viewport').getBoundingClientRect();
  const width=small?390:1180;
  const scale=Math.min(1,box.width/width);
  const frame=$('frame');frame.style.width=width+'px';frame.style.height=Math.round(box.height/scale)+'px';
  frame.style.transform='translateX(-'+(width*scale/2)+'px) scale('+scale+')';
}
function populate(files){
  const select=$('file');select.replaceChildren();
  const groups=[[home,'主页'],['_posts/','文章'],['menu/','页面'],['_gallery/','相册']];
  for(const [prefix,label] of groups){
    const group=document.createElement('optgroup');group.label=label;
    for(const f of files.filter(f=>f.startsWith(prefix))){
      group.append(new Option(f===home?'主页四章':f.split('/').pop(),f));
    }
    select.append(group);
  }
}
function show(doc){
  if(file && file!==doc.file && version===null) {
    [...$('file').options].find(o=>o.value===file)?.remove();
  }
  file=doc.file;version=doc.version;
  $('home-fields').hidden=file!==home;$('source-fields').hidden=file===home;
  if(file===home){scenes=JSON.parse(doc.source);renderScene();}else $('source').value=doc.source;
  $('file').value=file;mark(version===null);
  if(version!==null) preview();
}
async function load(f){show(await api('file?file='+encodeURIComponent(f)));notify('');}
$('file').onchange=()=>{const next=$('file').value;if(discard())action(()=>load(next));else $('file').value=file;};
$('chapter').onchange=()=>{renderScene();preview();};
for(const key of ['title','subtitle','body']) $(key).oninput=()=>{scenes[$('chapter').selectedIndex][key]=$(key).value;mark(true);};
$('source').oninput=()=>mark(true);
async function rebuild(){
  notify('正在生成本地预览…');
  await api('build',{});preview(true);notify('本地预览已更新。');
}
$('save').onclick=()=>action(async()=>{
  if(dirty){
    const source=file===home?JSON.stringify(scenes,null,2)+'\n':$('source').value;
    const saved=await api('save',{file,source,version});version=saved.version;mark(false);
  }
  await rebuild();
});
$('refresh').onclick=()=>action(rebuild);
for(const id of ['desktop','mobile']) $(id).onclick=()=>{
  small=id==='mobile';$('mobile').setAttribute('aria-pressed',small);$('desktop').setAttribute('aria-pressed',!small);size();
};
new ResizeObserver(size).observe($('viewport'));
$('new').onclick=()=>{const now=new Date();$('post-date').value=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);$('new-dialog').showModal();};
document.querySelectorAll('[data-close]').forEach(el=>el.onclick=()=>el.closest('dialog').close());
$('new-form').onsubmit=event=>{
  event.preventDefault();if(!discard())return;
  const title=$('post-title').value.trim(), date=$('post-date').value;
  const slug=title.replace(/[^\p{L}\p{N}_-]+/gu,'-').replace(/^-+|-+$/g,'');
  if(!slug){$('post-title').setCustomValidity('标题中需要文字或数字');$('post-title').reportValidity();return;}
  const f='_posts/'+date+'-'+slug+'.md';
  if([...$('file').options].some(o=>o.value===f)){notify('这个日期已有同名文章，请调整标题。',true);$('new-dialog').close();return;}
  $('file').add(new Option(f.split('/')[1],f));
  show({file:f,version:null,source:'---\nlayout: post\ntitle: '+JSON.stringify(title)+'\nauthor: "Ning Xia"\ncategories: '+$('category').value+'\ndescription: ""\n---\n\n'});
  $('new-dialog').close();notify('草稿尚未写入磁盘。');$('source').focus();
};
$('post-title').oninput=()=>$('post-title').setCustomValidity('');
$('release').onclick=()=>action(async()=>{
  if(dirty) throw Error('先保存当前文稿，再查看发布清单。');
  const r=await api('review');reviewStamp=r.stamp;
  if(!r.files.length&&!r.commits) throw Error('本地与上次获取的远端记录一致，没有待发布内容。');
  $('change-list').textContent=[r.commits,r.files.join('\n'),r.ignored.length?'不包含的新文件：\n'+r.ignored.join('\n'):''].filter(Boolean).join('\n\n');
  $('release-dialog').showModal();
});
$('login').onclick=()=>action(async()=>{
  $('release-dialog').close();notify('请在 Git Credential Manager 打开的浏览器中登录 NingXia233。');
  await api('login',{});notify('本机 Git 已完成登录。现在可以发布。');
});
$('confirm').onclick=()=>action(async()=>{
  $('release-dialog').close();notify('正在检查远端、构建并推送…');
  const r=await api('publish',{stamp:reviewStamp,message:$('commit').value});
  notify('已推送 '+r.commit.slice(0,8)+'。GitHub Pages 完成部署后线上生效。');
});
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
await action(async()=>{
  const state=await api('state');origin=state.preview;populate(state.files);await load(home);
  if(state.previewError) notify(state.previewError,true);
});
