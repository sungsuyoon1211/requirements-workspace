'use strict';
const impactJobs=new Map();
const impactUrl=pid=>'/projects/'+pid+'/impact';
function impactEnabled(pid){
 try{return localStorage.getItem('impact-off:'+me.username+':'+pid)!=='1'}catch{return true}
}
function analyzeRow(r,refresh=false){
 const key=[me.username,r.projectId,r.id,r.version].join('/');
 if(!impactJobs.has(key)){
  const job=api(impactUrl(r.projectId)+'/'+r.id,'POST',{version:r.version,refresh}).finally(()=>impactJobs.delete(key));
  impactJobs.set(key,job);
 }
 return impactJobs.get(key);
}
async function autoImpact(saved){
 if(!impactEnabled(saved.projectId))return;
 const account=me.username;
 try{
  const result=await analyzeRow(saved);
  if(me?.username!==account||selectedProject!==saved.projectId)return;
  if($('#ai-results'))await showImpactResults($('#ai-results'),selectedProject);
  if(result.total)toast((result.aiCount?'AI 분석':'공통 표현 비교')+' · 검토 후보 '+result.suggestions.length+'건 · 연결·영향 보기에서 확인');
 }catch(error){if(me?.username===account&&selectedProject===saved.projectId)toast('저장 완료 · 관계 분석을 다시 시도하세요. '+error.message)}
}
const impactNames={title:'제목',need:'목적',flow:'동작',states:'상태',expected:'완료 기준',scope:'범위',kind:'유형',interfaces:'연동',dataUses:'데이터',policyDetail:'정책',exceptionDetail:'예외',responsibility:'권한',appliesTo:'적용 대상',category:'분류',nfr:'품질',scenarios:'검수',clause:'조항',screenRef:'화면',apiSpec:'API',dataSpec:'데이터 사전',nodeType:'위키 유형'};
function impactCard(result,editable){
 const box=document.createElement('details');
 box.className='panel section formstack';
 const title=result.title+' v'+result.version;
 box.innerHTML='<summary>'+esc(title)+' · 제안 '+result.suggestions.length+'건'+(result.stale?' · 이전 분석, 재분석 필요':'')+'</summary>'+
 '<p>'+esc(result.changed.length?'직전 버전 대비 변경 · '+result.changed.map(k=>impactNames[k]||k).join(', '):'저장된 업무 기준 비교')+'</p>'+
 '<p>비교 대상 '+result.total+'건 · AI '+result.aiCount+'건 · 공통 표현 비교 '+(result.total-result.aiCount)+'건'+(result.failed?' · AI 호출 실패로 대체 분석':'')+(result.rejected?' · 근거 또는 형식 불일치 '+result.rejected+'건 제외':'')+'</p>';
 if(!result.suggestions.length)box.insertAdjacentHTML('beforeend','<p>제안할 연결을 찾지 못했습니다. 실제 영향 여부는 담당자가 확인하세요.</p>');
 for(const s of result.suggestions){
  const row=document.createElement('article');
  row.className='impact-item';
  const peer=s.peerTitle+' v'+s.peerVersion,forward=s.source===result.id;
  row.innerHTML='<strong>'+esc(s.ai?'AI · 예상 영향 '+s.risk:'공통 표현 후보 · AI 미사용')+'</strong><h3>'+esc((forward?title:peer)+' → '+s.type+' → '+(forward?peer:title))+'</h3>'+
   '<p>'+esc(s.reason)+'</p><p>현재 근거 · '+esc(s.quote)+'</p><p>상대 근거 · '+esc(s.peerQuote)+'</p><p>예상 영향 · '+esc(s.impact)+'</p><p>재검토 · '+esc(s.check)+'</p>';
  if(s.existing)row.insertAdjacentHTML('beforeend','<p>이미 등록된 관계</p>');
  else if(!result.stale&&editable){
   const b=document.createElement('button');b.textContent='연결 제안으로 열기';
   b.onclick=async()=>{
    const pid=selectedProject;
    try{
     const updates=await api(impactUrl(pid));
     if(pid!==selectedProject||!b.isConnected)return;
     if(!updates.some(x=>x.id===result.id&&!x.stale&&x.token===result.token))return toast('기준이 변경됐습니다. 다시 분석하세요.');
     const item=await api('/requirements/'+s.source);
     if(pid!==selectedProject||!b.isConnected)return;
     if(item.schemaVersion!==2)return toast('기존 요건을 최신 양식으로 먼저 저장하세요.');
     if(me.role!=='admin'&&(item.signoff||item.everSigned))return toast('확정 요건은 관리자가 변경할 수 있습니다.');
     await edit(item,false,{...s,version:forward?result.version:s.peerVersion,targetVersion:forward?s.peerVersion:result.version});
    }catch(e){toast(e.message)}
   };
   row.append(b);
  }
  box.append(row);
 }
 return box;
}
async function showImpactResults(box,pid,focus){
 const stamp=Symbol();box.stamp=stamp;
 try{
  const rows=await api(impactUrl(pid));
  if(!box.isConnected||box.stamp!==stamp||pid!==selectedProject)return;
  $('#impact-map')?.updateReports(rows);
  box.replaceChildren();
  if(!rows.length){box.textContent='저장하거나 전체 분석을 실행하면 이곳에 제안이 표시됩니다.';return}
  rows.sort((a,b)=>Number(b.id===focus)-Number(a.id===focus));
  for(const r of rows){
   const card=impactCard(r,projectNow().myAccess!=='view');
   card.open=box.childElementCount===0;box.append(card);
  }
 }catch(e){if(box.isConnected)$('#impact-map')?.updateReports(null);box.textContent=e.message}
}
function mountImpact(){
 mountImpactMap();
 const pid=selectedProject,section=document.createElement('section');
 section.className='panel section formstack';
 section.innerHTML='<h2>AI 연관관계와 변경 영향 제안</h2><p>수동 연결이 없어도 같은 프로젝트의 업무 내용과 변경 전후를 비교합니다. 제안은 검토 후 확인으로 바꿔 저장해야 반영됩니다.</p>'+
 (projectNow().myAccess==='view'?'':'<label><input type="checkbox" id="auto-impact" '+(impactEnabled(pid)?'checked':'')+'> 이 브라우저에서 요건 저장 후 자동 분석</label><p class="help">연결된 AI에 같은 프로젝트의 요건 요약을 보내며 사용량이 발생할 수 있습니다. 전체 분석은 요건별로 호출합니다. AI 미연결 시 공통 표현만 비교합니다.</p><div class="row"><button id="ai-one">선택 요건 분석</button><button id="ai-all">기존 요건 전체 분석</button><button id="ai-stop" hidden>다음 분석 중지</button></div>')+
 '<p role="status"></p><div id="ai-results" class="formstack"></div>';
 $('#content').append(section);
 const box=$('#ai-results',section),msg=$('[role=status]',section),toggle=$('#auto-impact',section);
 showImpactResults(box,pid);
 if(!toggle)return;
 toggle.onchange=()=>{try{localStorage.setItem('impact-off:'+me.username+':'+pid,toggle.checked?'0':'1')}catch{toggle.checked=true;toast('브라우저 설정을 저장할 수 없습니다.')}};
 const one=$('#ai-one'),all=$('#ai-all'),stop=$('#ai-stop');
 let stopped=false;
 stop.onclick=()=>{stopped=true;stop.disabled=true};
 async function run(single){
  const focus=$('#impact-requirement').value;
  const rows=localReqs().filter(r=>!single||r.id===focus);
  if(!rows.length){msg.textContent='분석할 요건을 선택하거나 먼저 등록하세요.';return}
  if(!single&&!confirm('요건 '+rows.length+'건을 차례로 비교할까요? 연결한 AI의 사용량이 발생할 수 있습니다.'))return;
  one.disabled=all.disabled=true;stop.hidden=single;stopped=stop.disabled=false;
  let n=0;
  try{
   for(const r of rows){
    if(stopped||!box.isConnected||pid!==selectedProject)break;
    msg.textContent='분석 중 · '+(n+1)+' / '+rows.length+' · '+r.title;
    await analyzeRow(r,true);n++;
   }
   msg.textContent='분석 완료 · '+n+' / '+rows.length;
  }catch(e){msg.textContent=e.message}
  finally{one.disabled=all.disabled=false;stop.hidden=true;if(box.isConnected)await showImpactResults(box,pid,focus)}
 }
 one.onclick=()=>run(true);all.onclick=()=>run(false);
}

