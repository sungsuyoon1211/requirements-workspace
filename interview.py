"""Keep the public requirement snapshot separate from private interview history."""
import hashlib
import json
import re

def citations(result, previous, sources, transmitted):
    originals={s['id']:s for s in sources}
    prior={(e['sourceId'],e['quote']) for e in (previous or {}).get('evidence',[])}
    verified=[]
    for entry in result['evidence']:
        key,quote=entry['sourceId'],entry['quote']
        doc=originals.get(key)
        if not doc or not quote.strip() or quote not in doc['text']:
            continue
        part=next((p for p in transmitted if p['id']==key and quote in p['text']),None)
        if not part and (key,quote) not in prior:
            continue
        start=part.get('start',0)+part['text'].index(quote) if part else doc['text'].index(quote)
        verified.append(dict(**entry,name=doc['name'],start=start,end=start+len(quote),
                             digest=hashlib.sha256(quote.encode()).hexdigest()))
    result['evidence']=[dict(sourceId=e['sourceId'],quote=e['quote']) for e in verified]
    return verified

def attach(store,item,old,ref,user,Problem):
    links=dict((old or {}).get('guideLinks',{}))
    if ref is not None:
        if not isinstance(ref,dict) or not re.fullmatch('CHAT-[A-F0-9]{12}',str(ref.get('id'))):
            raise Problem('대화 연결 정보를 확인해 주세요.')
        path=store.archive()/'projects'/item['projectId']/'guide/sessions'/(ref['id']+'.json')
        if not path.exists(): raise Problem('대화를 찾을 수 없습니다.',404)
        session=json.loads(path.read_text(encoding='utf-8'))
        if session['owner']!=user['username'] or session['projectId']!=item['projectId']:
            raise Problem('본인의 대화만 연결할 수 있습니다.',403)
        if not session.get('result') or session['version']!=ref.get('version') or session.get('continuedTo'):
            raise Problem('대화가 변경되었습니다. 최신 대화에서 다시 검토하세요.',409)
        root=session.get('rootSessionId') or session['id']
        target=session.get('baseRequirement',{}).get('id')
        if target and target!=(old or {}).get('id'):
            raise Problem('대화의 대상 요건을 확인하세요.',409)
        if root not in links and any(root in req.get('guideLinks',{}) and req['id']!=(old or {}).get('id')
                                     for req in store.list(item['projectId'])):
            raise Problem('이미 등록한 대화입니다. 새로고침 후 다시 검토하세요.',409)
        last=(session.get('turns') or [{}])[-1]
        links[root]=dict(id=session['id'],turn=session['version'],level=session.get('level','MIDIUN'),
            version=(old or {}).get('version',0)+1,model=session.get('model',''),
            draft={k:v for k,v in session['result']['draft'].items() if item.get(k)==v},citations=last.get('citations',[]))
    if links: item['guideLinks']=links

def private_draft(root,user,key,h,body,lock,atomic_json,Problem):
    path=root/'drafts'/hashlib.sha256(user['username'].encode()).hexdigest()/(key+'.json')
    with lock:
        if h.command=='PUT':
            value=body.get('value')
            if value is not None and not isinstance(value,dict): raise Problem('임시 입력 형식을 확인하세요.')
            if value is None: path.unlink(missing_ok=True)
            else:
                path.parent.mkdir(parents=True,exist_ok=True)
                atomic_json(path,value)
        elif h.command!='GET': raise Problem('지원하지 않는 요청입니다.',405)
        value=json.loads(path.read_text(encoding='utf-8')) if path.exists() else None
    return h.send({'value':value})
