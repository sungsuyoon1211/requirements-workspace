"""Typed project graph compiled from reviewed requirement versions."""
import io
from datetime import date
import os
import secrets
import zipfile
from collections import defaultdict
from pathlib import Path

KINDS=('업무','요건','규칙')
PARENT={'상위 업무':'업무','상위 요건':'요건','상위 규칙':'규칙'}
RULES=('적용 규칙','예외 규칙')
TYPES=(*PARENT,*RULES,'선행 필요','관련','충돌')
UP=(*PARENT,*RULES)

def validate(rows,Problem):
    for source,r in rows.items():
        kind=r.get('nodeType','요건')
        if kind not in KINDS: raise Problem('업무, 요건, 규칙 중에서 선택하세요.')
        for e in r.get('relations',[]):
            t=e['type']
            if t not in TYPES: raise Problem('관계 유형을 확인하세요.')
            if e['status']!='확인': continue
            dest=rows.get(e['requirementId'])
            if not dest: raise Problem('같은 프로젝트의 항목만 연결하세요.')
            expected=PARENT.get(t,'규칙' if t in RULES else None)
            if expected and dest.get('nodeType','요건')!=expected:
                raise Problem(f"{r['title']}의 {t} 대상은 {expected} 유형이어야 합니다.")
            if t in ('상위 요건','상위 규칙') and kind!=expected:
                raise Problem('요건과 규칙의 세부 분류는 같은 유형끼리 연결하세요.')
            if t in (*UP,'충돌') and not e['reason'].strip():
                raise Problem('상하관계와 규칙, 충돌에는 근거를 남겨 주세요.')
    for group in (UP,('선행 필요',)):
        done=set()
        for root in rows:
            stack=[(root,False)];active=set()
            while stack:
                key,exit_node=stack.pop()
                if exit_node:
                    active.remove(key);done.add(key);continue
                if key in done: continue
                if key in active: raise Problem('상하관계·규칙 또는 선행 관계가 순환합니다.')
                active.add(key);stack.append((key,True))
                stack.extend((e['requirementId'],False) for e in rows[key].get('relations',[])
                             if e['status']=='확인' and e['type'] in group)

def graph(items):
    today=date.today().isoformat()
    nodes={r['id']:dict(id=r['id'],title=r['title'],kind=r.get('nodeType','요건'),version=r['version'],
           metadata={k:r.get(k,'') for k in ('category','appliesTo','rank','propagate','effective','expires','authority','clause','lifecycle','resolution')},validity=[],status=r['status'],links=[],incoming=[],paths=[],issues=[]) for r in items}
    for r in items:
        node=nodes[r['id']]
        if r.get('lifecycle')=='폐기':node['validity'].append('폐기된 기준')
        if r.get('effective','')>today:node['validity'].append('시행 전')
        if r.get('expires') and r['expires']<today:node['validity'].append('효력 만료')
        node['issues'].extend(node['validity'])
        for e in r.get('relations',[]):
            target=nodes.get(e['requirementId'])
            if e['status']!='확인':
                node['issues'].append('미검토 제안 · '+e['type']);continue
            if not target:
                node['issues'].append('연결 대상 누락');continue
            link=dict(edgeId=e.get('id',''),sourceId=node['id'],sourceVersion=node['version'],type=e['type'],reason=e['reason'],version=e.get('targetVersion',0))
            node['links'].append(dict(link,id=target['id']))
            target['incoming'].append(dict(link,id=node['id']))
            if link['version']!=target['version']: node['issues'].append('변경된 기준 · '+target['title'])
            if e['type']=='충돌':
                for a,b in ((node,target),(target,node)): a['issues'].append('충돌 검토 · '+b['title'])
    for key,node in nodes.items():
        if not node['links'] and not node['incoming']: node['issues'].append('연결 없는 항목')
        seen=set()
        todo=[(key,[],False)]
        while todo:
            current,path,exception=todo.pop()
            for e in nodes[current]['links']:
                if e['type'] not in UP: continue
                dest=e['id'];excluded=exception or e['type']=='예외 규칙'
                if path and e['type'] in RULES:
                    mode=nodes[dest]['metadata']['propagate']
                    if mode=='직접만' or (not mode and any(step['type']=='상위 업무' for step in path)):continue
                if (dest,excluded) in seen or dest==key: continue
                seen.add((dest,excluded));steps=path+[e]
                node['paths'].append(dict(id=dest,exception=excluded,steps=steps))
                if (dest,not excluded) in seen: node['issues'].append('적용과 예외가 겹침 · '+nodes[dest]['title'])
                todo.append((dest,steps,excluded))
    for key,node in nodes.items():
        rules=[p for p in node['paths'] if nodes[p['id']]['kind']=='규칙']
        node['rules']=sorted(rules,key=lambda p:int(nodes[p['id']]['metadata']['rank'] or '999999'))
        for p in node['paths']:
            target=nodes[p['id']]
            if target['validity'] or any(x.startswith('변경된 기준') for x in target['issues']):
                node['issues'].append('상위 변경 또는 효력 재검토 · '+target['title'])
    return nodes

def enrich(items):
    nodes=graph(items)
    for r in items:
        n=nodes[r['id']]
        r['wiki']={'checks':n['issues'],'upstream':[dict(id=p['id'],title=nodes[p['id']]['title'],
            kind=nodes[p['id']]['kind'],exception=p['exception'],path=[e['type'] for e in p['steps']]) for p in n['paths']],
            'backlinks':n['incoming']}

def compile_pages(store,pid):
    items=store.list(pid);nodes=graph(items)
    def ref(key):
        return '['+nodes[key]['title'].replace(']','）')+']('+key+'.md)'
    pages={};index=['# 업무 위키'];log=[];checks=['# 점검할 항목']
    for kind in KINDS:
        index+=['','## '+kind]
        for n in nodes.values():
            if n['kind']==kind:index.append('- '+ref(n['id'])+' · '+n['status'])
    for r in items:
        key=r['id'];n=nodes[key]
        lines=['# '+r['title'],f"{key} · {n['kind']} · v{n['version']} · {n['status']}",'[목차](index.md)']
        lines.extend(k+' · '+v for k,v in n['metadata'].items() if v)
        for field in ('need','flow','expected','policyDetail','source'):
            if r.get(field):lines.append(r[field])
        lines+=['## 상위 업무와 규칙 경로']
        for path in n['paths']:
            lines.append(' → '.join(e['type']+' '+ref(e['id'])+' ('+e['reason']+')' for e in path['steps']))
        for label,edges in [('직접 연결',n['links']),('이 항목을 참조하는 문서',n['incoming'])]:
            lines.append('## '+label)
            lines.extend(e['type']+' · '+ref(e['id'])+' · '+e['reason'] for e in edges)
        lines+=['## 결정과 근거']
        lines.extend(d['question']+' → '+(d['answer'] or '미정')+' · '+d['evidence'] for d in r.get('decisions',[]))
        for link in r.get('guideLinks',{}).values():
            lines.extend(c['sourceId']+' · '+c['quote'] for c in link['citations'])
        checks.extend('- '+ref(key)+' · '+issue for issue in n['issues'])
        pages[key+'.md']='\n\n'.join(lines)
        for folder in store.versions(key):
            import project_model
            old=project_model.snapshot(folder/'requirement.json')
            log.append(f"{old['updatedAt']} · {ref(key)} v{old['version']} · {old['updatedBy']} · {old.get('changeReason') or old['title']}")
    pages.update({'index.md':'\n'.join(index+['','[변경 기록](log.md) · [점검 목록](lint.md)']),
                  'log.md':'# 변경 기록\n\n'+'\n\n'.join(sorted(log,reverse=True)),'lint.md':'\n'.join(checks)})
    import delivery
    ids=delivery.manifest(delivery.folder(store,pid))
    label='작업본 · 최근 발행 '+(ids[-1] if ids else '없음')
    pages={name:label+'\n\n'+value for name,value in pages.items()}
    root=store.archive()/'projects'/pid/'wiki'
    root.mkdir(exist_ok=True,parents=True)
    for name,content in pages.items():
        file=root/name
        if file.exists() and file.read_text(encoding='utf8')==content:continue
        tmp=root/('.'+secrets.token_hex(8))
        tmp.write_text(content,encoding='utf8')
        os.replace(tmp,file)
    return nodes,pages

def route(h,store,pid,download):
    with store.lock: nodes,pages=compile_pages(store,pid)
    if not download:return h.send({'nodes':nodes,'pages':pages})
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        for name,content in pages.items():z.writestr(name,content)
    return h.send(out.getvalue(),kind='application/zip',headers={'Content-Disposition':f'attachment; filename="{pid}-wiki.zip"'})
