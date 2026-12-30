'use strict';
function fieldLabel(path){
 return (impactNames[path[0]]||path[0])+(path.length>1?' · '+(path[1]+1)+'행 · '+path[2]:'');
}
function approvalPanel(dialog,result,data,pid){
 const panel=document.createElement('section');
 panel.className='batch-panel formstack';result.append(panel);
 if(!data.approvalToken){panel.textContent='수정 승인과 일괄 반영은 관리자가 할 수 있습니다.';return}
 const rows=new Map(data.rows.map(r=>[r.id,r]));
 panel.innerHTML='<h3>수정 전후 검토 및 승인</h3><p>선택한 항목만 새 작업 버전에 반영됩니다. 변경된 요건은 검토 상태로 전환되며 기존 승인본과 검수 이력은 유지됩니다. 변경안과 승인 사유가 프로젝트 이력에 남습니다.</p>';
 const options=[];
 function add(change,index){
  const row=rows.get(change.id),card=document.createElement('article');
  card.className='change-option';
  card.innerHTML='<label class="row"><input type="checkbox"><strong>'+esc(row.title)+' · v'+row.version+' → v'+(row.version+1)+'</strong></label>'+
   (index<0?'<label>변경 대상 필드<select>'+Object.keys(data.original).map(k=>'<option value="'+esc(k)+'">'+esc(fieldLabel([k]))+'</option>').join('')+'</select></label>':
    '<p>'+esc(fieldLabel(change.path))+' · '+esc(change.impact)+'</p>')+
   '<div class="before-after"><div>변경 전<pre></pre></div><label>변경 후 · 수정 가능<textarea rows="4"></textarea></label></div>';
  const input=$('textarea',card),tick=$('input',card),pick=$('select',card),old=$('pre',card);
  if(pick){
   pick.value='expected';
   pick.onchange=()=>{old.textContent=data.original[pick.value]||'미기재';tick.checked=false;refresh()};
   old.textContent=data.original[pick.value]||'미기재';
  }else old.textContent=change.before;
  input.value=change.after;
  options.push({id:change.id,card,index,input,tick,pick});
  panel.append(card);
 }
 if(Object.keys(data.original).length){
  panel.insertAdjacentHTML('beforeend','<h4>중심 요건 · 선택 사항</h4><p>선택한 필드의 전체 내용을 입력한 변경안으로 교체합니다. 유지할 기존 문구가 있으면 변경 후 내용에 포함하세요.</p>');
  add({id:data.id,after:$('textarea',dialog).value},-1);
 }
 panel.insertAdjacentHTML('beforeend','<h4>연관 요건 · AI 수정 제안 '+data.choices.length+'개</h4>');
 data.choices.forEach(add);
 const skipped=data.suggestions.length-data.choices.length;
 if(skipped)panel.insertAdjacentHTML('beforeend','<p role="alert">원문 위치가 불명확하거나 직접 편집이 필요한 제안 '+skipped+'개는 반영 대상에서 제외했습니다. 위 그래프에서 확인하세요.</p>');
 if(!options.length)return;
 panel.insertAdjacentHTML('beforeend','<label>변경 사유<input data-reason placeholder="예시 · 고객 운영팀의 환불 정책 변경 승인"></label><button class="primary" type="button" data-approve></button><p role="alert" data-error></p>');
 const approve=$('[data-approve]',panel),reason=$('[data-reason]',panel),error=$('[data-error]',panel);
 const chosen=()=>options.filter(o=>o.tick.checked);
 function refresh(){
  const entries=chosen();
  for(const o of options)o.card.classList.toggle('chosen',o.tick.checked);
  approve.textContent=new Set(entries.map(o=>o.id)).size+'개 요건 · '+entries.length+'개 항목 승인 및 반영';
  approve.disabled=!entries.length||!reason.value.trim();
 }
 panel.oninput=refresh;panel.onchange=refresh;refresh();
 approve.onclick=async()=>{
  const entries=chosen(),ids=[...new Set(entries.map(o=>o.id))];
  const selected=entries.map(o=>({index:o.index,after:o.input.value.trim(),field:o.pick?.value}));
  if(!confirm(ids.map(id=>rows.get(id).title).join('\n')+'\n\n선택한 '+ids.length+'개 요건의 수정 내용을 승인하고 새 검토 버전으로 저장할까요?'))return;
  const controls=[...dialog.querySelectorAll('input,button,textarea,select')];
  controls.forEach(x=>x.disabled=true);dialog.oncancel=e=>e.preventDefault();
  error.textContent='승인 내용을 저장하고 있습니다…';
  let saved;
  try{
   saved=await api(impactUrl(pid)+'/'+data.id+'/approve','POST',{token:data.approvalToken,selected,reason:reason.value.trim()});
  }catch(e){
   controls.forEach(x=>x.disabled=false);dialog.oncancel=null;refresh();error.textContent=e.message;return;
  }
  dialog.oncancel=null;
  dialog.innerHTML='<h2>변경 승인 완료</h2><p>'+esc(saved.id)+' · '+esc(saved.by)+' · '+esc(new Date(saved.at).toLocaleString())+'</p><p>수정된 요건의 확인과 재검수가 필요합니다. 기존 고객 승인본은 유지됩니다.</p>'+
   ids.map(id=>'<p>'+esc(rows.get(id).title)+' · v'+saved.versions[id].join(' → v')+' <button data-log="'+id+'">변경 이력</button></p>').join('')+
   '<p role="alert"></p><button data-done>닫기</button>';
  for(const b of dialog.querySelectorAll('[data-log]'))b.onclick=()=>showHistory(b.dataset.log);
  $('[data-done]',dialog).onclick=()=>dialog.close();
  if(saved.backupWarning)$('[role=alert]',dialog).textContent='저장은 완료됐지만 자동 백업에 실패했습니다.';
  try{await load()}catch{$('[role=alert]',dialog).textContent='저장은 완료됐습니다. 목록을 새로고침하세요.'}
 };
}
function batchHistory(change){
 const details=document.createElement('details');details.open=true;
 details.innerHTML='<summary>일괄 변경 · '+esc(change.id)+'</summary><p>'+esc(change.by)+' 승인 · '+esc(change.at)+'</p>'+
 '<p>변경 사유 · '+esc(change.reason)+'</p><p>변경안 · '+esc(change.proposal)+'</p><p>함께 변경된 요건 · '+esc(Object.entries(change.versions).map(([id,v])=>id+' v'+v.join(' → v')).join(', '))+'</p>'+
 '<p>상태 · '+esc(change.previousStatus)+' → 검토</p>'+
 change.fields.map(x=>'<h4>'+esc(fieldLabel(x.path))+'</h4><div class="before-after"><div>변경 전<pre>'+esc(x.before)+'</pre></div><div>변경 후<pre>'+esc(x.after)+'</pre></div></div>'+
 (x.suggested&&x.suggested!==x.after?'<p>AI 원안 · '+esc(x.suggested)+'</p>':'')+'<p>재검수 · '+esc(x.check)+'</p>').join('');
 const button=document.createElement('button');button.textContent='일괄 변경 이력에서 보기';
 button.onclick=()=>{
  const editor=$('#editor');
  if(editor.open&&dirty&&!confirm('작성 중인 입력을 닫고 변경 이력으로 이동할까요?'))return;
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  openBatchHistory(change.id);
 };
 details.append(button);
 return details;
}

const beforeHistoryShell=shell;
let focusedBatch='';
function openBatchHistory(id=''){
 focusedBatch=id;workspaceView='batches';shell();
}
shell=function(){
 beforeHistoryShell();
 if(!projectNow())return;
 const b=document.createElement('button');
 b.textContent='일괄 변경 이력';b.onclick=()=>openBatchHistory();
 $('.nav').append(b);
 if(workspaceView==='batches'){b.className='active';renderBatchHistory()}
};
async function renderBatchHistory(){
 const box=$('#content'),url='/projects/'+selectedProject+'/batches',admin=me.role==='admin';
 box.innerHTML='<div class="hero"><div><div class="eyebrow">CHANGE HISTORY</div><h1>일괄 변경 이력</h1><p>변경 번호별로 승인된 내용과 복원 기록을 확인하세요.</p></div><button data-reload>새로고침</button></div>'+
 '<div class="batch-list formstack"><input type="search" placeholder="요건명, ID, 변경 번호, 사유, 승인자 검색" aria-label="변경 이력 검색"><p role="status">이력을 불러오고 있습니다…</p><div class="groups"></div></div>';
 const search=$('input',box),list=$('.groups',box),msg=$('[role=status]',box);
 $('[data-reload]',box).onclick=()=>openBatchHistory();
 try{
  const groups=await api(url);
  if(!list.isConnected)return;
  const show=focusedBatch;focusedBatch='';
  function render(){
   const q=search.value.trim().toLowerCase();
   const visible=groups.filter(g=>[g.id,g.by,g.reason,g.proposal,...g.items.flatMap(i=>[i.id,i.title,i.currentTitle])].join(' ').toLowerCase().includes(q));
   msg.textContent=groups.length?'변경 묶음 '+visible.length+'건 · '+visible.reduce((s,g)=>s+g.items.length,0)+'건의 요건 변경':'아직 일괄 승인된 변경이 없습니다.';
   list.replaceChildren();
   for(const g of visible){
    const panel=document.createElement('details');panel.className='panel change-group';panel.open=show&&!q?show===g.id:!list.childElementCount;
    panel.innerHTML='<summary><span class="pill">'+(g.restores?'복원 '+(g.restoreIds||g.items).length+'건 · 연관 수정 '+(g.adjustedIds||[]).length+'건'+(g.mergeIds?.length?' · AI 병합 '+g.mergeIds.length+'건':'')+(g.keptIds?.length?' · 유지 '+g.keptIds.length+'건':''):'일괄 수정')+'</span> <strong>'+esc(g.reason)+'</strong> · 요건 '+g.items.length+'건<p>'+esc(g.id)+' · '+esc(g.by)+' · '+esc(new Date(g.at).toLocaleString())+'</p><small>'+esc(g.items.map(i=>i.title).join(' · '))+'</small></summary>'+
     '<div class="group-body formstack"><p>'+esc(g.proposal)+'</p>'+(g.keptTitles?.length?'<p>현재 유지 · '+esc(g.keptTitles.join(' / '))+'</p>':'')+
     (admin?'<p class="help">선택한 요건에서 이 묶음이 바꾼 필드만 변경 전 내용으로 되돌립니다. 다른 필드는 유지하며 새 검토 버전으로 저장합니다. 같은 항목이 이후 수정됐다면 분석 화면에서 유지·복원·AI 병합을 선택하세요.</p><div class="row"><button data-all>전체 선택</button><button data-clear>선택 해제</button></div>':'')+'</div>';
    if(g.selectionReview?.total){
     const review=g.selectionReview;
     $('.group-body',panel).insertAdjacentHTML('afterbegin','<p>승인 당시 AI 분석 '+review.aiCount+' / '+review.total+'건 · AI 충돌 '+review.clashes+'건 · 등록된 충돌 관계 '+review.recorded+'건'+(review.rejected||review.aiCount<review.total?' · 일부 미분석':'')+'</p>');
    }
    list.append(panel);
    const body=$('.group-body',panel);
    for(const i of g.items){
     const row=document.createElement('section');row.className='change-option';
     row.innerHTML='<div class="row spread"><label class="row">'+(admin?'<input type="checkbox" value="'+i.id+'" '+(i.blocked&&!i.resolvable?'disabled':'')+'>':'')+'<strong>'+esc(i.title)+(g.mergeIds?.includes(i.id)?' · AI 병합':g.adjustedIds?.includes(i.id)?' · 연관 수정':'')+'</strong> · v'+i.before+' → v'+i.after+'</label><button data-history>개별 이력</button></div>'+
      '<small>'+esc(i.id)+' · 현재 v'+i.current+' · '+esc(i.blocked||(i.current===i.after?'복원 가능':'다른 항목의 후속 수정 유지'))+'</small>'+
      i.fields.map(f=>'<strong>'+esc(fieldLabel(f.path))+'</strong><div class="before-after"><div>변경 전 · 복원할 내용<pre>'+esc(f.before||'미기재')+'</pre></div><div>변경 후<pre>'+esc(f.after)+'</pre></div></div>'+
       (f.current!==f.after?'<div>현재 내용<pre class="preserve-text">'+esc(f.current??'항목 없음')+'</pre></div>':'')).join('');
     $('[data-history]',row).onclick=()=>showHistory(i.id);body.append(row);
    }
    if(!admin)continue;
    const checks=[...body.querySelectorAll('input[type=checkbox]:not(:disabled)')];
    const all=$('[data-all]',body),clear=$('[data-clear]',body);
    if(!checks.length){all.parentElement.remove();continue}
    all.textContent=checks.length===g.items.length?'전체 선택':'복원 가능 항목 전체 선택 ('+checks.length+'건)';
    body.insertAdjacentHTML('beforeend','<label>복원 사유<input data-why placeholder="예시 · 고객 요청으로 기존 환불 기준 유지"></label><button class="primary" data-restore>선택 복원</button><p role="alert"></p>');
    const reason=$('[data-why]',body),restore=$('[data-restore]',body),error=$('[role=alert]',body);
    restore.insertAdjacentHTML('beforebegin','<small>최초 분석과 선택 변경 시 복원안과 요건 요약을 연결된 AI에 보내며 사용량이 발생할 수 있습니다. 최종 승인 전에는 저장하지 않습니다.</small>');
    function update(){
     const n=checks.filter(c=>c.checked).length;
     for(const c of checks)c.closest('section').classList.toggle('chosen',c.checked);
     restore.disabled=!n||!reason.value.trim();
     restore.textContent=(n===g.items.length?'전체':'선택')+' '+n+'건 복원 전 분석';
    }
    all.onclick=()=>{checks.forEach(c=>c.checked=true);update()};
    clear.onclick=()=>{checks.forEach(c=>c.checked=false);update()};
    body.oninput=update;body.onchange=update;update();
    restore.onclick=()=>{
     const chosen=g.items.filter(i=>checks.some(c=>c.checked&&c.value===i.id));
     if(!chosen.length||!reason.value.trim())return;
     reviewRestore(g,chosen,reason.value.trim(),url);
    };
   }
  }
  search.oninput=render;render();
  if(show)list.querySelector('details[open]')?.scrollIntoView({block:'nearest'});
 }catch(e){msg.textContent=e.message}
}


async function reviewRestore(g,chosen,reason,url){
 const dialog=document.createElement('dialog'),base=url+'/'+g.id;
 const versions=Object.fromEntries(chosen.map(i=>[i.id,i.current]));
 dialog.id='change-preview';
 dialog.innerHTML='<div class="row spread"><h2>복원 전 영향 분석</h2><button data-close>닫기</button></div>'+
  '<p>'+esc(g.id)+' · '+esc(reason)+'</p><p>복원 대상 · '+esc(chosen.map(i=>i.currentTitle).join(' / '))+'</p>'+
  '<div role="status">복원안과 이후 변경된 요건을 비교하고 있습니다…</div><div data-graph></div><section class="batch-panel formstack"></section>';
 document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
 $('[data-close]',dialog).onclick=()=>dialog.close();
 const status=$('[role=status]',dialog),panel=$('.batch-panel',dialog);
 try{
  const data=await api(base+'/preview','POST',{versions});
  if(!dialog.open)return;
  const names=new Map(data.rows.map(r=>[r.id,r.title]));
  const graph=$('[data-graph]',dialog);
  panel.innerHTML='<h3>요건별 해결 방법</h3><p>충돌 시 현재 유지가 기본입니다. 아래 병합안은 최초 분석에서 제안된 내용입니다. 선택을 바꾸면 최종 문구로 관계도와 충돌을 다시 분석합니다.</p>';
  const modes={keep:'현재 내용 유지',restore:'이전 내용 복원',merge:'AI 제안 내용으로 병합'};
  const selectors=Object.entries(data.cards).map(([id,card])=>{
   const row=document.createElement('article');row.className='change-option';
   const changes=new Map([...card.restore,...card.merge].map(x=>[JSON.stringify(x.path),x]));
   const compare=(list,path,original)=>list.find(x=>JSON.stringify(x.path)===path)?.after??original;
   row.innerHTML='<strong>'+esc(names.get(id))+' · '+esc(id)+(card.conflict?' · 최초 충돌 검토':'')+'</strong>'+
    [...changes].map(([path,f])=>'<span>'+esc(fieldLabel(f.path))+'</span><div class="before-after resolution">'+
     '<div>현재<pre>'+esc(f.before||'미기재')+'</pre></div>'+
     (card.restore.length?'<div>이전'+(card.prior?' v'+card.prior:'')+'<pre>'+esc(compare(card.restore,path,f.before)||'미기재')+'</pre></div>':'')+
     (card.merge.length?'<div>AI 병합안<pre>'+esc(compare(card.merge,path,f.before))+'</pre></div>':'')+'</div>').join('')+
    (card.merge.length?card.merge.map(x=>'<p>'+esc(x.impact)+'</p><small>재검수 · '+esc(x.check)+'</small>').join(''):
     card.conflict?'<p>'+esc(card.notes.join(' ')||'AI 병합안이 없거나 검증할 수 없습니다. 현재 내용과 복원안을 직접 비교하세요.')+'</p>':'')+
    (!card.restore.length?'<small>변경 당시와 다른 이전 값 또는 안전하게 복원할 위치를 확인할 수 없습니다.</small>':'')+
    '<div class="row" role="radiogroup" aria-label="'+esc(names.get(id))+' 해결 방법">'+Object.entries(modes).map(([value,label])=>
     '<label class="row"><input type="radio" name="choice-'+id+'" value="'+value+'" '+(value===(card.conflict?'keep':'restore')?'checked ':'')+
     (value!=='keep'&&!card[value].length?'disabled':'')+'>'+label+'</label>').join('')+'</div>';
   panel.append(row);return {id,row};
  });
  const decisions=()=>Object.fromEntries(selectors.map(({id,row})=>[id,$('input:checked',row).value]));
  if(data.choices.some(c=>!data.cards[c.id]))panel.insertAdjacentHTML('beforeend','<h3>함께 수정할 연관 요건</h3><p>선택한 수정만 저장합니다. 변경 후 문구를 직접 다듬을 수 있습니다.</p>');
  if(data.suggestions.length>data.choices.length)panel.insertAdjacentHTML('beforeend','<small>위치가 불분명하거나 후속 수정 보호가 필요한 제안은 그래프에서 개별 확인하세요.</small>');
  const controls=data.choices.map((c,index)=>{
   if(data.cards[c.id])return null;
   const s=data.suggestions.find(x=>x.peer===c.id&&x.field===c.path[0]);
   const row=document.createElement('article');row.className='change-option';
   row.innerHTML='<label class="row"><input type="checkbox"><strong>'+esc(names.get(c.id))+' · '+esc(fieldLabel(c.path))+' · '+esc(s.conflict)+' / '+esc(c.risk)+'</strong></label>'+
    '<p>'+esc(c.impact)+'</p><div class="before-after"><div>현재<pre>'+esc(c.before)+'</pre></div><label>변경 후<textarea rows="3"></textarea></label></div><small>재검수 · '+esc(c.check)+'</small>';
   const input=$('textarea',row);input.value=c.after;panel.append(row);
   return {row,index,input,id:c.id,check:$('input',row)};
  }).filter(Boolean);
  panel.insertAdjacentHTML('beforeend','<label class="row"><input type="checkbox" data-ack>충돌 경고와 미선택 항목을 검토했습니다.</label><button class="primary" data-commit></button><p role="alert" data-error></p>');
  const commit=$('[data-commit]',panel),ack=$('[data-ack]',panel),error=$('[data-error]',panel);
  const selected=()=>controls.filter(x=>x.check.checked);
  panel.insertBefore(document.createElement('div'),ack.closest('label')).innerHTML='<p data-live aria-live="polite"></p><button type="button" data-view-result>관계도 확인</button> <button type="button" data-retry>다시 분석</button>';
  const live=$('[data-live]',panel),retry=$('[data-retry]',panel);
  $('[data-view-result]',panel).onclick=()=>status.scrollIntoView({block:'start'});
  const selection=()=>({versions,token:data.token,decisions:decisions(),edits:selected().map(x=>({index:x.index,after:x.input.value}))});
  let timer,sequence=0,receipt=null;
  dialog.onclose=()=>{clearTimeout(timer);sequence++;dialog.remove()};
  function refresh(){
   for(const c of controls)c.row.classList.toggle('chosen',c.check.checked);
   const picks=decisions(),values=Object.values(picks);
   for(const {id,row} of selectors)row.classList.toggle('chosen',picks[id]!=='keep');
   commit.textContent=Object.keys(modes).map((v,i)=>['유지','복원','AI 병합'][i]+' '+values.filter(x=>x===v).length+'건').join(' · ')+
    ' · 연관 수정 '+new Set(selected().map(x=>x.id)).size+'건 승인';
   ack.disabled=!receipt;commit.disabled=!receipt||!ack.checked||(!selected().length&&values.every(x=>x==='keep'));
  }
  function queue(){
   const seq=++sequence,body=selection();
   clearTimeout(timer);receipt=null;ack.checked=false;error.textContent='';refresh();
   const empty=!body.edits.length&&Object.values(body.decisions).every(x=>x==='keep');
   graph.replaceChildren();
   status.textContent=live.textContent=empty?'모두 현재 유지 중입니다. 적용할 변경이 없습니다.':'선택 조합의 영향과 충돌을 다시 분석하고 있습니다…';
   retry.disabled=true;
   if(empty)return;
   timer=setTimeout(async()=>{
    try{
     const result=await api(base+'/preview','POST',{...body,sequence:seq});
     if(seq!==sequence||!dialog.open)return;
     const rows=data.rows.map(r=>({...r,title:result.titles[r.id]??r.title}));
     const name=id=>result.titles[id]??names.get(id);
     const conflicts=result.suggestions.filter(s=>s.conflict==='충돌');
     const incomplete=result.failed||result.rejected||result.aiCount<result.total;
     const summary='선택 조합 · 변경 '+result.roots.length+'건 · AI 영향 '+new Set(result.suggestions.map(s=>s.peer)).size+'건 · AI 충돌 '+conflicts.length+'건 · 등록된 충돌 관계 '+result.recorded.length+'건';
     live.textContent=summary+(incomplete?' · AI 분석이 불완전합니다. 직접 검토하세요.':'');
     status.innerHTML='<strong>'+esc(live.textContent)+'</strong>'+
      conflicts.map(s=>'<p role="alert">'+esc(name(s.source)+' → '+name(s.peer)+' · '+s.impact)+'</p>').join('')+
      result.recorded.map(c=>'<p>'+esc('등록된 관계 · '+name(c.source)+' ↔ '+name(c.peer)+' · '+c.reason)+'</p>').join('')+
      '<p class="help">등록된 충돌 관계는 기존 기록입니다. 빨간색은 이번 조합에서 AI가 감지한 충돌입니다.</p>';
     if(Object.keys(data.later).length)status.insertAdjacentHTML('beforeend','<details><summary>후속 변경 요건 보기</summary>'+rows.filter(r=>r.id in data.later).map(r=>'<p>'+esc(r.title)+' · '+(data.later[r.id]?'v'+data.later[r.id]:'신규 또는 같은 시각 등록')+' → v'+r.version+'</p>').join('')+'</details>');
     previewResult(graph,{...result,rows,later:data.later});
     receipt=result.receipt;
    }catch(e){
     if(seq!==sequence||!dialog.open)return;
     status.textContent=live.textContent='재분석 실패 · '+e.message;
    }finally{
     if(seq===sequence){retry.disabled=false;refresh()}
    }
   },400);
  }
  retry.onclick=queue;
  panel.oninput=e=>{
   if(e.target===ack||controls.some(c=>c.input===e.target&&!c.check.checked))refresh();
   else queue();
  };
  queue();
  commit.onclick=async()=>{
   if(commit.disabled)return;

   const titles=[...new Set(selected().map(x=>names.get(x.id)))];
   const summary=Object.entries(decisions()).map(([id,v])=>modes[v]+' · '+names.get(id)).join('\n');
   if(!confirm(live.textContent+'\n'+summary+'\n연관 수정 · '+(titles.join(', ')||'없음')+'\n선택한 결과를 함께 저장할까요? 변경된 요건은 재검수가 필요합니다.'))return;
   dialog.oncancel=e=>e.preventDefault();
   const buttons=[...dialog.querySelectorAll('input:enabled,button:enabled,textarea:enabled,select:enabled')];buttons.forEach(x=>x.disabled=true);
   let saved;
   try{saved=await api(base+'/restore','POST',{...selection(),reason,receipt})}
   catch(e){dialog.oncancel=null;buttons.forEach(x=>x.disabled=false);receipt=null;ack.checked=false;refresh();error.textContent=e.message;return}
   dialog.close();focusedBatch=saved.id;
   try{await load();toast(commit.textContent+' 완료'+(saved.backupWarning?' · 자동 백업 실패':''))}
   catch{toast('저장 완료 · 목록을 새로고침하세요.')}
  };
 }catch(e){status.textContent=e.message}
}

