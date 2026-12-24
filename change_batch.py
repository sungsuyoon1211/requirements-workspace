"""Approve a version-bound selection as a single immutable project change."""
import os
import secrets
import shutil
import time
import impact_analysis
import project_model
import re

TEXT_FIELDS='title need flow scope expected states responsibility exceptionDetail policyDetail appliesTo clause screenRef apiSpec dataSpec'.split()
ROWS={'interfaces':'target direction timing data failure fallback'.split(),
      'scenarios':'given when then rule'.split(),
      'dataUses':['name','description'],
      'nfr':'what who when where target verify'.split()}

def options(rows,rid,suggestions):
    choices=[]
    for s in suggestions:
        row=rows[s['peer']]
        field=s['field']
        if row.get('schemaVersion')!=2:continue
        if field in TEXT_FIELDS:
            parts=[([field],row.get(field,''))]
        elif field in ROWS:
            parts=[([field,i,k],entry.get(k,'')) for i,entry in enumerate(row.get(field,[])) for k in ROWS[field]]
        else:continue
        # Never replace a complete structured list with generated prose.
        matches=[(path,v) for path,v in parts if isinstance(v,str) and s['quote'] in v]
        if len(matches)!=1:continue
        path,before=matches[0]
        if before.count(s['quote'])!=1:continue
        after=before.replace(s['quote'],s['revision'].strip(),1).strip()
        if after and before!=after:
            choices.append(dict(id=s['peer'],path=path,before=before,after=after,
                                impact=s['impact'],check=s['check'],risk=s['risk']))
    return choices

def remember(sess,result,body,pid):
    token=secrets.token_urlsafe(24)
    result['approvalToken']=token
    sess['previewApproval']=dict(token=token,pid=pid,rid=result['id'],snapshot=result['snapshot'],
        projectVersion=result['projectVersion'],choices=result['choices'],proposal=body['proposal'].strip(),
        expires=time.monotonic()+1800)

def approve(store,user,sess,pid,rid,body,Problem,atomic,markdown,now):
    with store.lock:
        plan=sess.get('previewApproval')
        if (not plan or plan['token']!=body.get('token') or plan['pid']!=pid or plan['rid']!=rid
                or time.monotonic()>plan['expires']):
            raise Problem('분석이 만료되었거나 다른 분석이 열렸습니다. 다시 분석하세요.',409)
        rows,snapshot=impact_analysis.compare(store,pid,rid,user,Problem)
        project=next(p for p in store.visible(user) if p['id']==pid)
        if snapshot!=plan['snapshot'] or project['version']!=plan['projectVersion']:
            raise Problem('요건 또는 공통 기준이 변경됐습니다. 다시 분석하세요.',409)
        reason=body.get('reason','').strip()
        selected=body.get('selected')
        if not reason or not isinstance(selected,list) or not selected:
            raise Problem('수정할 내용을 선택하고 변경 사유를 입력하세요.')
        changes={};seen=set()
        for part in selected:
            index=part['index']
            if type(index)!=int or index in seen:raise Problem('중복되거나 잘못된 선택입니다.')
            seen.add(index)
            if index==-1:
                field=part.get('field')
                if field not in TEXT_FIELDS or rows[rid].get('schemaVersion')!=2:raise Problem('변경 대상 필드를 확인하세요.')
                change=dict(id=rid,path=[field],before=rows[rid].get(field,''),impact='변경 대상',check='변경안 확인')
            elif 0<=index<len(plan['choices']):
                change=dict(plan['choices'][index])
                change['suggested']=change['after']
            else:raise Problem('분석 결과에 없는 선택입니다.')
            after=part.get('after','').strip()
            if not after or after==change['before']:raise Problem('선택한 수정 문구를 확인하세요.')
            change['after']=after
            changes.setdefault(change['id'],[]).append(change)
        batch='CHG-'+secrets.token_hex(8).upper()
        event=dict(id=batch,by=user['username'],at=now(),reason=reason,proposal=plan['proposal'],origin=rid,
                   versions={key:[rows[key]['version'],rows[key]['version']+1] for key in changes})
        publish(store,user,pid,rows,changes,event,project,Problem,atomic,markdown)
        if sess.get('previewApproval') is plan:sess.pop('previewApproval',None)
        return event



def publish(store,user,pid,rows,changes,event,project,Problem,atomic,markdown):
    batch=event["id"]
    reason=event["reason"]
    prepared=[]
    for key,edits in changes.items():
        old=rows[key]
        if old.get('projectSnapshot',{}).get('version')!=project['version']:
            raise Problem('공통 기준이 변경된 요건을 먼저 검토하고 저장하세요.',409)
        payload=dict(old,status='검토',changeReason=reason,changeApprover=user['username'],
                     changeImpact=' / '.join(e['impact'] for e in edits))
        for edit in edits:
            path=edit['path']
            if len(path)==1:
                payload[path[0]]=edit['after']
            else:
                name,n,k=path
                payload[name]=[dict(x) for x in payload[name]]
                payload[name][n][k]=edit['after']
        item=store.save(payload,user,key,prepare=True)
        for edit in edits:
            value=item
            for step in edit['path']:value=value[step]
            if value!=edit['after']:raise Problem('입력한 수정 문구의 형식이 바뀌었습니다. 확인하세요.')
        item['batchChange']=dict(event,fields=edits,previousStatus=old['status'])
        prepared.append(item)
    root=store.archive()/'projects'/pid/'batches'
    root.mkdir(exist_ok=True,parents=True)
    stage=root/('.pending-'+batch)
    stage.mkdir()
    try:
        for item in prepared:
            path=stage/item['id']/('v%06d'%item['version'])
            path.mkdir(parents=True)
            atomic(path/'requirement.json',item)
            with (path/'requirement.md').open('x',encoding='utf8') as f:
                f.write(markdown(item));f.flush();os.fsync(f.fileno())
        atomic(stage/'approval.json',event)
        os.rename(stage,root/batch)
    finally:
        if stage.exists():shutil.rmtree(stage,ignore_errors=True)

def inspect_change(folder,event,rows,project,Problem):
    items=[]
    for key,(before,after) in event['versions'].items():
        if key not in rows:raise Problem('누락된 요건이 있습니다. 저장소를 확인하세요.',409)
        old=project_model.snapshot(folder/key/('v%06d'%after)/'requirement.json')
        meta=old['batchChange']
        if meta['id']!=event['id'] or old['projectId']!=project['id'] or old['id']!=key:
            raise Problem('변경 이력이 일치하지 않습니다.',409)
        current=rows[key]
        fields=[]
        blocked=''
        for edit in meta['fields']:
            path=edit['path']
            if len(path)==1 and path[0] in TEXT_FIELDS:
                value=current.get(path[0],'')
            elif len(path)==3 and path[0] in ROWS and path[2] in ROWS[path[0]]:
                group=current.get(path[0],[])
                value=group[path[1]].get(path[2]) if 0<=path[1]<len(group) else None
                if current['version']!=after and group!=old[path[0]]:
                    blocked='목록 변경 · 개별 검토 필요'
            else:raise Problem('변경 필드 정보를 확인하세요.',409)
            if value!=edit['after']:blocked='후속 수정 · 개별 검토 필요'
            fields.append(dict(path=path,before=edit['before'],after=edit['after'],current=value))
        if all(f['before']==f['current'] for f in fields):blocked='이미 이전 내용과 동일'
        if current.get('projectSnapshot',{}).get('version')!=project['version']:blocked='공통 기준 변경 · 검토 필요'
        items.append(dict(id=key,title=old['title'],currentTitle=current['title'],before=before,after=after,
                          current=current['version'],blocked=blocked,fields=fields))
    return dict(event,items=items)

def context(store,user,pid,Problem):
    project=next((p for p in store.visible(user) if p['id']==pid),None)
    if not project:raise Problem('프로젝트를 찾을 수 없습니다.',404)
    rows={r['id']:r for r in project_model.latest(store.archive(),pid)}
    return store.archive()/'projects'/pid/'batches',project,rows

def history(store,user,pid,Problem):
    with store.lock:
        root,project,rows=context(store,user,pid,Problem)
        events=[]
        for path in root.glob('CHG-*/approval.json'):
            if not re.fullmatch('CHG-[A-F0-9]{16}',path.parent.name):continue
            event=project_model.snapshot(path)
            if event['id']!=path.parent.name:raise Problem('변경 번호를 확인하세요.',409)
            events.append(inspect_change(path.parent,event,rows,project,Problem))
        return sorted(events,key=lambda e:(e['at'],max(v[1] for v in e['versions'].values())),reverse=True)

def restore(store,user,pid,bid,body,Problem,atomic,markdown,now):
    with store.lock:
        if user['role']!='admin':raise Problem('관리자 권한이 필요합니다.',403)
        root,project,rows=context(store,user,pid,Problem)
        path=root/bid/'approval.json'
        if not path.is_file():raise Problem('변경 이력이 없습니다.',404)
        event=project_model.snapshot(path)
        if event['id']!=bid:raise Problem('변경 번호를 확인하세요.',409)
        group=inspect_change(path.parent,event,rows,project,Problem)
        indexed={v['id']:v for v in group['items']}
        selected=body.get('versions')
        reason=body.get('reason','').strip()
        if not isinstance(selected,dict) or not selected or not reason or not selected.keys()<=indexed.keys():
            raise Problem('복원할 요건과 복원 사유를 확인하세요.')
        changes={}
        for key,v in selected.items():
            r=indexed[key]
            if type(v)!=int or v!=r['current'] or r['blocked']:
                raise Problem('복원 대상이 변경되었습니다. 이력을 새로고침하세요.',409)
            changes[key]=[dict(id=key,path=f['path'],before=f['current'],after=f['before'],
                               impact=bid+' 변경 전 내용 복원',check='복원된 조건과 후속 요건을 재검수하세요.')
                          for f in r['fields']]
        restored=dict(id='CHG-'+secrets.token_hex(8).upper(),by=user['username'],at=now(),reason=reason,
                      proposal=bid+' 변경 전 내용 복원',origin=event['origin'],restores=bid,
                      versions={k:[v,v+1] for k,v in selected.items()})
        publish(store,user,pid,rows,changes,restored,project,Problem,atomic,markdown)
        return restored

