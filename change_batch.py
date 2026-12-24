"""Approve a version-bound selection as a single immutable project change."""
import os
import secrets
import shutil
import time
import impact_analysis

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
        if sess.get('previewApproval') is plan:sess.pop('previewApproval',None)
        return event

