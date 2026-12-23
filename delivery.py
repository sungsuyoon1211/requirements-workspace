"""Immutable project baselines. Drafts and release-specific execution are separate."""
import datetime as dt
import hashlib
import io
import json
import re
import zipfile
import ontology
import discovery
import project_model

SIGNED={'확정','진행','완료'}
SCOPE=('포함','제외','보류')
EXTRA='deliveryScope scopeReason resolution category appliesTo rank propagate effective expires authority clause lifecycle screenRef apiSpec dataSpec requester changeCost changeDays'.split()
VAGUE=r'빠르[게다]|편리하게|적절히|최대한|신속히|충분히|알아서|미정|추후 협의'

def normalize(item,body,old,Problem):
    for k in EXTRA:
        value=body.get(k,(old or {}).get(k,''))
        if not isinstance(value,str):raise Problem('상세 정보 형식을 확인하세요.')
        item[k]=value.strip()
    item['deliveryScope']=item['deliveryScope'] or ('제외' if item['priority']=='Won’t' else '포함')
    if item['deliveryScope'] not in SCOPE:raise Problem('구축 범위를 선택하세요.')
    if item['category'] not in ('','기능','정책','업무 규칙','규약','규정','업무','품질'):raise Problem('분류를 확인하세요.')
    if item['lifecycle'] not in ('','사용','폐기') or item['propagate'] not in ('','직접만','하위 포함'):raise Problem('적용 범위를 확인하세요.')
    if item['rank'] and not re.fullmatch('[1-9][0-9]{0,8}',item['rank']):raise Problem('우선순위는 양의 정수입니다.')
    for k in ['effective','expires']:
        if item[k]:item[k]=dt.date.fromisoformat(item[k]).isoformat()
    if item['effective'] and item['expires'] and item['expires']<item['effective']:raise Problem('효력 기간을 확인하세요.')
    if old and old.get('schemaVersion')==2 and changed(old,item):
        if item['status']=='완료':
            raise Problem('기준이 변경되었습니다. 검토 상태로 먼저 저장한 후 다시 검수하세요.')
        item['verification']=dict(status='미실시',actual='',tester='',date='',evidence='')
        for row in item['scenarios']:
            if row['test']!='보류':
                row.update(test='미실시',actual='',tester='',testedAt='',evidence='')
        item['retest']=True
    elif old and old.get('retest') and item['status']!='완료':
        item['retest']=True

def changed(a,b):
    keys='title need flow expected priority cta approvalFlow dataFlow exceptions scope states responsibility policyDetail exceptionDetail kind relations dataUses interfaces nfr decisions questions nodeType projectSnapshot'.split()+EXTRA
    def cases(r):
        return [[s.get(k) for k in ('id','rule','given','when','then','decision')] for s in r.get('scenarios',[])]
    return any(a.get(k,'포함' if k=='deliveryScope' else '')!=b.get(k,'') for k in keys) or cases(a)!=cases(b)

def folder(store,pid):
    return store.archive()/'projects'/pid/'delivery'

def read(file,default=None):
    return json.loads(file.read_text(encoding='utf8')) if file.is_file() else default

def manifest(root):
    return sorted((p.stem for p in root.glob('B*.json') if re.fullmatch('B[0-9]+',p.stem)),key=lambda s:int(s[1:]))

def check(items,project):
    nodes=ontology.graph(items)
    rows={r['id']:r for r in items}
    issues={k:[] for k in rows}
    required={k:set() for k in rows}
    for key,r in rows.items():
        errors=issues[key]
        if r.get('deliveryScope','포함')!='포함':
            if not r.get('scopeReason'):errors.append('제외·보류 사유 필요')
            continue
        if r['status'] not in SIGNED or not r.get('signoff'):errors.append('관리자 확정 필요')
        if r.get('schemaVersion')!=2 or r.get('projectSnapshot',{}).get('version')!=project['version']:errors.append('현재 공통 기준으로 재검토')
        if not r.get('source'):errors.append('고객 요청 또는 합의 출처 필요')
        if r.get('priority')=='Won’t':errors.append('제외 우선순위와 포함 범위 충돌')
        if not r.get('expected') or re.search(VAGUE,r['expected']):errors.append('관찰 가능한 완료 기준 필요')
        errors.extend(nodes[key]['validity'])
        if r.get('category') in ('규정','규약') and not all(r.get(k) for k in ('authority','clause','effective','appliesTo')):
            errors.append('발행 주체·조항 버전·시행일·대상 필요')
        if r.get('nodeType')=='규칙' and not all(r.get(k) for k in ('category','rank','propagate','appliesTo')):
            errors.append('규칙 분류·우선순위·전파·적용 조건 필요')
        if r.get('category') in ('정책','업무 규칙','규약','규정') and r.get('nodeType')!='규칙':
            errors.append('위키 유형을 규칙으로 선택하세요.')
        if r.get('nodeType')=='규칙' and r.get('category') not in ('정책','업무 규칙','규약','규정'):
            errors.append('규칙에 맞는 세부 분류 필요')
        if not r.get('resolution'):
            ranks={}
            for path in nodes[key]['rules']:
                rule=rows[path['id']]
                rank=rule.get('rank','')
                if rank and rank in ranks and ranks[rank]!=path['id']:
                    errors.append('동일 순위 규칙의 적용 순서 또는 해결 근거 필요')
                ranks[rank]=path['id']
            errors.extend(x for x in nodes[key]['issues'] if '겹침' in x or '충돌' in x)
        for e in r.get('relations',[]):
            if e['status']!='확인':errors.append('관계 검토 필요');continue
            target=rows.get(e['requirementId'])
            if not target:errors.append('참조 대상 누락');continue
            if e['type']=='예외 규칙' and not (r.get('resolution') and r.get('expires') and r.get('appliesTo')):
                errors.append('예외 적용 조건·승인 근거·종료일 필요')
            if e['type']=='충돌' and r.get('resolution') and e.get('targetVersion')!=target['version']:
                errors.append('충돌 해결 후 변경된 참조 재확인 · '+target['title'])
            if e['type'] in ('관련','충돌'):continue
            if target.get('deliveryScope','포함')!='포함':errors.append('필수 참조가 범위 밖 · '+target['title'])
            if e.get('targetVersion')!=target['version']:errors.append('변경된 참조 재확인 · '+target['title'])
            required[key].add(target['id'])
    for key in rows:
        todo=list(required[key]);seen={key}
        while todo:
            dep=todo.pop()
            if dep in seen:continue
            seen.add(dep);todo.extend(required[dep])
            if issues[dep]:issues[key].append('상위 기준 재검토 · '+rows[dep]['title'])
    return {k:list(dict.fromkeys(v)) for k,v in issues.items() if v}

def fingerprint(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,ensure_ascii=False).encode()).hexdigest()

def route(h,store,user,pid,action,body,Problem,atomic,now,markdown):
    with store.lock:
        project=next((p for p in store.visible(user) if p['id']==pid),None)
        if not project:raise Problem('프로젝트를 찾을 수 없습니다.',404)
        root=folder(store,pid)
        ids=manifest(root)
        if action.startswith('B'):
            bid=action.split('/')[0]
            if bid not in ids:raise Problem('발행본을 찾을 수 없습니다.',404)
            release=read(root/(bid+'.json'))
            if fingerprint({k:v for k,v in release.items() if k!='digest'})!=release['digest']:
                raise Problem('기준본 무결성 확인 실패',409)
            if action.endswith('/tracking'):
                return tracking(h,root,release,body,user,Problem,atomic,now)
            if h.command=='GET':
                if '/' in action:return export(h,release,action.split('/')[1],markdown)
                return h.send(release)
            raise Problem('발행본은 변경할 수 없습니다.',405)
        items=store.list(pid)
        issues=check(items,project)
        parts=discovery.segments(store,pid)
        versions=sorted(root.glob('intake-*.json'))
        ledger=read(versions[-1]) if versions else dict(version=0,entries={})
        if action=='ledger' and h.command=='POST':
            if body['version']!=ledger['version']:raise Problem('요청 대장이 변경됐습니다.',409)
            value=discovery.register(body,parts,items,ledger,user,now,Problem)
            root.mkdir(parents=True,exist_ok=True)
            atomic(root/('intake-%010d.json'%value['version']),value)
            return h.send(value)
        included={r['id'] for r in items if r.get('deliveryScope','포함')=='포함'}
        def unresolved(p):
            x=ledger['entries'].get(p['key'],{})
            return x.get('state','미분류') in ('미분류','질문') or (x.get('state') in ('채택','중복') and not set(x['targets'])<=included)
        pending=sum(unresolved(p) for p in parts)
        token=fingerprint([project['version'],ids,ledger['version'],[p['key'] for p in parts],[(r['id'],r['version']) for r in items]])
        if h.command=='GET' and not action:
            return h.send(dict(token=token,issues=issues,ids=ids,items=items,parts=parts,ledger=ledger,pending=pending,methods=discovery.METHODS,focus=discovery.PROFILES[project.get('siteType','홈페이지')]))
        if h.command!='POST' or action!='publish':raise Problem('지원하지 않는 작업입니다.',405)
        h.admin(user)
        if token!=body.get('token'):raise Problem('작업본이 변경됐습니다. 다시 검토하세요.',409)
        if pending:raise Problem('원문 미분류·질문 또는 범위 밖 연결을 확인하세요.')
        if issues or not any(r.get('deliveryScope','포함')=='포함' for r in items):
            raise Problem('발행 전 점검과 포함 범위를 확인하세요.')
        approval={k:body.get(k,'').strip() for k in ('customer','approvedOn','proof')}
        if not all(approval.values()) or dt.date.fromisoformat(approval['approvedOn'])>dt.date.today():
            raise Problem('고객 승인자·승인일·합의 증빙을 확인하세요.')
        root.mkdir(parents=True,exist_ok=True)
        bid='B'+str(int(ids[-1][1:])+1 if ids else 1)
        release=dict(id=bid,at=now(),by=user['username'],approval=approval,project=project,items=items,ledger=ledger,parts=parts)
        previous=read(root/(ids[-1]+'.json'))['items'] if ids else []
        old={r['id']:r for r in previous}
        release['changes']=[dict(id=r['id'],before=old.get(r['id'],{}).get('version'),after=r['version'],
            fields={k:[old[r['id']].get(k),v] for k,v in r.items() if k not in ('projectSnapshot','guideLinks','readiness') and old[r['id']].get(k)!=v} if r['id'] in old else {})
            for r in items if old.get(r['id'],{}).get('version')!=r['version']]
        release['digest']=fingerprint(release)
        atomic(root/(bid+'.json'),release)
        return h.send({'id':bid},201)


def tracking(h,root,b,body,user,Problem,atomic,now):
    history=sorted(root.glob('tracking-'+b['id']+'-*.json'))
    current=read(history[-1]) if history else dict(version=0,entries={})
    if h.command=='GET':return h.send(current)
    if h.command!='POST':raise Problem('저장 방식 오류',405)
    if body.get('version')!=current['version']:raise Problem('검수 기록을 새로 열어 주세요.',409)
    rid=body.get('id')
    if not any(r['id']==rid and r.get('deliveryScope','포함')=='포함' for r in b['items']):
        raise Problem('포함된 요건을 선택하세요.')
    x={k:body.get(k,'').strip() for k in 'issue pr commit build env tester evidence result progress'.split()}
    for k,path in [('issue',r'issues/\d+'),('pr',r'pull/\d+'),('commit',r'commit/[0-9a-fA-F]{7,64}')]:
        if x[k] and not re.fullmatch(r'https://github\.com/[\w.-]+/[\w.-]+/'+path,x[k]):
            raise Problem('GitHub 이슈, PR 또는 커밋 주소를 확인하세요.')
    if x['progress'] not in ('대기','구현 중','구현 완료') or x['result'] not in ('미실시','통과','실패'):
        raise Problem('구현 및 검수 상태를 선택하세요.')
    if x['result']!='미실시' and not all(x[k] for k in ('build','env','tester','evidence')):
        raise Problem('빌드·환경·검수자·증빙이 필요합니다.')
    if x['result']=='통과' and x['progress']!='구현 완료':raise Problem('구현 완료 후 검수하세요.')
    old=current['entries'].get(rid,{})
    if old.get('result')=='통과' and x['result']=='통과' and any(old[k]!=x[k] for k in ('build','env','commit')) and old['evidence']==x['evidence']:
        raise Problem('변경된 빌드의 검수 증빙을 갱신하세요.')
    current['entries'][rid]=dict(x,by=user['username'],at=now())
    current['version']+=1
    atomic(root/('tracking-%s-%010d.json'%(b['id'],current['version'])),current)
    return h.send(current)

def export(h,b,kind,markdown):
    out=io.BytesIO()
    def dump(data):return json.dumps(data,ensure_ascii=False,indent=2)
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        intro='# '+b['project']['name']+' · '+b['id']+'\n\n'+b['digest']+'\n\n승인일 '+b['approval']['approvedOn']
        summary=[intro]
        docs={'screens':['screenRef','flow','states','exceptionDetail'],'api':['apiSpec','interfaces'],'data':['dataSpec','dataUses'],
              'qa':['flow','expected','nfr'],'rules':['category','authority','clause','rank','appliesTo','effective','expires','propagate','resolution','relations'],
              'changes':['requester','changeReason','changeImpact','changeCost','changeDays','changeApprover']}
        pages={name:[intro] for name in docs}
        for r in b['items']:
            scope=r.get('deliveryScope','포함')
            title='## '+r['id']+' v'+str(r['version'])+' · '+scope+' · '+r['title']
            summary.append(title)
            if scope!='포함':
                summary.append(r.get('scopeReason',''))
                continue
            summary.extend([r['flow'],r['expected']])
            if kind=='customer':continue
            z.writestr('features/'+r['id']+'.md',intro+'\n\n'+markdown(r))
            for name,keys in docs.items():
                spec={k:r.get(k) or '미기재' for k in keys}
                if name=='qa':
                    spec['cases']=[dict(id=s['id'],given=s['given'],when=s['when'],then=s['then']) for s in r.get('scenarios',[])] or [dict(id=r['id']+'-01',when=r['flow'],then=r['expected'])]
                pages[name].extend([title,'\n'.join('    '+line for line in dump(spec).splitlines())])
        z.writestr('index.md','\n\n'.join(summary))
        if kind=='build':
            for name,page in pages.items():z.writestr(name+'.md','\n\n'.join(page))
            z.writestr('trace.json',dump([dict(source=p['name'],key=p['key'],start=p['start'],end=p['end'],targets=b['ledger']['entries'][p['key']]['targets']) for p in b['parts']]))
            z.writestr('baseline.json',dump({k:v for k,v in b.items() if k not in ('parts','ledger','items','approval','project')}))
    return h.send(out.getvalue(),kind='application/zip',headers={'Content-Disposition':'attachment; filename="'+b['id']+'-'+kind+'.zip"'})


def impacts(items,project_version=None):
    """Find stale consumers without rewriting approved or historical records."""
    from collections import defaultdict, deque
    rows={r['id']:r for r in items}
    downstream=defaultdict(list)
    reasons={}
    for key,r in rows.items():
        if project_version is not None and r.get('schemaVersion')==2 and r.get('projectSnapshot',{}).get('version')!=project_version:
            reasons[key]='공통 기준 변경'
        for e in r.get('relations',[]):
            if e['status']!='확인' or e['type'] in ('관련','충돌'):continue
            dep=e['requirementId']
            downstream[dep].append(key)
            target=rows.get(dep)
            if not target or e.get('targetVersion')!=target['version']:
                reasons[key]=('참조 누락' if not target else f"{target['title']} v{e.get('targetVersion',0)} → v{target['version']}")
    queue=deque(reasons)
    while queue:
        key=queue.popleft()
        for child in downstream[key]:
            if child not in reasons:
                reasons[child]='간접 영향 · '+rows[key]['title']
                queue.append(child)
    return reasons

