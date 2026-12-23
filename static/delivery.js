'use strict';
const deliveryURL=()=>'/projects/'+selectedProject+'/delivery';
const deliveryShell=shell;
shell=function(){
 deliveryShell();
 if(!projectNow())return;
 const b=document.createElement('button');
 b.textContent='기준본 · 개발 인계';
 b.onclick=()=>{workspaceView='delivery';shell()};
 $('.nav').append(b);
 if(workspaceView==='delivery'){b.className='active';deliveryHome()}
};
function deliveryFields(item,form){
 const panel=document.createElement('details');
 panel.id='delivery-fields';
 panel.innerHTML='<summary>구축 범위와 기준 정보</summary><div class="section formstack">'+
 select('발행 범위','deliveryScope',['포함','보류','제외'],item.deliveryScope||'포함')+
 wa('제외 또는 보류 사유','scopeReason',item.scopeReason)+wa('충돌 해결 결정과 승인 근거','resolution',item.resolution)+'</div>';
 $('.section',panel).insertAdjacentHTML('beforeend',
 select('세부 분류','category',['','기능','업무','정책','업무 규칙','규약','규정','품질'],item.category)+
 wa('적용 대상·조건 및 예외 범위','appliesTo',item.appliesTo)+
 wf('규칙 우선순위 · 1부터','rank',item.rank,'number')+
 select('규칙 전파','propagate',['','직접만','하위 포함'],item.propagate)+
 wf('시행일','effective',item.effective,'date')+wf('효력 종료일','expires',item.expires,'date')+
 wf('발행 주체','authority',item.authority)+wf('조항·버전','clause',item.clause)+
 select('지식 상태','lifecycle',['','사용','폐기'],item.lifecycle));
 $('.section',panel).insertAdjacentHTML('beforeend',
 wa('화면·컴포넌트 ID와 디자인 버전','screenRef',item.screenRef)+wa('API 경로·요청·응답·오류','apiSpec',item.apiSpec)+wa('데이터 사전·보관과 파기','dataSpec',item.dataSpec)+
 wf('변경 요청자','requester',item.requester)+wf('추가 비용과 계약 범위','changeCost',item.changeCost)+wf('일정 영향','changeDays',item.changeDays));
 $('#ws-ready',form).before(panel);
 for(const el of form.querySelectorAll('[name=targetVersion]')){
  const card=el.closest('.repeat-card'),id=$('[name=requirementId]',card).value;
  const target=localReqs().find(x=>x.id===id);
  if(target&&+el.value!==target.version){
   const b=document.createElement('button');b.type='button';b.textContent='참조 v'+el.value+' → v'+target.version+' 검토 후 적용';
   b.onclick=()=>{if($('[name=requirementId]',card).value!==id)return;el.value=target.version;el.dispatchEvent(new Event('input',{bubbles:true}));b.remove()};
   card.append(b);
  }
 }
}
const versionLabel=r=>esc(r.title)+' · v'+r.version;
async function deliveryHome(){
 const box=$('#content'),url=deliveryURL();
 box.innerHTML='<p>발행 조건을 확인하고 있습니다…</p>';
 try{
  const data=await api(url);
  if(!box.isConnected)return;
  const {issues,ids,items}=data;
  const editOK=projectNow().myAccess!=='view',admin=me.role==='admin';
  box.innerHTML='<div class="hero"><div><div class="eyebrow">PROJECT BASELINE</div><h1>기준본과 개발 인계</h1><p>고객이 승인한 버전을 발행하면 이후 작업본을 수정해도 기준본은 유지됩니다.</p></div></div>'+
   '<div id="delivery" class="formstack"><section class="panel section formstack" id="published">'+
   (ids.length?select('발행 기준본','bid',[...ids].reverse(),ids.at(-1))+'<div id="release" class="formstack"></div>':'아직 발행된 기준본이 없습니다.')+'</section>'+
   '<section class="panel section formstack" id="preflight"><h2>작업본 점검 · '+Object.keys(issues).length+'건 보완 · '+(items.length-Object.keys(issues).length)+' / '+items.length+' 통과</h2>'+
   items.map(r=>'<div class="check-row"><button data-req="'+r.id+'">'+versionLabel(r)+'</button><span>'+esc(r.deliveryScope||'포함')+' · '+esc(r.status)+'</span><span>'+esc(issues[r.id]?[issues[r.id].join(' / '),r.owner,r.due||'기한 미정'].join(' · '):'점검 통과')+'</span></div>').join('')+'</section>'+
   (admin?'<form id="publish" class="panel section formstack"><h2>고객 승인 기록</h2><p>실제 합의 내용을 기록합니다. 고객 서명은 별도 증빙을 연결하세요.</p>'+wf('고객 승인자','customer')+wf('승인일','approvedOn','','date')+wf('합의 증빙 문서 또는 링크','proof')+'<button class="primary">기준본 발행</button><p role="alert"></p></form>':'')+'</div>';
  for(const b of box.querySelectorAll('[data-req]'))b.onclick=()=>edit({id:b.dataset.req,summary:true});
  if(admin)$('#publish').onsubmit=async e=>{
   e.preventDefault();const f=e.target;
   if(!confirm('표시된 범위와 고객 승인 기록으로 변경할 수 없는 기준본을 발행할까요?'))return;
   try{const saved=await api(url+'/publish','POST',{...Object.fromEntries(new FormData(f)),token:data.token});toast(saved.id+' 발행 완료');await load()}
   catch(err){$('[role=alert]',f).textContent=err.message}
  };
  intakePanel(data,url,editOK);
  $('#preflight').insertAdjacentHTML('beforeend','<details><summary>고객 확인용 요약 미리보기</summary>'+items.map(r=>'<h3>'+versionLabel(r)+' · '+esc(r.deliveryScope||'포함')+'</h3><p>'+esc((r.deliveryScope||'포함')==='포함'?[r.flow,r.expected].join(' → '):r.scopeReason)+'</p>').join('')+'</details>');
  const picker=$('[name=bid]',box);
  if(picker){
   picker.onchange=async()=>{
    const id=picker.value,target=$('#release',box);
    const release=await api(url+'/'+id);
    if(picker.value!==id||!target.isConnected)return;
    target.innerHTML='<h2>'+id+' · '+esc(release.approval.customer)+' 승인</h2><p>'+esc(release.approval.approvedOn)+' · '+esc(release.approval.proof)+'</p><div class="row"><a href="/api'+url+'/'+id+'/build">개발 기준본 ZIP</a><a href="/api'+url+'/'+id+'/customer">고객용 정의서 ZIP</a></div>'+
     release.items.map(r=>'<p>'+versionLabel(r)+' · '+esc(r.deliveryScope||'포함')+'</p>').join('');
    await execution(target,release,url+'/'+id+'/tracking',editOK);
   };
   await picker.onchange();
  }
 }catch(e){box.textContent=e.message}
}

function intakePanel(data,url,editOK){
 const {parts,ledger,methods,focus,items,pending}=data;
 const panel=document.createElement('details');panel.className='panel section';
 panel.innerHTML='<summary>인터뷰와 고객 요청 대장 · 원문 '+parts.length+'개 구간 중 '+pending+'개 확인 필요</summary><p>'+esc(focus)+'</p>'+
 '<details><summary>인터뷰 질문 순서</summary>'+methods.map(([name,q])=>'<p><strong>'+esc(name)+'</strong> · '+esc(q)+'</p>').join('')+'</details>'+
 '<p class="help">공용 자료를 줄 단위로 대조합니다. 한 줄에 여러 요청이 있으면 관련 요건을 모두 선택하세요. 단순 배경이나 제목은 사유를 남기고 제외합니다. 줄 수는 실제 요구 수와 다를 수 있습니다.</p>';
 $('#preflight').before(panel);
 if(!parts.length){panel.insertAdjacentHTML('beforeend','<p>AI와 요건 만들기에서 고객 회의록을 자료로 등록하세요.</p>');return}
 const form=document.createElement('form');form.className='formstack';
 for(const p of parts){
  const x=ledger.entries[p.key]||{},row=document.createElement('details');
  row.dataset.segment=p.key;
  row.innerHTML='<summary>'+esc([x.state||'미분류',p.name,'문자 '+(p.start+1),p.text.slice(0,60)].join(' · '))+'</summary><p>'+esc(p.text)+'</p>'+
   '<fieldset class="formstack" '+(editOK?'':'disabled')+'>'+select('처리','state',['미분류','채택','중복','보류','제외','질문'],x.state)+
   wa('이해관계자별 의견과 차이','opinion',x.opinion)+wa('결정·질문 및 근거','reason',x.reason)+
   wf('결정 담당자','owner',x.owner)+wf('기한','due',x.due,'date')+
   '<label>관련 요건 · 복수 선택<select name="targets" multiple>'+items.map(r=>'<option value="'+r.id+'" '+(x.targets?.includes(r.id)?'selected':'')+'>'+versionLabel(r)+'</option>').join('')+'</select></label></fieldset>';
  form.append(row);
 }
 if(editOK)form.insertAdjacentHTML('beforeend','<button class="primary">요청 대장 저장</button><p role="alert"></p>');
 panel.append(form);
 form.onsubmit=async e=>{
  e.preventDefault();
  const entries=[...form.querySelectorAll('[data-segment]')].map(row=>({key:row.dataset.segment,...Object.fromEntries([...row.querySelectorAll('[name]')].map(x=>[x.name,x.multiple?[...x.selectedOptions].map(o=>o.value):x.value]))}));
  try{await api(url+'/ledger','POST',{version:ledger.version,entries});await deliveryHome();toast('요청 대장 저장 완료')}
  catch(err){$('[role=alert]',form).textContent=err.message}
 };
}

async function execution(target,b,url,editOK){
 const state=await api(url);
 if(!target.isConnected||$('[name=bid]').value!==b.id)return;
 const rows=b.items.filter(r=>(r.deliveryScope||'포함')==='포함'),values=Object.values(state.entries);
 const count=(k,v)=>values.filter(x=>x[k]===v).length;
 const pass=count('result','통과');
 target.insertAdjacentHTML('beforeend','<h3>구현 완료 '+count('progress','구현 완료')+'/'+rows.length+' · 검수 실시 '+(pass+count('result','실패'))+'/'+rows.length+' · 통과 '+pass+'/'+rows.length+'</h3><p>'+(pass===rows.length?'인수 검토 가능':'인수 대기')+'</p>');
 for(const r of rows){
  const x=state.entries[r.id]||{},panel=document.createElement('details'),c=b.changes.find(c=>c.id===r.id);
  panel.innerHTML='<summary>'+versionLabel(r)+' · '+esc(x.progress||'대기')+' / '+esc(x.result||'미실시')+'</summary>'+
  '<p>'+esc([r.id,r.screenRef,r.apiSpec,r.dataSpec,r.expected].filter(Boolean).join(' · '))+'</p>'+
  '<p>'+esc(b.parts.filter(p=>b.ledger.entries[p.key]?.targets.includes(r.id)).map(p=>p.name+' · 문자 '+(p.start+1)+' · '+p.text).join(', '))+'</p>'+
  (c?'<p>'+esc([c.before?'v'+c.before+' → v'+c.after:'신규',r.requester,r.changeReason,r.changeImpact,r.changeCost,r.changeDays].filter(Boolean).join(' · '))+'</p>':'')+
  ['issue','pr','commit'].filter(k=>x[k]).map(k=>'<a href="'+esc(x[k])+'" target="_blank" rel="noopener">'+k+' ↗ </a>').join('')+
  '<form><fieldset class="formstack" '+(editOK?'':'disabled')+'>'+select('구현 상태','progress',['대기','구현 중','구현 완료'],x.progress)+
  [['GitHub 이슈 URL','issue'],['PR URL','pr'],['커밋 URL','commit'],['빌드','build'],['검수 환경','env'],['검수자','tester']].map(([label,k])=>wf(label,k,x[k])).join('')+
  select('검수 결과','result',['미실시','통과','실패'],x.result)+wa('실제 결과와 증빙','evidence',x.evidence)+'<button>구현·검수 기록 저장</button></fieldset><p role="alert"></p></form>';
  target.append(panel);
  $('form',panel).onsubmit=async e=>{
   e.preventDefault();
   try{await api(url,'POST',{...Object.fromEntries(new FormData(e.target)),id:r.id,version:state.version});await $('[name=bid]').onchange();toast('기록 저장 완료')}
   catch(err){$('[role=alert]',panel).textContent=err.message}
  };
 }
}
