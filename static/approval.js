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
 return details;
}
