const editor=new URL(location.origin);
editor.port=Number(location.port)-1;
const page=document.getElementById('page');
const allowed=new Set('p br h1 h2 h3 h4 h5 h6 em strong del s ul ol li dl dt dd blockquote pre code hr table thead tbody tr td th sup sub span div a img figure figcaption'.split(' '));
function copy(node) {
  if(node.nodeType===Node.TEXT_NODE)return document.createTextNode(node.textContent);
  if(node.nodeType!==Node.ELEMENT_NODE || !allowed.has(node.localName))return document.createDocumentFragment();
  const el=document.createElement(node.localName);
  if(el.localName==='img') {
    const url=new URL(node.getAttribute('src')||'/',location.origin);
    if(url.origin===location.origin && url.pathname.startsWith('/assets/'))el.src=url.href;
    el.alt=node.getAttribute('alt')||'';
  }
  for(const child of node.childNodes)el.append(copy(child));
  return el;
}
let pending=null, rendering=false;
async function draw() {
  if(rendering||!window.MathJax?.typesetPromise)return;
  rendering=true;
  try {
    while(pending!==null) {
      const html=pending;pending=null;
      MathJax.typesetClear([page]);MathJax.texReset();
      if(!html){const hint=document.createElement('p');hint.className='empty';hint.textContent='正文和公式将在这里排版。';page.replaceChildren(hint);continue;}
      const template=document.createElement('template');template.innerHTML=html;
      page.replaceChildren(...[...template.content.childNodes].map(copy));
      await MathJax.typesetPromise([page]);
    }
  }catch(e){parent.postMessage({type:'proof-error',message:e.message},editor.origin);}
  finally{rendering=false;}
}
window.MathJax={startup:{typeset:false,pageReady(){return MathJax.startup.defaultPageReady().then(()=>{parent.postMessage({type:'proof-ready'},editor.origin);draw();});}},
  options:{enableMenu:false},tex:{packages:{'[+]':['ams','braket','mathtools']}},svg:{fontCache:'local'}};
window.addEventListener('message',event=>{
  if(event.source!==parent||event.origin!==editor.origin||event.data?.type!=='proof')return;
  pending=event.data.html;draw();
});
