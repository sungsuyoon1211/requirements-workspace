'use strict';
const workspaceShell=shell;
shell=function(){
 workspaceShell();
 if(!projectNow())return;
 const button=document.createElement('button');
 button.textContent='▤ 업무 위키';
 button.onclick=()=>{workspaceView='wiki';shell()};
 $('.nav').append(button);
 if(workspaceView==='wiki'){button.className='active';showWiki()}
};
async function showWiki(){
 const container=$('#content'),url='/projects/'+selectedProject+'/wiki';
 container.textContent='연결과 근거를 정리하고 있어요…';
 try{
  const {nodes,pages}=await api(url);
  if(!container.isConnected)return;
  const list=Object.values(nodes);
  container.innerHTML='<div class="hero"><div><div class="eyebrow">WORKSPACE WIKI</div><h1>업무 위키</h1><p>확인된 관계만 경로에 포함합니다. 예외와 충돌은 근거를 검토하세요.</p></div><a href="/api'+url+'/export">위키 ZIP 다운로드</a></div>'+
  '<div class="section panel formstack"><div class="row" id="wiki-actions"></div><label>문서 선택<select id="wiki-page">'+['업무','요건','규칙'].map(k=>'<optgroup label="'+k+'">'+list.filter(n=>n.kind===k).map(n=>'<option value="'+n.id+'">'+esc(n.title)+' · '+n.id+'</option>').join('')+'</optgroup>').join('')+'</select></label><div id="wiki-body" class="formstack"></div></div>';
  const picker=$('#wiki-page'),body=$('#wiki-body');
  const link=id=>'<button type="button" data-page="'+id+'">'+esc(nodes[id].title)+'</button>';
  function draw(id){
   picker.value=id;
   const n=nodes[id];
   if(!n){body.textContent='첫 업무를 등록해 주세요.';return}
   const paths=n.paths.map(path=>'<p>'+(path.exception?'예외 경로 · ':'')+path.steps.map(e=>esc(e.type)+' '+link(e.id)+' ('+esc(e.reason)+')').join(' → ')+'</p>');
   const children=list.filter(x=>x.paths.some(p=>p.id===id));
   body.innerHTML='<h2>'+esc(n.title)+' · '+n.kind+' v'+n.version+'</h2><button id="wiki-edit">원문과 연결 보기</button>'+
    relationshipDiagram(n,nodes)+
    '<h3>우선순위별 규칙</h3>'+n.rules.map(p=>{const x=nodes[p.id],m=x.metadata;return '<p>'+esc(m.rank||'미정')+' · '+link(x.id)+' '+esc([p.exception?'예외':m.category,m.appliesTo,m.clause,m.expires].filter(Boolean).join(' · '))+'</p>'}).join('')+
    n.issues.map(v=>'<p class="hint-banner">'+esc(v)+'</p>').join('')+
    '<h3>상위 업무와 적용 규칙</h3>'+(paths.join('')||'상위 경로 없음')+
    '<h3>영향을 받는 하위 항목</h3><div class="row">'+(children.map(x=>link(x.id)).join('')||'하위 항목 없음')+'</div>'+
    '<h3>직접 연결과 역참조</h3>'+[...n.links.map(e=>'→ '+esc(e.type)+' '+link(e.id)),...n.incoming.map(e=>'← '+esc(e.type)+' '+link(e.id))].map(v=>'<p>'+v+'</p>').join('')+
    '<details><summary>문서와 근거</summary><pre class="preserve-text">'+esc(pages[id+'.md'])+'</pre></details>';
   $('#wiki-edit').onclick=()=>edit({id,summary:true});
  }
  body.onclick=e=>{const id=e.target.closest('[data-page]')?.dataset.page;if(id)draw(id)};
  picker.onchange=()=>draw(picker.value);
  function action(label,fn){
   const b=document.createElement('button');b.textContent=label;b.onclick=fn;$('#wiki-actions').append(b)
  }
  if(projectNow().myAccess!=='view')for(const kind of ['업무','규칙','요건'])action('＋ '+kind,()=>edit({nodeType:kind,kind:kind==='요건'?'기능 변경':'업무·정책 변경'}));
  action('점검 목록',()=>{picker.value='';body.innerHTML=list.flatMap(n=>n.issues.map(v=>'<p>'+link(n.id)+' · '+esc(v)+'</p>')).join('')||'발견된 항목 없음'});
  action('변경 기록',()=>{picker.value='';body.innerHTML='<pre class="preserve-text">'+esc(pages['log.md'])+'</pre>'});
  draw(picker.value);
 }catch(e){container.textContent=e.message}
}

function relationshipDiagram(n,nodes){
 const side=(edges,arrow)=>edges.map(e=>'<button type="button" data-page="'+e.id+'">'+esc(nodes[e.id].title)+' v'+nodes[e.id].version+' · '+esc(e.type)+' '+arrow+'</button>').join('')||'—';
 return '<div class="row"><div class="formstack">'+side(n.incoming,'→')+'</div><strong>'+esc(n.title)+' v'+n.version+'</strong> → <div class="formstack">'+side(n.links,'')+'</div></div>';
}
