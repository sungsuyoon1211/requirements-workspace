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
    panel.innerHTML='<summary><span class="pill">'+(g.restores?'복원 '+(g.restoreIds||g.items).length+'건 · 연관 수정 '+(g.adjustedIds||[]).length+'건':'일괄 수정')+'</span> <strong>'+esc(g.reason)+'</strong> · 요건 '+g.items.length+'건<p>'+esc(g.id)+' · '+esc(g.by)+' · '+esc(new Date(g.at).toLocaleString())+'</p><small>'+esc(g.items.map(i=>i.title).join(' · '))+'</small></summary>'+
     '<div class="group-body formstack"><p>'+esc(g.proposal)+'</p>'+
     (admin?'<p class="help">선택한 요건에서 이 묶음이 바꾼 필드만 변경 전 내용으로 되돌립니다. 다른 필드는 유지하며 새 검토 버전으로 저장합니다. 이후 같은 항목을 수정했다면 개별 이력을 확인하세요.</p><div class="row"><button data-all>전체 선택</button><button data-clear>선택 해제</button></div>':'')+'</div>';
    list.append(panel);
    const body=$('.group-body',panel);
    for(const i of g.items){
     const row=document.createElement('section');row.className='change-option';
     row.innerHTML='<div class="row spread"><label class="row">'+(admin?'<input type="checkbox" value="'+i.id+'" '+(i.blocked?'disabled':'')+'>':'')+'<strong>'+esc(i.title)+(g.adjustedIds?.includes(i.id)?' · 연관 수정':'')+'</strong> · v'+i.before+' → v'+i.after+'</label><button data-history>개별 이력</button></div>'+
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
    restore.insertAdjacentHTML('beforebegin','<small>분석 시 복원안과 요건 요약을 연결된 AI에 보내며 사용량이 발생할 수 있습니다. 최종 승인 전에는 저장하지 않습니다.</small>');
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
  const clashes=data.suggestions.filter(s=>s.conflict==='충돌');
  const warnings=[...data.conflicts.map(c=>names.get(c.source)+' ↔ '+names.get(c.peer)+' · '+c.reason),
   ...clashes.map(s=>names.get(s.source)+' → '+names.get(s.peer)+' · '+s.impact),
   ...Object.entries(data.blocked).map(([id,v])=>names.get(id)+' · '+v)];
  const incomplete=data.failed||data.rejected||data.total>data.aiCount;
  status.innerHTML='<strong>후속 변경·신규 '+Object.keys(data.later).length+'건 · 충돌 검토 '+warnings.length+'건</strong>'+
   warnings.map(w=>'<p role="alert">'+esc(w)+'</p>').join('')+
   (incomplete?'<p role="alert">AI 분석이 불완전합니다. 충돌 여부를 직접 검토하세요.</p>':!warnings.length?'<p>분석 범위에서 충돌이 발견되지 않았습니다.</p>':'')+
   '<p class="help">빨간 테두리는 충돌 검토가 필요한 관계입니다. 후속 변경 자체는 충돌을 의미하지 않습니다.</p>';
  if(Object.keys(data.later).length){
   status.insertAdjacentHTML('beforeend','<details><summary>후속 변경 요건 보기</summary>'+data.rows.filter(r=>r.id in data.later).map(r=>'<p>'+esc(r.title)+' · '+(data.later[r.id]?'v'+data.later[r.id]:'신규 또는 같은 시각 등록')+' → v'+r.version+'</p>').join('')+'</details>');
  }
  previewResult($('[data-graph]',dialog),data);
  panel.innerHTML='<h3>복원 내용 확인</h3>'+chosen.map(i=>'<article class="change-option"><strong>'+esc(i.currentTitle)+' · v'+i.current+' → v'+(i.current+1)+'</strong>'+i.fields.map(f=>'<span>'+esc(fieldLabel(f.path))+'</span><div class="before-after"><div>현재<pre>'+esc(f.current)+'</pre></div><div>복원 후<pre>'+esc(f.before||'미기재')+'</pre></div></div>').join('')+'</article>').join('')+
   '<h3>함께 수정할 연관 요건</h3><p>선택한 수정만 복원과 함께 새 검토 버전으로 저장합니다. 변경 후 문구를 직접 다듬을 수 있습니다.</p>';
  if(data.suggestions.length>data.choices.length)panel.insertAdjacentHTML('beforeend','<p role="alert">위치가 불명확하거나 후속 수정 보호가 필요한 제안 등 '+(data.suggestions.length-data.choices.length)+'건은 개별 검토하세요.</p>');
  if(!data.choices.length)panel.insertAdjacentHTML('beforeend','<p>일괄 수정 가능한 제안이 없습니다.</p>');
  const controls=data.choices.map((c,index)=>{
   const s=data.suggestions.find(x=>x.peer===c.id&&x.field===c.path[0]);
   const row=document.createElement('article');row.className='change-option';
   row.innerHTML='<label class="row"><input type="checkbox"><strong>'+esc(names.get(c.id))+' · '+esc(fieldLabel(c.path))+' · '+esc(s.conflict)+' / '+esc(c.risk)+'</strong></label>'+
    '<p>'+esc(c.impact)+'</p><div class="before-after"><div>현재<pre>'+esc(c.before)+'</pre></div><label>변경 후<textarea rows="3"></textarea></label></div><small>재검수 · '+esc(c.check)+'</small>';
   const input=$('textarea',row);input.value=c.after;panel.append(row);
   return {row,index,input,id:c.id,check:$('input',row)};
  });
  panel.insertAdjacentHTML('beforeend','<label class="row"><input type="checkbox" data-ack>충돌 경고와 미선택 항목을 검토했습니다.</label><button class="primary" data-commit></button><p role="alert" data-error></p>');
  const commit=$('[data-commit]',panel),ack=$('[data-ack]',panel),error=$('[data-error]',panel);
  const selected=()=>controls.filter(x=>x.check.checked);
  function refresh(e){
   if(e&&e.target!==ack)ack.checked=false;
   for(const c of controls)c.row.classList.toggle('chosen',c.check.checked);
   commit.textContent='복원 '+chosen.length+'건 · 연관 요건 수정 '+new Set(selected().map(x=>x.id)).size+'건 승인';
   commit.disabled=!ack.checked;
  }
  panel.oninput=refresh;refresh();
  commit.onclick=async()=>{
   if(!ack.checked)return;
   const edits=selected().map(x=>({index:x.index,after:x.input.value}));
   const titles=[...new Set(selected().map(x=>names.get(x.id)))];
   if(!confirm('복원 · '+chosen.map(i=>i.currentTitle).join(', ')+'\n연관 수정 · '+(titles.join(', ')||'없음')+'\n선택한 내용을 함께 저장할까요? 승인본은 유지되며 재검수가 필요합니다.'))return;
   dialog.oncancel=e=>e.preventDefault();
   const buttons=[...dialog.querySelectorAll('input,button,textarea,select')];buttons.forEach(x=>x.disabled=true);
   let saved;
   try{saved=await api(base+'/restore','POST',{versions,reason,token:data.token,edits})}
   catch(e){dialog.oncancel=null;buttons.forEach(x=>x.disabled=false);error.textContent=e.message;return}
   dialog.close();focusedBatch=saved.id;
   try{await load();toast(commit.textContent+' 완료'+(saved.backupWarning?' · 자동 백업 실패':''))}
   catch{toast('저장 완료 · 목록을 새로고침하세요.')}
  };
 }catch(e){status.textContent=e.message}
}

