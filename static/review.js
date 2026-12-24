'use strict';
// Scope pending work by account, project and session. Serialize writes per draft.
const pendingDrafts=new Map();
function draftHandle(key){
 const url=guidePath()+'drafts/'+key;
 const identity=me.username+'|'+url;
 if(!pendingDrafts.has(identity))pendingDrafts.set(identity,{url,queue:Promise.resolve()});
 return pendingDrafts.get(identity);
}
function putDraft(d,value,delay=350){
 clearTimeout(d.timer);d.value=value;
 const token=csrf;
 d.flush=()=>{
  clearTimeout(d.timer);d.flush=null;
  d.queue=d.queue.then(async()=>{
   const res=await fetch('/api'+d.url,{method:'PUT',keepalive:new Blob([JSON.stringify(value)]).size<50000,headers:{'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify({value})});
   if(!res.ok)throw Error('임시 저장 실패');
  }).catch(()=>toast('임시 저장에 실패했어요. 입력을 복사한 뒤 로그인 상태를 확인하세요.'));
 };
 if(delay)d.timer=setTimeout(d.flush,delay);else d.flush();
}
async function getDraft(d){
 if('value' in d)return d.value;
 const result=await api(d.url);
 return 'value' in d?d.value:result.value;
}
window.addEventListener('pagehide',()=>{for(const d of pendingDrafts.values())d.flush?.()});
function saveChatDraft(){
 if(!$('#guide-input')||guideSession?.continuedTo)return;
 const d=draftHandle(guideSession?.id||'new');
 putDraft(d,{text:$('#guide-input').value,level:guideLevel(),version:guideSession?.version||0});
}
async function moveNewDraft(id,text,level){
 const target=draftHandle(id);
 putDraft(target,{text,level,version:0},0);
 putDraft(draftHandle('new'),null,0);
}
function clearChatDraft(id){putDraft(draftHandle(id),null,0)}
async function restoreChatDraft(){
 const input=$('#guide-input'),level=$('#guide-level');
 if(!input||guideSession?.continuedTo)return;
 const d=draftHandle(guideSession?.id||'new');
 input.addEventListener('input',saveChatDraft);level.addEventListener('change',saveChatDraft);
 const value=await getDraft(d).catch(()=>null);
 if(!input.isConnected||!value||input.value)return;
 if(value.version!==(guideSession?.version||0)&&!confirm('이전 버전의 임시 답변을 불러올까요?'))return;
 input.value=value.text;level.value=value.level;level.dispatchEvent(new Event('change'));input.dispatchEvent(new Event('input'));
}
function drawGuidePreservingInput(){
 const text=$('#guide-input').value,level=guideLevel();
 drawGuide();$('#guide-input').value=text;$('#guide-level').value=level;$('#guide-level').onchange();
}
function clearEditorDraft(r){putDraft(draftHandle(r.id||'editor'),null,0)}
function monitorEditor(){
 const form=$('#workspace-form'),d=draftHandle(active.id||'editor');
 const save=()=>{if(form.isConnected&&$('#editor').open&&!$('#ws-save').disabled)putDraft(d,editorValues())};
 form.addEventListener('input',save);
 form.addEventListener('change',save);
 form.addEventListener('click',e=>{if(e.target.closest('[data-add],[data-remove]'))queueMicrotask(save)});
}
const baseEdit=edit;
edit=async function(item={},fromAI=false,proposal=null){
 const epoch=guideEpoch;
 if(item.summary){
  try{item=await api('/requirements/'+item.id)}catch(e){toast(e.message);return}
  if(epoch!==guideEpoch)return;
 }
 const draft=await getDraft(draftHandle(item.id||'editor')).catch(()=>null);
 if(epoch!==guideEpoch)return;
 if(draft){
  if((draft.version||0)!==(item.version||0)){
   if(!confirm('다른 버전의 임시 입력이 있습니다. 최신 요건을 열고 임시 입력을 따로 확인할까요?'))return;
  }else if(confirm('작성 중이던 임시 입력이 있습니다. 불러올까요?')){
   item=draft;fromAI=false;
  }
 }
 if(proposal){
  if(item.id!==proposal.source||item.version!==proposal.version||item.projectId!==selectedProject){toast('버전이 변경됐습니다. 다시 분석하세요.');return}
  if(item.relations?.some(x=>x.type===proposal.type&&x.requirementId===proposal.target)){toast('이미 입력된 연결입니다.');return}
  item={...item,relations:[...(item.relations||[]),{type:proposal.type,requirementId:proposal.target,status:'제안',reason:proposal.reason,targetVersion:proposal.targetVersion}],_connectionProposalCount:1};
  fromAI=true;
 }
 baseEdit(item);
 if(!$('#workspace-form'))return;
 if(draft&&draft.version!==item.version){
  const box=document.createElement('details');
  box.innerHTML='<summary>이전 버전 임시 입력 비교</summary><pre class="preserve-text">'+esc(JSON.stringify(draft,null,2))+'</pre>';
  $('.dialog-body',$('#workspace-form')).prepend(box);
 }
 showTrace(item,$('#workspace-form'));
 monitorEditor();dirty=fromAI||item===draft;
 if(fromAI)putDraft(draftHandle(item.id||'editor'),editorValues());
 return fromAI;
};
function mergeExamples(existing,examples){
 const rows=structuredClone(existing||[]),key=x=>JSON.stringify([x.given.trim(),x.when.trim(),x.then.trim()]);
 const seen=new Set(rows.map(key)),ids=new Set(rows.map(r=>r.id));
 let i=1;
 for(const b of examples){
  if(!b.given||!b.when||!b.then||seen.has(key(b)))continue;
  while(ids.has('SC-'+String(i).padStart(2,'0')))i++;
  rows.push({...b,id:'SC-'+String(i++).padStart(2,'0'),agreement:'제안',test:'미실시'});
  seen.add(key(b));
 }
 return rows;
}
function compareDraft(original,session){
 const root=session.rootSessionId||session.id,link=original.guideLinks?.[root];
 const base=link?.draft||(session.baseRequirement?.id?session.baseRequirement:{});
 const merged={...original},conflicts=[];
 for(const [field,v] of Object.entries(session.result.draft)){
  if(!v.trim()||v===original[field]||v===base[field])continue;
  if(!original.id||(!link&&session.baseRequirement?.id&&original[field]===base[field])||
    (link&&original.version===link.version&&original[field]===base[field]))merged[field]=v;
  else conflicts.push({field,v,current:original[field]||''});
 }
 return {merged,conflicts};
}
async function reviewGuide(){
 const s=guideSession,r=s.result,root=s.rootSessionId||s.id,epoch=guideEpoch;
 const found=localReqs().find(x=>x.guideRoots?.includes(root)||x.guideLinks?.[root]||(x.source||'').includes('AI 작성 대화 '+root));
 const id=s.baseRequirement?.id||found?.id;
 try{
  const original=id?await api('/requirements/'+id):{};
  if(guideSession!==s||guideEpoch!==epoch)return;
  const {merged:item,conflicts}=compareDraft(original,s);
  item.projectId=selectedProject;item.guideRef={id:s.id,version:s.version};
  const source='AI 작성 대화 '+root;
  if(!item.source?.includes(source))item.source=[item.source,source].filter(Boolean).join('\n');
  if(!id){item.status='수집';item.questions={exceptions:'모르겠어요',interfaces:'모르겠어요',policy:'모르겠어요'}}
  item.nfr=[...(original.nfr||[])];
  for(const criterion of r.nfr||[])if(!item.nfr.some(x=>Object.keys(criterion).every(k=>x[k]===criterion[k])))item.nfr.push(criterion);
  item.scenarios=mergeExamples(original.scenarios,r.bdd);
  item.decisions=mergeGuideQuestions(original.decisions||[],r.gaps);
  item.nextAction=original.nextAction||r.gaps[0]||'담당자와 AI 제안 내용 확인';
  if(!await edit(mergeConnectionProposals(item,r),true))return;
  const form=$('#workspace-form');
  if(item.scenarios.length>(original.scenarios||[]).length||item.nfr.length>(original.nfr||[]).length)$('#repeat-scenarios').closest('details').open=true;
  if(!conflicts.length)return;
  const panel=document.createElement('section');panel.className='section info formstack';
  panel.innerHTML='<strong>기존 내용과 다른 제안 · 현재 값을 유지합니다</strong>';
  for(const {field,v,current} of conflicts){
   const block=document.createElement('div');
   block.innerHTML='<strong>'+esc(guideLabels[field])+'</strong><p class="preserve-text">저장된 내용 · '+esc(current||'비어 있음')+'</p><p class="preserve-text">AI 제안 · '+esc(v)+'</p><button type="button">이 제안 반영</button>';
   $('button',block).onclick=()=>{const el=form.elements.namedItem(field);el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));block.remove()};
   panel.append(block);
  }
  $('.dialog-body',form).prepend(panel);
 }catch(e){toast(e.message)}
}

// Debounced checks send changed groups only. A cache miss (another tab) resyncs once.
const checksByForm=new WeakMap();
async function checkEditor(form){
 const fields=editorValues();
 const prior=checksByForm.get(form);
 const state={id:prior?.id||String(Date.now())+'-'+Math.random(),rev:(prior?.rev||0)+1,fields:{}};
 const changes={};
 for(const k of ['projectId','schemaVersion','kind','title','need','flow','expected','scope','states','responsibility','relations','dataUses','questions','exceptionDetail','policyDetail','decisions','scenarios','interfaces','nfr']){
  state.fields[k]=JSON.stringify(fields[k]);
  if(!prior||state.fields[k]!==prior.fields[k])changes[k]=fields[k];
 }
 checksByForm.set(form,state);
 const request={checkId:state.id,rev:state.rev,prev:prior?.rev,changes,full:!prior};
 let result=await api('/check','POST',request);
 if(result.resync)result=await api('/check','POST',{...request,full:true,changes:fields});
 if(checksByForm.get(form)===state)qualityNotes(form,fields);
 return result;
}
function qualityNotes(form,f){
 const issues=[];
 const normalize=x=>(x||'').toLowerCase().replace(/\s/g,'');
 const match=localReqs().find(x=>x.id!==f.id&&normalize(x.title)===normalize(f.title));
 if(match)issues.push('같은 제목의 요건 '+match.id+'이 있습니다. 범위와 중복을 확인하세요.');
 if(/빠르게|편리하게|적절히|가능한 한|최대한|신속히|충분히/.test(f.expected+f.flow))issues.push('측정하기 어려운 표현이 있습니다. 조건과 관찰 가능한 결과를 적어 주세요.');
 if(/(불가|금지|허용하지 않)/.test(f.flow)&&/(허용한다|가능하다)/.test(f.expected))issues.push('동작과 완료 기준의 허용 여부가 다른지 확인하세요.');
 if(f.questions.policy==='없어요'&&f.decisions.some(x=>x.status==='미정'))issues.push('정책이 없다고 답했지만 미정 질문이 남아 있습니다. 다른 종류의 질문인지 검토하세요.');
 let panel=$('#quality-notes',form);
 if(!panel){panel=document.createElement('div');panel.id='quality-notes';$('#ws-ready',form).before(panel)}
 panel.innerHTML=issues.length?'<div class="section hint-banner"><strong>내용 검토 제안</strong>'+issues.map(v=>'<p>'+esc(v)+'</p>').join('')+'</div>':'';
}
function interviewSelection(){
 const relatedSessions=[...document.querySelectorAll('[name=related-chat]:checked')].map(e=>e.value);
 const id=$('#excerpt-source').value;
 return {relatedSessions,excerpt:id?{id,start:Number($('#excerpt-start').value)-1,end:Number($('#excerpt-end').value)}:null};
}
function addInterviewTools(s,r){
 for(const pre of document.querySelectorAll('[data-doc]')){
  const details=pre.closest('details');
  details.ontoggle=async()=>{
   if(!details.open||pre.textContent)return;
   try{pre.textContent=(await api(guidePath()+'sources/'+pre.dataset.doc)).text}catch(e){toast(e.message)}
  };
 }
 const panel=document.createElement('details');
 const other=guideSessions.filter(x=>x.id!==s?.id);
 panel.innerHTML='<summary>이전 대화와 자료 구간 선택</summary><div class="section formstack">'+
 other.map(x=>'<label><span><input type="checkbox" name="related-chat" value="'+esc(x.id)+'" '+(s?.relatedSessions?.includes(x.id)?'checked':'')+'> '+esc(guideSessionLabel(x))+'</span><small>'+esc(x.id)+'</small></label>').join('')+
 '<p class="help">선택한 내 대화도 검색합니다. 자료 구간을 지정하면 이번 질문에서는 해당 구간만 자료로 검색합니다.</p><label>자료<select id="excerpt-source"><option value="">모든 자료</option>'+
 guideSources.map(x=>'<option value="'+x.id+'">'+esc(x.name)+'</option>').join('')+'</select></label>'+
 '<label>시작 문자<input type="number" id="excerpt-start" min="1" value="1"></label><label>끝 문자 포함<input type="number" id="excerpt-end" min="1"></label><small id="excerpt-size"></small></div>';
 $('#guide-level').closest('label').after(panel);
 const source=$('#excerpt-source');
 source.onchange=()=>{
  const doc=guideSources.find(x=>x.id===source.value);const n=doc?.length??Array.from(doc?.text||'').length;
  $('#excerpt-start').value=1;$('#excerpt-end').value=n||'';
  $('#excerpt-size').textContent=n?'원문 '+n+'자 · 선택한 구간도 길면 일부를 검색합니다.':'';
 };
 const input=$('#guide-input'),button=document.createElement('button');
 button.type='button';button.textContent='긴 답변 자료로 보관';button.hidden=true;
 const hint=()=>{button.hidden=new Blob([input.value]).size<30000};
 input.addEventListener('input',hint);input.after(button);
 button.onclick=async()=>{
  if(!confirm('이 답변을 프로젝트 팀이 볼 수 있는 공용 자료로 보관할까요?'))return;
  const text=input.value;
  button.disabled=true;
  try{
   const saved=await api(guidePath()+'sources','POST',{name:'장문 답변 '+new Date().toLocaleString(),text});
   if(!input.isConnected)return;
   guideSources.push(saved);
   if(input.value===text){input.value='';saveChatDraft()}
   drawGuidePreservingInput();
   const select=$('#excerpt-source');select.value=saved.id;select.onchange();select.closest('details').open=true;
   $('#excerpt-end').value=Math.min(10000,Array.from(saved.text).length);
   toast('원문을 보관했습니다. 분석할 구간과 질문을 확인하세요.');
  }catch(e){toast(e.message)}finally{button.disabled=false}
 };
 if(!r)return;
 turnHistory(s);
 const checks=[
  ['사용자·목적',r.draft.need],['동작',r.draft.flow],['완료 기준',r.draft.expected],
  ['범위',r.draft.scope],['예외',r.draft.exceptionDetail],
  ['권한',r.draft.responsibility],['상태',r.draft.states],['검수 예시',r.bdd.length],['품질 측정',r.nfr?.length],
  ['복구·재시도',/복구|재시도|롤백/.test(JSON.stringify(r.draft))],['변경 영향',r.relations?.length],['근거',r.evidence.length]
 ];
 const el=document.createElement('details');el.className='guide-detail-group';
 const refresh=()=>{
  const level=guideLevel();
  el.innerHTML='<summary>'+level+' 검토 항목</summary><p class="help">표시는 입력 여부 기준입니다. 해당하는 항목만 확인하세요.</p>'+
   checks.slice(0,({ROW:3,MIDIUN:5,HARD:9,VERYHARD:12})[level]).map(([label,value])=>'<p>'+(value?'✓ ':'○ ')+label+'</p>').join('')+
   (r.nfr||[]).map(x=>'<p>'+esc([x.what,x.who,x.when,x.where,x.target,x.verify].map(y=>y||'미정').join(' · '))+'</p>').join('');
 };
 $('#guide-level').addEventListener('change',refresh);refresh();$('.guide-draft-body').append(el);
}

function projectRoles(p){
 const panel=document.createElement('details');
 panel.innerHTML='<summary>프로젝트 접근 권한</summary><div class="section formstack"><label><span><input type="checkbox" id="restrict" '+(p.roles?'checked':'')+'> 팀원별로 권한 지정</span></label><p class="help">끄면 모든 팀원이 편집할 수 있습니다. 읽기는 문서 다운로드를 포함합니다. 관리자는 항상 접근 가능합니다.</p>'+
 users.filter(u=>u.role!=='admin').map(u=>select(u.name+' · '+u.username,'role-'+u.username,['접근 불가','읽기','편집'],({edit:'편집',view:'읽기'})[p.roles?.[u.username]]||'접근 불가')).join('')+'</div>';
 $('#project-error').before(panel);
 const refresh=()=>panel.querySelectorAll('select').forEach(x=>x.disabled=!$('#restrict').checked);
 $('#restrict').onchange=refresh;refresh();
}
function readRoles(){
 if(!$('#restrict')?.checked)return null;
 return Object.fromEntries([...document.querySelectorAll('[name^="role-"]')].map(x=>[x.name.slice(5),({'접근 불가':'none','읽기':'view','편집':'edit'})[x.value]]));
}
const originalSettings=settings;
settings=async function(){
 const epoch=guideEpoch;
 await originalSettings();
 if(epoch!==guideEpoch||me.role!=='admin')return;
 const section=document.createElement('section');section.className='section panel formstack';
 $('#content').append(section);
 async function refresh(body){
  try{
   const result=await api('/backups',body?'POST':'GET',body);
   if(result.copy){section.querySelector('[role=status]').textContent='복구 검증 완료 · 원본을 유지하고 별도 폴더에 복원했습니다. '+result.copy;return}
   section.innerHTML='<h2>작업실 백업과 복구</h2><p>매일 첫 요건 저장 시 전체 백업을 만듭니다. 계정 설정·비공개 대화·자료·버전·임시 입력이 포함됩니다. AI 인증 정보는 제외합니다.</p><p class="help">'+esc(result.folder)+'</p><button id="create-backup">지금 백업</button>'+
     (result.files.length?select('복원할 백업','snapshot',result.files,result.files[0])+'<button id="restore-copy">별도 폴더에 복원하고 검사</button>':'')+
     '<p role="status">'+(result.error?'자동 백업 오류가 있습니다.':body?'새 백업을 저장했습니다.':'')+'</p>';
   $('#create-backup').onclick=()=>refresh({});
   if($('#restore-copy'))$('#restore-copy').onclick=()=>refresh({restore:$('[name=snapshot]').value});
  }catch(e){section.textContent=e.message}
 }
 await refresh();
};
function showTrace(item,form){
 if(!item.id)return;
 const links=Object.values(item.guideLinks||{});
 const panel=document.createElement('details');
 panel.innerHTML='<summary>근거와 검수 이력 · v'+item.version+'</summary><div class="section formstack">'+
  links.map(l=>'<strong>'+esc(l.id)+' · 응답 '+l.turn+' · '+esc(l.level)+' · 반영 v'+l.version+'</strong>'+
    l.citations.map(c=>'<blockquote>'+esc(c.name)+' · '+esc(c.sourceId)+' · '+(c.start+1)+'–'+c.end+'<p>'+esc(c.quote)+'</p></blockquote>').join('')).join('')+
  '<p class="preserve-text">'+esc(item.source||'직접 작성')+'</p>'+
  (item.decisions||[]).map(d=>'<p>'+esc([d.id,d.question,d.answer||d.status,d.evidence].filter(Boolean).join(' → '))+'</p>').join('')+
  (item.scenarios||[]).map(x=>'<p>'+esc([x.decision||'독립 예시',x.id,x.then,x.test,x.evidence].filter(Boolean).join(' → '))+'</p>').join('')+
  '<p>전체 검수 · '+esc(item.verification?.status||'미실시')+' '+esc(item.verification?.evidence)+'</p></div>';
 $('#ws-ready',form).before(panel);
}
showHistory=async function(id){
 try{
  const versions=await api('/requirements/'+id+'/history'),latest=versions[0],dialog=$('#history');
  dialog.innerHTML='<div class="dialog-head row spread"><h2>변경 이력</h2><button id="history-close">닫기</button></div><div class="dialog-body"></div>';
  $('#history-close').onclick=()=>dialog.close();
  for(const row of versions){
   const entry=document.createElement('section');entry.className='section history-entry';
   const fields=Object.keys({...row,...latest}).filter(k=>!['updatedAt','updatedBy','version','signoff','guideLinks','batchChange'].includes(k)&&JSON.stringify(row[k])!==JSON.stringify(latest[k]));
   const names={...guideLabels,changeReason:'변경 사유',changeImpact:'변경 영향',changeApprover:'승인자',retest:'재검수 필요',decisions:'질문과 결정',scenarios:'검수 예시',verification:'검수 결과',status:'상태',projectSnapshot:'공통 기준',relations:'연결',dataUses:'데이터',interfaces:'연동',source:'출처',nfr:'품질 기준'};
   entry.innerHTML='<strong>v'+row.version+' · '+esc(row.title)+' · '+esc(row.status)+'</strong><p>'+esc([row.updatedAt,row.updatedBy,row.changeReason,row.changeImpact].filter(Boolean).join(' · '))+'</p><a href="/api/requirements/'+id+'/export/'+row.version+'">문서 내려받기</a>';
   if(row!==latest){
    entry.innerHTML+='<details><summary>현재 버전과 차이 '+fields.length+'개</summary>'+fields.map(k=>'<h3>'+esc(names[k]||k)+'</h3><pre class="preserve-text">'+esc(JSON.stringify(row[k],null,2))+'\n→ '+esc(JSON.stringify(latest[k],null,2))+'</pre>').join('')+'</details>';
    if(me.role==='admin'&&row.schemaVersion===2){
     const button=document.createElement('button');button.textContent='v'+row.version+' 내용으로 복원 검토';
     button.onclick=async()=>{
      if(!confirm('현재 폼 대신 이 버전을 검토할까요? 저장하면 새 검토 버전이 생기고 기존 버전은 유지됩니다.'))return;
      dialog.close();
      const restored={...row,version:latest.version,everSigned:latest.everSigned,signoff:null,status:'검토',verification:{status:'미실시'},
       scenarios:row.scenarios.map(x=>({...x,test:x.test==='보류'?'보류':'미실시',actual:'',tester:'',testedAt:'',evidence:''})),restoreVersion:row.version};
      baseEdit(restored);monitorEditor();dirty=true;
      const reason=$('[name=changeReason]');if(reason){reason.value='v'+row.version+' 내용 복원';reason.closest('details').open=true}
      toast('복원할 내용을 확인한 뒤 저장하세요. 검수는 다시 진행합니다.');
     };
     entry.append(button);
    }
   }
   if(row.batchChange)entry.append(batchHistory(row.batchChange));
   $('.dialog-body',dialog).append(entry);
  }
  dialog.showModal();
 }catch(e){toast(e.message)}
};
function turnHistory(s){
 if(!s?.turns?.length)return;
 const panel=document.createElement('details');panel.className='guide-detail-group';
 panel.innerHTML='<summary>답변별 문맥과 인용 · '+s.turns.length+'건</summary>'+
 s.turns.map(t=>'<details><summary>응답 '+t.version+' · '+esc(t.level)+' · '+esc(t.model||t.provider)+'</summary><p>'+
 esc(t.report.mode==='full'?'전체 전달':'선택 '+t.report.selectedChunks+'개 · 제외 '+t.report.omittedChunks+'개')+'</p><small>'+
 esc([...(t.relatedSessions||[]),...t.sourceIds].join(' · '))+'</small>'+
 t.citations.map(c=>'<blockquote>'+esc(c.name)+' · '+(c.start+1)+'–'+c.end+'<p>'+esc(c.quote)+'</p></blockquote>').join('')+
 '<pre class="preserve-text">'+esc(JSON.stringify(t.report.references,null,2))+'</pre></details>').join('');
 $('.guide-draft-body').append(panel);
}

let sessionRequest=0;
async function openSession(id){
 const epoch=guideEpoch,request=++sessionRequest;
 try{
  const selected=await api(guidePath()+'sessions/'+id);
  if(epoch===guideEpoch&&request===sessionRequest){guideSession=selected;drawGuide()}
 }catch(e){if(epoch===guideEpoch)toast(e.message)}
}
