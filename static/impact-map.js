'use strict';
const mapKinds={
 confirmed:['확정','#08756d',''],ai:['AI 제안','#7144cb','8 5'],
 pending:['검토 전','#976014','3 4'],local:['공통 표현','#637389','2 5']
};
function relationshipEdges(rows,reports){
 const nodes=new Map(rows.map(r=>[r.id,r])),pairs=new Map();
 function put(source,target,type,kind,reason,risk='',check='',impact='',proof=''){
  if(!nodes.has(source)||!nodes.has(target)||source===target)return;
  // Store dependencies in the direction of change propagation.
  const directional=!['관련','충돌'].includes(type);
  const [a,b]=directional?[target,source]:[target,source].sort();
  const key=[a,b,type].join('|');
  const old=pairs.get(key);
  if(old&&Object.keys(mapKinds).indexOf(old.kind)<=Object.keys(mapKinds).indexOf(kind))return;
  pairs.set(key,{a,b,type,kind,reason,risk,check,impact,proof,directional});
 }
 for(const r of rows)for(const e of r.relations||[]){
  const v=nodes.get(e.requirementId)?.version;
  put(r.id,e.requirementId,e.type,e.status==='확인'?'confirmed':'pending',e.reason,'','','',
   e.targetVersion&&v!==e.targetVersion?'참조 v'+e.targetVersion+' → 현재 v'+v:'');
 }
 for(const r of reports){
  if(r.stale||nodes.get(r.id)?.version!==r.version)continue;
  for(const s of r.suggestions){
   if(nodes.get(s.peer)?.version!==s.peerVersion)continue;
   put(s.source,s.target,s.type,s.ai?'ai':'local',s.reason,s.risk,s.check,s.impact,[s.quote,s.peerQuote].join(' / '));
  }
 }
 return [...pairs.values()];
}
function impactDepth(id,edges){
 const next=new Map(),dist=new Map([[id,0]]),queue=[id];
 for(const e of edges)if(e.kind==='confirmed'&&e.directional){
  if(!next.has(e.a))next.set(e.a,[]);
  next.get(e.a).push(e.b);
 }
 for(const k of queue)for(const n of next.get(k)||[])if(!dist.has(n)){
  dist.set(n,dist.get(k)+1);queue.push(n);
 }
 return dist;
}
function mapSearch(rows,value){
 const normalize=s=>s.normalize('NFC').toLowerCase().replace(/[\s-]+/g,'');
 const query=normalize(value);
 return rows.filter(r=>normalize(r.title).includes(query)||normalize(r.id).includes(query))
  .sort((a,b)=>Number(normalize(b.title)===query)-Number(normalize(a.title)===query));
}
// Each confirmed hop costs one step. Suggestions are leaves, never bridges.
function mapNeighborhood(id,edges,mode){
 const adj=new Map(),depth=new Map([[id,0]]),rank=new Map([[id,0]]),queue=[id],leaves=[];
 function add(from,to,sign,e){
  if(!adj.has(from))adj.set(from,[]);
  adj.get(from).push({to,sign,e});
 }
 for(const e of edges){
  if(mode!=='both'&&!e.directional)continue;
  if(mode!=='up')add(e.a,e.b,1,e);
  if(mode!=='down')add(e.b,e.a,-1,e);
 }
 for(const from of queue)for(const {to,sign,e} of adj.get(from)||[]){
  if(depth.has(to))continue;
  const d=depth.get(from)+1,side=Math.sign(rank.get(from))||sign;
  if(e.kind!=='confirmed'){leaves.push({to,d,side});continue}
  depth.set(to,d);rank.set(to,d*side);queue.push(to);
 }
 for(const {to,d,side} of leaves)if(!depth.has(to)){
  depth.set(to,d);rank.set(to,d*side);
 }
 return {depth,rank,max:[...depth.values()].reduce((a,b)=>Math.max(a,b),0)};
}


function mapLayout(rows,edges,focus,dist){
 const ranks=new Map(),incoming=new Map(),next=new Map();
 for(const r of rows){incoming.set(r.id,0);next.set(r.id,[]);ranks.set(r.id,0)}
 if(focus){
  for(const r of rows)ranks.set(r.id,dist.get(r.id)||0);
  for(const e of edges){
   if(e.b===focus&&!dist.has(e.a))ranks.set(e.a,-1);
   if(e.a===focus&&!dist.has(e.b))ranks.set(e.b,1);
  }
 }else{
  for(const e of edges)if(e.directional&&e.kind==='confirmed'){
   incoming.set(e.b,incoming.get(e.b)+1);next.get(e.a).push(e.b);
  }
  const queue=rows.map(r=>r.id).filter(id=>!incoming.get(id));
  for(const id of queue)for(const to of next.get(id)){
   ranks.set(to,Math.max(ranks.get(to),ranks.get(id)+1));
   incoming.set(to,incoming.get(to)-1);if(!incoming.get(to))queue.push(to);
  }
  for(const e of edges)if(!ranks.get(e.a)&&!ranks.get(e.b)&&!incoming.get(e.b))ranks.set(e.b,1);
 }
 if(!focus){
  // Keep isolated requirements in a compact grid below the connected graph.
  const linked=new Set(edges.flatMap(e=>[e.a,e.b]));
  const connected=rows.filter(r=>linked.has(r.id));
  const isolated=rows.filter(r=>!linked.has(r.id));
  if(isolated.length){
   const graph=connected.length?mapLayout(connected,edges,'',dist):{width:0,height:0,pos:new Map()};
   const columns=Math.min(3,isolated.length),width=Math.max(graph.width,columns*258);
   isolated.forEach((r,i)=>graph.pos.set(r.id,{x:(width-columns*258)/2+27+(i%columns)*258,y:graph.height+24+Math.floor(i/columns)*100}));
   return {pos:graph.pos,width,height:graph.height+Math.ceil(isolated.length/columns)*100+24};
  }
 }
 const groups=new Map(),pos=new Map();
 for(const r of rows){
  const rank=ranks.get(r.id);
  if(!groups.has(rank))groups.set(rank,[]);
  groups.get(rank).push(r);
 }
 const order=[...groups.keys()].sort((a,b)=>a-b);
 const height=order.reduce((h,k)=>Math.max(h,groups.get(k).length*106+62),284);
 order.forEach((k,i)=>{
  const group=groups.get(k);
  group.forEach((r,j)=>pos.set(r.id,{x:48+i*316,y:(height-group.length*106)/2+16+j*106}));
 });
 return {pos,width:Math.max(300,order.length*316-16),height};
}
function mountImpactMap(){
 const root=document.createElement('section');
 root.id='impact-map';root.className='panel';
 const selector=$('#impact-requirement');
 selector.closest('section').before(root);
 root.innerHTML='<div class="maphead"><strong>요건 관계도</strong><div class="mapfilters"></div></div>'+
 '<div class="mapsearch"><input type="search" autocomplete="off" placeholder="요건명 또는 ID로 검색" aria-label="요건명 또는 ID로 검색" aria-controls="map-hits"><div id="map-hits" hidden></div></div>'+
 '<div class="maptools"><select aria-label="영향 기준 요건"><option value="">전체 요건</option></select><button data-act="reset">전체 보기</button><button data-act="minus" aria-label="축소">−</button><button data-act="plus" aria-label="확대">＋</button><button data-act="fit">맞춤</button></div>'+
 '<div class="mapsteps" hidden><select aria-label="탐색 방향"><option value="both">모든 연관관계</option><option value="down">하위 변경 영향</option><option value="up">상위 기준</option></select><button data-step="less">− 한 단계</button><strong></strong><button data-step="more">＋ 한 단계</button><button data-step="all">끝까지</button></div>'+
 '<div class="mapcount" role="status"></div>'+
 '<div class="mapview"><svg role="group" aria-label="요건 관계와 변경 영향"></svg></div>'+
 '<div class="mapinfo" aria-live="polite"></div>';
 const rows=localReqs(),nodes=new Map(rows.map(r=>[r.id,r])),svg=$('svg',root),view=$('.mapview',root),info=$('.mapinfo',root),pick=$('select',root);
 for(const r of rows)pick.add(new Option(r.title+' · v'+r.version,r.id));
 let reports=[],focus='',zoom=1,layout,edges=[],dist,selected=-1,loading=true,failed=false;
 const enabled=new Set(Object.keys(mapKinds));
 if(projectNow().myAccess!=='view'){
  const button=document.createElement('button');button.textContent='변경 전 영향 분석';
  button.onclick=()=>{if(focus)openPreview(nodes.get(focus));else{search.focus();toast('중심 요건을 먼저 선택하세요.')}};
  pick.after(button);
 }
 const search=$('input',root),hits=$('#map-hits',root),steps=$('.mapsteps',root),direction=$('select',steps);
 let limit=1,overview=rows.length<=80,all=relationshipEdges(rows,[]),hitCount=20;
 function closeHits(){hits.hidden=true}
 function selectNode(id,sync=true){
  closeHits();search.value='';limit=1;overview=true;
  if(!id)direction.value='both';
  focus=id;pick.value=id;selector.value=id;
  if(sync)selector.onchange({target:selector});
  draw();
 }
 function findRows(){
  if(!search.value.trim()){hits.replaceChildren();closeHits();return}
  const matches=mapSearch(rows,search.value);
  hits.innerHTML='<small>'+matches.length+'건 검색됨</small>';
  for(const r of matches.slice(0,hitCount)){
   const button=document.createElement('button');
   button.innerHTML='<span>'+esc(r.title)+'</span><small>'+esc(r.id)+' · v'+r.version+'</small>';
   button.onclick=()=>{selectNode(r.id);pick.focus({preventScroll:true})};
   hits.append(button);
  }
  if(matches.length>hitCount){
   const more=document.createElement('button');more.textContent='더 보기';
   more.onclick=()=>{hitCount+=20;findRows()};hits.append(more);
  }
  hits.hidden=false;
 }
 search.oninput=()=>{hitCount=20;findRows()};
 search.onfocus=findRows;
 search.onkeydown=e=>{
  if(e.isComposing)return;
  if(!hits.hidden&&e.key==='Enter')$('button',hits)?.click();
  if(!hits.hidden&&e.key==='ArrowDown'){e.preventDefault();$('button',hits)?.focus()}
 };
 $('.mapsearch',root).onkeydown=e=>{
  if(e.key==='Escape'){search.focus();closeHits();return}
  if(e.target===search)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();
   const next=e.key==='ArrowDown'?e.target.nextElementSibling:e.target.previousElementSibling;
   if(next?.tagName==='BUTTON')next.focus();else if(e.key==='ArrowUp')search.focus();
  }
 };
 hits.onmousedown=e=>{if(e.target.closest('button'))e.preventDefault()};
 $('.mapsearch',root).onfocusout=e=>{if(!e.currentTarget.contains(e.relatedTarget))closeHits()};
 direction.onchange=()=>{limit=1;draw()};
 for(const b of steps.querySelectorAll('button'))b.onclick=()=>{
  const action=b.dataset.step;
  limit=action==='all'?Infinity:Math.max(1,limit+(action==='more'?1:-1));draw();
 };
 function describe(){
  const r=nodes.get(focus),all=[...dist.values()];
  const e=edges[selected];
  let html=focus?'<strong>'+esc(r.title)+' · '+r.id+' · v'+r.version+'</strong>　전체 확정 영향 · 직접 '+all.filter(n=>n===1).length+'건 / 간접 '+all.filter(n=>n>1).length+'건'+
   (r.impact||r.retest?'<p class="mapwarn">'+esc(r.impact||'재검수 필요')+'</p>':''):
   '<strong>요건 '+rows.length+'건</strong>　재검토·재검수 '+rows.filter(r=>r.impact||r.retest).length+'건';
  html+='<p>화살표는 기준에서 영향을 받는 요건으로 향합니다. 관련·충돌은 방향 없이 표시합니다. 요건이나 선을 눌러 상세 내용을 확인하세요.</p>';
  if(loading)html+='<p>AI 제안을 불러오고 있습니다.</p>';
  else if(failed)html+='<p class="mapwarn">AI 제안을 불러오지 못했습니다. 저장된 관계만 표시합니다.</p>';
  else if(reports.some(x=>x.stale))html+='<p>버전이 바뀐 이전 분석은 제외했습니다. 아래에서 재분석할 수 있습니다.</p>';
  if(e){
   html+='<div class="mapdetail"><strong>'+mapKinds[e.kind][0]+' · '+esc(nodes.get(e.a).title)+(e.directional?' → ':' ↔ ')+esc(nodes.get(e.b).title)+' · '+esc(e.type)+'</strong>'+
   [e.reason,e.proof,e.risk&&e.risk!=='미평가'?'예상 영향 '+e.risk:null,e.impact,e.check?'검토 항목 · '+e.check:null].filter(Boolean).map(t=>'<p>'+esc(t)+'</p>').join('')+'</div>';
  }
  info.innerHTML=html;
 }
 function size(){
  svg.setAttribute('width',Math.round(layout.width*zoom));
  svg.setAttribute('height',Math.round(layout.height*zoom));
 }
 function draw(){
  selected=-1;

  $('.mapfilters',root).innerHTML=Object.entries(mapKinds).map(([k,[label]])=>{
   const n=all.filter(e=>e.kind===k).length;
   return !n&&['local','pending'].includes(k)?'':'<button data-kind="'+k+'" aria-pressed="'+enabled.has(k)+'"><i></i>'+label+' '+n+'</button>';
  }).join('');
  for(const b of root.querySelectorAll('[data-kind]'))b.onclick=()=>{
   const k=b.dataset.kind;if(enabled.has(k))enabled.delete(k);else enabled.add(k);draw();$('.mapfilters [data-kind='+k+']',root)?.focus();
  };
  edges=all.filter(e=>enabled.has(e.kind));
  dist=impactDepth(focus,all);
  let visible=overview?rows:[],ranks=dist;
  steps.hidden=!focus;
  const count=$('.mapcount',root);
  if(focus){
   const area=mapNeighborhood(focus,edges,direction.value);
   const {depth,rank}=area;
   // A shorter incidental link must not hide a longer confirmed dependency path.
   if(direction.value==='both'&&enabled.has('confirmed')){
    for(const [key,d] of dist)if(d>0&&depth.has(key)&&d<=limit)rank.set(key,d);
   }
   const max=direction.value==='both'&&enabled.has('confirmed')?[...dist.values()].reduce((m,d)=>Math.max(m,d),area.max):area.max;
   ranks=rank;
   limit=Math.max(1,Math.min(max,limit));
   const ids=new Set([...depth].filter(([,d])=>d<=limit).map(([key])=>key));
   visible=rows.filter(r=>ids.has(r.id));
   edges=edges.filter(e=>ids.has(e.a)&&ids.has(e.b)&&(direction.value==='both'||e.directional));
   $('strong',steps).textContent=max?limit+' / '+max+'단계':'연결 없음';
   $('[data-step=less]',steps).disabled=limit<=1;
   $('[data-step=more]',steps).disabled=$('[data-step=all]',steps).disabled=limit>=max;
   const shown=visible.filter(r=>dist.get(r.id)>0&&dist.get(r.id)<=limit&&enabled.has('confirmed')&&direction.value!=='up').length;
   count.textContent='중심 포함 '+ids.size+'건 표시 · '+(depth.size-ids.size)+'건 더 탐색 가능'+(direction.value==='up'?'':' · 현재 단계까지 확정 영향 '+shown+'건');
  }else{
   count.textContent=overview?'전체 '+rows.length+'건 · 검색하거나 요건을 눌러 단계별로 탐색하세요.':'요건 '+rows.length+'건 · 검색으로 시작하거나 전체 보기를 선택하세요.';
   if(!overview)edges=[];
  }
  layout=mapLayout(visible,edges,focus,ranks);
  const {width,height,pos}=layout;
  svg.setAttribute('viewBox','0 0 '+width+' '+height);
  let html='<defs>'+Object.entries(mapKinds).map(([k,[,color]])=>'<marker id="arrow-'+k+'" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="'+color+'"/></marker>').join('')+'</defs>';
  const lanes=new Map();
  edges.forEach((e,i)=>{
   const a=pos.get(e.a),b=pos.get(e.b),[label,color,dash]=mapKinds[e.kind],same=a.x===b.x,sign=b.x>a.x?1:-1;
   const key=[e.a,e.b].sort().join('|'),lane=lanes.get(key)||0;lanes.set(key,lane+1);
   const x=a.x+(same||sign>0?204:0),y=a.y+37,X=b.x+(same||sign<0?204:0),Y=b.y+37;
   const offset=lane%2?-(lane+1)*15:lane*15;
   const u=same?x+48+lane*12:(x+X)/2,v=same?u:(x+X)/2;
   const across=Math.abs(a.x-b.x)>316;
   const rail=18+(i%3)*8;
   const path=across?'M'+x+' '+y+' Q'+(x+sign*32)+' '+y+' '+(x+sign*32)+' '+(y-32)+' V'+rail+' H'+(X-sign*32)+' V'+(Y-32)+' Q'+(X-sign*32)+' '+Y+' '+X+' '+Y:
    'M'+x+' '+y+' C'+u+' '+(y+offset)+' '+v+' '+(Y+offset)+' '+X+' '+Y;
   const name=label+' · '+nodes.get(e.a).title+' · '+e.type+' · '+nodes.get(e.b).title;
   html+='<g tabindex="0" role="button" aria-label="'+esc(name)+'" data-edge="'+i+'"><title>'+esc(name)+'</title><path d="'+path+'" fill="none" stroke="transparent" stroke-width="16"/><path class="mapline" d="'+path+'" fill="none" stroke="'+color+'" stroke-width="2.3" stroke-dasharray="'+dash+'" '+(e.directional?'marker-end="url(#arrow-'+e.kind+')"':'')+'/>'+
    '<text x="'+(same?x+36+lane*9:(x+X)/2)+'" y="'+(across?rail-4:(y+Y)/2+offset*.75-6)+'" text-anchor="middle" fill="'+color+'">'+esc(e.type)+'</text></g>';
  });
  for(const r of visible){
   const {x,y}=pos.get(r.id),d=dist.get(r.id),active=focus===r.id,warn=r.impact||r.retest;
   const level=active?'중심':!focus?r.nodeType||'요건':direction.value!=='up'&&enabled.has('confirmed')&&d&&d<=limit?(d===1?'직접':'간접 '+d+'단계'):(ranks.get(r.id)<0&&direction.value==='up'?'상위 ':'연관 ')+Math.abs(ranks.get(r.id))+'단계';
   const tag=warn?(r.impact?'재검토':'재검수'):statusLabels[r.status]||r.status;
   const label=Array.from(r.title);
   html+='<g data-node="'+r.id+'" transform="translate('+x+' '+y+')" tabindex="0" role="button" aria-label="'+esc(r.title+' · '+level+' · '+tag)+'"><title>'+esc(r.title+' · '+r.id+' · '+(r.impact||tag))+'</title>'+
   '<rect width="204" height="74" rx="12" fill="'+(active?'#20394c':warn?'#fff7ed':d?'#edf9f6':'#fff')+'" stroke="'+(active?'#20394c':warn?'#dc7437':d?'#12847b':'#b9c6d3')+'" stroke-width="'+(active||warn?2:1.3)+'"/>'+
   '<text x="14" y="24" fill="'+(active?'#c1e9eb':'#496278')+'">'+esc(level)+' · v'+r.version+'</text><text x="190" y="24" text-anchor="end" fill="'+(active?'#fff':warn?'#a33e11':'#466777')+'">'+esc(tag)+'</text>'+
   '<text x="14" y="52" class="maptitle" fill="'+(active?'white':'#1b3045')+'">'+esc(label.length>12?label.slice(0,11).join('')+'…':r.title)+'</text></g>';
  }
  svg.innerHTML=html;
  view.hidden=!overview;
  if(!rows.length)svg.innerHTML='<text x="150" y="138" text-anchor="middle">요건을 등록하면 여기에 표시됩니다.</text>';
  zoom=Math.min(1.12,Math.max(.8,(view.clientWidth-8)/width));size();describe();
  const anchor=pos.get(focus);
  view.scrollTop=anchor?Math.max(0,(anchor.y+37)*zoom-view.clientHeight/2):0;
  view.scrollLeft=anchor?Math.max(0,(anchor.x+102)*zoom-view.clientWidth/2):0;
 }
 function activate(e){
  const node=e.target.closest('[data-node]'),line=e.target.closest('[data-edge]');
  if(node&&node.dataset.node!==focus)selectNode(node.dataset.node);
  if(line){
   selected=Number(line.dataset.edge);
   for(const el of svg.querySelectorAll('[data-edge]'))el.classList.toggle('chosen',el===line);
   describe();info.scrollIntoView({block:'nearest'});
  }
 }
 svg.onclick=activate;
 svg.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();activate(e)}};
 pick.onchange=()=>selectNode(pick.value);
 selector.addEventListener('change',()=>selectNode(selector.value,false));
 for(const b of root.querySelectorAll('[data-act]'))b.onclick=()=>{
  const a=b.dataset.act;
  if(a==='reset'){direction.value='both';Object.keys(mapKinds).forEach(k=>enabled.add(k));selectNode('');return}
  zoom=a==='fit'?Math.min(1.2,(view.clientWidth-8)/layout.width,460/layout.height):Math.max(.25,Math.min(2,zoom*(a==='plus'?1.25:.8)));
  size();
 };
 root.updateReports=values=>{loading=false;failed=!values;reports=values||[];all=relationshipEdges(rows,reports);draw()};
 draw();
}

