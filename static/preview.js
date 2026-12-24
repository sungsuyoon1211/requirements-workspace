'use strict';
function changeGraph(data){
 const confirmed=relationshipEdges(data.rows,[]),depth=impactDepth(data.id,confirmed);
 const changes=new Map(),rank=new Map(depth),lines=confirmed.filter(e=>e.directional&&depth.has(e.a)&&depth.has(e.b));
 for(const s of data.suggestions){
  if(!changes.has(s.peer))changes.set(s.peer,[]);
  changes.get(s.peer).push(s);
  if(!rank.has(s.peer)){
   rank.set(s.peer,1);
   lines.push({a:data.id,b:s.peer,kind:'ai',type:'예상 영향'});
  }
 }
 const rows=data.rows.filter(r=>rank.has(r.id));
 return {rows,lines,rank,changes,depth};
}
function previewResult(box,data){
 const {rows,lines,rank,changes,depth}=changeGraph(data);
 const byId=new Map(rows.map(r=>[r.id,r]));
 const direct=[...depth.values()].filter(n=>n===1).length;
 const note=!data.total?'비교할 다른 요건이 없습니다.':data.failed?'AI 분석 실패 '+data.failed+'건 · 미분석 대상은 별도 확인하세요.':!data.aiCount?'AI 미연결 · 저장된 의존 경로만 표시합니다.':!changes.size?'근거가 확인된 수정 제안이 없습니다. 실제 영향 여부를 검토하세요.':'';
 box.innerHTML='<div class="preview-summary"><strong>AI 수정 후보 '+changes.size+'건</strong><span>확정 경로 · 직접 '+direct+'건 / 간접 '+(depth.size-direct-1)+'건</span><span>AI 분석 '+data.aiCount+' / '+data.total+'건</span></div>'+
  (note?'<p role="alert">'+esc(note)+'</p>':'')+(data.rejected?'<p>근거 불일치 또는 중복 '+data.rejected+'건 제외</p>':'')+
  '<p class="help">청록 실선은 확정된 의존 관계, 보라색 파선은 AI가 새로 예상한 영향입니다. 요건을 선택해 수정 제안을 확인하세요.</p>'+
  '<div class="row"><select aria-label="검토할 요건"></select><button type="button" data-fit>맞춤</button><button type="button" data-full>원래 크기</button></div>'+
  '<div class="mapview"><svg role="group" aria-label="변경안 예상 영향 그래프"></svg></div><section class="preview-detail" aria-live="polite"></section>';
 const pick=$('select',box),svg=$('svg',box),view=$('.mapview',box);
 const {pos,width,height}=mapLayout(rows,lines,data.id,rank);
 svg.setAttribute('viewBox','0 0 '+width+' '+height);
 function size(z){svg.setAttribute('width',Math.round(width*z));svg.setAttribute('height',Math.round(height*z))}
 const fit=()=>Math.min(1,(view.clientWidth-4)/width,440/height);
 $('[data-fit]',box).onclick=()=>size(fit());$('[data-full]',box).onclick=()=>size(1);
 size(Math.max(.78,fit()));
 let html='<defs>'+['confirmed','ai'].map(k=>'<marker id="pv-'+k+'" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="'+mapKinds[k][1]+'"/></marker>').join('')+'</defs>';
 for(const e of lines){
  const a=pos.get(e.a),b=pos.get(e.b),x=a.x+204,y=a.y+37,X=b.x,Y=b.y+37;
  const path=X>x&&X-x<200?'M'+x+' '+y+' C'+(x+64)+' '+y+' '+(X-64)+' '+Y+' '+X+' '+Y:
   'M'+x+' '+y+' h26 V20 H'+(X-26)+' V'+Y+' H'+X;
  html+='<path fill="none" stroke-width="2.5" stroke="'+mapKinds[e.kind][1]+'" stroke-dasharray="'+mapKinds[e.kind][2]+'" marker-end="url(#pv-'+e.kind+')" d="'+path+'"><title>'+esc(e.type)+'</title></path>';
 }
 for(const r of rows){
  const {x,y}=pos.get(r.id),origin=r.id===data.id,risk=changes.get(r.id)?.[0].risk,d=depth.get(r.id);
  const label=origin?'변경 대상':d===1?'직접':d?'간접 '+d+'단계':'AI 예상';
  const title=Array.from(r.title),tag=risk?'수정 · '+risk:origin?'v'+r.version:'검토';
  pick.add(new Option(label+' · '+r.title+' · '+tag,r.id));
  html+='<g role="button" tabindex="0" data-pick="'+r.id+'" aria-label="'+esc(r.title+' '+tag)+'" transform="translate('+x+' '+y+')"><title>'+esc(r.title)+'</title>'+
  '<rect width="204" height="74" rx="12" fill="'+(origin?'#1b3549':risk?'#f6f0ff':'#fff')+'" stroke="'+(risk?'#7849bf':'#08756d')+'"/>'+
  '<text x="13" y="24" fill="'+(origin?'#beede6':'#37576c')+'">'+label+'</text><text x="190" y="24" text-anchor="end" fill="'+(origin?'white':risk==='높음'?'#ae3411':'#6135a8')+'">'+tag+'</text>'+
  '<text class="maptitle" x="13" y="52" fill="'+(origin?'white':'#183046')+'">'+esc(title.length>12?title.slice(0,11).join('')+'…':r.title)+'</text></g>';
 }
 svg.innerHTML=html;
 function detail(id){
  pick.value=id;
  const r=byId.get(id);
  for(const el of svg.querySelectorAll('g[data-pick]'))el.setAttribute('aria-pressed',String(el.dataset.pick===id));
  const list=changes.get(id)||[];
  const target=$('.preview-detail',box);
  target.innerHTML='<h3>'+esc(r.title)+' · v'+r.version+'</h3>'+
   (list.length?list.map(s=>'<article><strong>'+esc(impactNames[s.field]||s.field)+' · 예상 영향 '+esc(s.risk)+'</strong>'+
    [['변경안 근거',s.change],['현재 문구',s.quote],['예상 영향',s.impact],['수정 제안',s.revision],['재검수',s.check]].map(([k,v])=>'<p><b>'+k+'</b> '+esc(v)+'</p>').join('')+'</article>').join(''):
    '<p>'+(id===data.id?'변경안의 기준 요건입니다. 저장된 원본은 유지됩니다.':'확정된 의존 관계가 있습니다. 구체적인 수정 필요 여부는 별도로 확인하세요.')+'</p>');
  const point=pos.get(id),scale=svg.clientWidth/width;
  view.scrollTop=(point.y+37)*scale-view.clientHeight/2;view.scrollLeft=(point.x+102)*scale-view.clientWidth/2;
 }
 pick.onchange=()=>detail(pick.value);
 svg.onclick=e=>{const id=e.target.closest('[data-pick]')?.dataset.pick;if(id){detail(id);$('.preview-detail',box).scrollIntoView({block:'nearest'})}};
 svg.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();svg.onclick(e)}};
 detail(changes.keys().next().value||rows.find(r=>r.id!==data.id)?.id||data.id);
}
function openPreview(item){
 const pid=selectedProject;
 if(!item||!pid||item.projectId!==pid||projectNow().myAccess==='view')return;
 const dialog=document.createElement('dialog');
 dialog.id='change-preview';
 dialog.innerHTML='<div class="row spread"><h2>변경 전 영향 분석</h2><button type="button" data-close>닫기</button></div><strong>'+esc(item.title)+' · v'+item.version+'</strong>'+
 '<p class="help">저장된 버전과 아래 변경안을 비교합니다. 변경안과 프로젝트 요건 요약을 연결된 AI에 보내며 사용량이 발생할 수 있습니다. 관리자가 선택한 변경만 승인 시 새 버전과 이력에 기록됩니다.</p>'+
 '<label>변경하려는 내용<textarea rows="3" placeholder="예시 · 배송 전에는 즉시 취소할 수 있었지만, 앞으로는 팀장 승인 후에만 취소를 확정합니다."></textarea></label>'+
 '<div class="row"><button type="button" class="primary" data-run>AI 영향 분석</button><span role="status"></span></div><div data-result></div>';
 document.body.append(dialog);
 const field=$('textarea',dialog),run=$('[data-run]',dialog),status=$('[role=status]',dialog),result=$('[data-result]',dialog);
 $('[data-close]',dialog).onclick=()=>dialog.close();
 dialog.onclose=()=>dialog.remove();
 let generation=0;
 field.oninput=()=>{generation++;result.replaceChildren();status.textContent='';run.disabled=!field.value.trim()};
 run.disabled=true;
 run.onclick=async()=>{
  const current=++generation;
  run.disabled=true;status.textContent='저장된 요건과 비교 중…';result.replaceChildren();
  try{
   const data=await api(impactUrl(pid)+'/'+item.id+'/preview','POST',{version:item.version,proposal:field.value});
   if(!dialog.open||current!==generation||pid!==selectedProject)return;
   status.textContent='사전 검토용 · 원본 변경 없음';
   previewResult(result,data);
   approvalPanel(dialog,result,data,pid);
   result.scrollIntoView({block:'start'});
  }catch(e){if(current===generation)status.textContent=e.message}
  finally{if(current===generation)run.disabled=false}
 };
 dialog.showModal();field.focus();
}

