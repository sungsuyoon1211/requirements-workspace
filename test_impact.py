import unittest
from unittest.mock import patch
import test_system as system
import ai_guide
import impact_analysis

class Analysis(unittest.TestCase):
    setUp=system.SystemTest.setUp
    tearDown=system.SystemTest.tearDown
    req=system.SystemTest.req
    make_project_requirement=system.SystemTest.make_project_requirement

    def setup_items(self):
        self.p,r=self.make_project_requirement()
        r.update(source='공유 금지 근거',title='배송 전 취소',expected='즉시 취소')
        a=self.req('/requirements','POST',r,201)
        self.b=self.req('/requirements','POST',dict(r,title='환불 접수',expected='취소 시 환불 접수'),201)
        self.a=self.req('/requirements/'+a['id'],'PUT',dict(a,expected='팀장 승인 후 취소'))
        self.url='/projects/'+self.p['id']+'/impact'
        self.one=self.url+'/'+a['id']
        self.proposal=dict(peer=self.b['id'],direction='후보→현재',type='선행 필요',risk='높음',quote='팀장 승인',peerQuote='환불 접수',
                           reason='취소를 기다리는 환불',impact='환불 시점 변경',check='승인 전 환불 차단')

    def test_compare(self):
        self.setup_items()
        other=self.req('/projects','POST',dict(name='다른 프로젝트',defaultOwner='admin'),201)
        row=self.req('/requirements','POST',dict(self.a,projectId=other['id'],title='외부'),201)
        self.req(self.url+'/'+row['id'],'POST',dict(version=1),404)
        result=dict(suggestions=[dict(self.proposal,peer=row['id']),dict(self.proposal,quote='가짜 근거'),self.proposal])
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',return_value=result) as call:
            value=self.req(self.one,'POST',dict(version=2))
            context=call.call_args.args[2]
            self.assertEqual(context['before']['expected'],'즉시 취소')
            self.assertNotIn('공유 금지 근거',str(context))
            self.assertEqual(list(context['peers']),[self.b['id']])
            self.assertEqual(value['rejected'],2)
            self.assertEqual(value['suggestions'][0]['source'],self.b['id'])
            self.req(self.one,'POST',dict(version=2))
            self.assertEqual(call.call_count,1)
        self.assertEqual(self.req('/requirements/'+self.b['id'])['relations'],[])
        self.req('/requirements/'+self.b['id'],'PUT',dict(self.b,title='새 제목'))
        self.assertTrue(self.req(self.url)[0]['stale'])
        self.req(self.one,'POST',dict(version=1),409)

    def test_fallback(self):
        self.setup_items()
        with patch.object(ai_guide,'status',return_value=dict(configured=False)):
            value=self.req(self.one,'POST',dict(version=2))
            self.assertFalse(value['suggestions'][0]['ai'])
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'config',return_value=dict(provider='claude')),patch.object(ai_guide.local_ai,'invoke',side_effect=system.app.Problem('실패')):
            value=self.req(self.one,'POST',dict(version=2,refresh=True))
            self.assertEqual(value['failed'],1)
            self.assertEqual(value['aiCount'],0)

    def test_changed_during_analysis(self):
        self.setup_items()
        def change(*args,**kwargs):
            self.req('/requirements/'+self.b['id'],'PUT',dict(self.b,title='새 제목'))
            return dict(suggestions=[self.proposal])
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',side_effect=change):
            self.req(self.one,'POST',dict(version=2),409)
        self.assertFalse(self.req(self.url))

    def test_batches(self):
        groups=list(impact_analysis.batches({i:{'title':'요건'} for i in range(43)}))
        self.assertEqual(sum(map(len,groups)),43)
        self.assertGreater(len(groups),1)


    def test_preview_read_only(self):
        self.setup_items()
        url=self.one+'/preview'
        proposal=dict(version=2,proposal='팀장 승인 후 24시간 대기')
        before=self.req('/requirements')
        s=dict(peer=self.b['id'],field='expected',quote='환불 접수',change='24시간 대기',
               impact='환불 지연',revision='24시간 뒤 환불',check='23시간 뒤 차단',risk='높음')
        raw=dict(suggestions=[dict(s,peer='REQ-111111111111'),dict(s,change='가짜'),dict(s,quote='없는 원문'),s])
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',return_value=raw) as call:
            result=self.req(url,'POST',proposal)
            self.assertEqual(result['suggestions'],[s])
            self.assertEqual(result['rejected'],3)
            self.assertEqual(call.call_args.args[2]['proposal'],proposal['proposal'])
            self.assertNotIn('공유 금지 근거',str(call.call_args.args[2]))
            self.req(url,'POST',dict(proposal,version=1),409)
            self.req(url,'POST',dict(proposal,proposal=' '),400)
        self.assertEqual(before,self.req('/requirements'))
        self.assertFalse(self.req(self.url))
        self.req('/users','POST',dict(username='viewer',name='조회',role='member',password='member-password-123'))
        self.req('/projects/'+self.p['id'],'PUT',dict(self.p,roles=dict(viewer='view')))
        self.req('/login','POST',dict(username='viewer',password='member-password-123'))
        self.req(url,'POST',proposal,403)

    def test_preview_changed_during_call(self):
        self.setup_items()
        def change(*args,**kwargs):
            self.req('/requirements/'+self.b['id'],'PUT',dict(self.b,title='변경'))
            return dict(suggestions=[])
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',side_effect=change):
            self.req(self.one+'/preview','POST',dict(version=2,proposal='승인 절차 추가'),409)
        self.assertFalse(self.req(self.url))


    def batch_plan(self):
        self.setup_items()
        self.c=self.req('/requirements','POST',dict(self.b,title='재고 복구'),201)
        edits=[dict(peer=x['id'],field='expected',quote='환불 접수',change='24시간',impact='지연',
                    revision='24시간 후 접수',check='대기 확인',risk='높음') for x in (self.b,self.c)]
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',return_value=dict(suggestions=edits)):
            data=self.req(self.one+'/preview','POST',dict(version=2,proposal='24시간 후 취소'))
        self.assertEqual(data['choices'][0]['after'],'취소 시 24시간 후 접수')
        self.approve=self.one+'/approve'
        self.body=dict(token=data['approvalToken'],reason='QA 변경 승인',
            selected=[dict(index=-1,field='expected',after='24시간 후 취소'),dict(index=0,after='취소 시 24시간 후 환불')])

    def test_batch_history_and_selection(self):
        self.batch_plan()
        self.req(self.approve,'POST',dict(self.body,selected=[dict(index=99,after='x')]),400)
        self.req(self.approve,'POST',dict(self.body,selected=[]),400)
        event=self.req(self.approve,'POST',self.body)
        self.req(self.approve,'POST',self.body,409)
        self.assertEqual(event['versions'],{self.a['id']:[2,3],self.b['id']:[1,2]})
        rows={r['id']:r for r in self.req('/requirements')}
        self.assertEqual(rows[self.c['id']]['version'],1)
        self.assertEqual(rows[self.a['id']]['expected'],'24시간 후 취소')
        b=rows[self.b['id']]
        self.assertEqual(b['batchChange']['id'],event['id'])
        self.assertEqual(b['batchChange']['by'],'admin')
        self.assertEqual(b['status'],'검토')
        self.assertTrue(b['retest'])
        url='/requirements/'+self.b['id']
        self.assertEqual(self.req(url)['expected'],'취소 시 24시간 후 환불')
        self.req(url,'PUT',dict(b,title='수동 변경'))
        versions=self.req(url+'/history')
        self.assertEqual([x['version'] for x in versions],[3,2,1])
        edit=versions[1]['batchChange']['fields'][0]
        self.assertEqual(edit['before'],versions[2]['expected'])
        self.assertEqual(edit['after'],versions[1]['expected'])
        latest=next(n for n in self.req('/backups')['files'] if n.endswith('latest.zip'))
        restored=self.req('/backups','POST',dict(restore=latest))
        recovered=system.app.Store(system.Path(restored['copy']))
        self.assertEqual(recovered.get(b['id'],2)['batchChange']['id'],event['id'])

    def test_batch_failure_and_conflict(self):
        self.batch_plan()
        before=self.req('/requirements')
        with patch.object(system.app,'markdown',side_effect=['ok',OSError('disk full')]):
            self.req(self.approve,'POST',self.body,503)
        self.assertEqual(before,self.req('/requirements'))
        self.req('/requirements/'+self.c['id'],'PUT',dict(self.c,title='동시 수정'))
        self.req(self.approve,'POST',self.body,409)
        self.assertEqual(self.req('/requirements/'+self.a['id'])['version'],2)
        self.assertEqual(self.req('/requirements/'+self.b['id'])['version'],1)
        self.req('/users','POST',dict(username='member',name='일반',role='member',password='member-password-123'))
        self.req('/login','POST',dict(username='member',password='member-password-123'))
        self.req(self.approve,'POST',self.body,403)


    def restore_plan(self):
        self.batch_plan()
        event=self.req(self.approve,'POST',self.body)
        self.history='/projects/'+self.p['id']+'/batches'
        self.undo=self.history+'/'+event['id']+'/restore'
        self.versions={k:v[1] for k,v in event['versions'].items()}
        self.restoreBody=dict(reason='이전 조건 유지',versions=self.versions)
        return event

    def test_restore_whole_and_replay(self):
        event=self.restore_plan()
        self.assertEqual(len(self.req(self.history)[0]['items']),2)
        with patch.object(system.app,'markdown',side_effect=['ok',OSError('disk full')]):
            self.req(self.undo,'POST',self.restoreBody,503)
        self.assertEqual(len(self.req(self.history)),1)
        saved=self.req(self.undo,'POST',self.restoreBody)
        self.assertEqual(saved['restores'],event['id'])
        self.req(self.undo,'POST',self.restoreBody,409)
        for original in [self.a,self.b]:
            versions=self.req('/requirements/'+original['id']+'/history')
            self.assertEqual(versions[0]['expected'],original['expected'])
            self.assertEqual(versions[0]['status'],'검토')
            self.assertEqual(versions[0]['version'],original['version']+2)
            self.assertEqual(versions[0]['batchChange']['fields'][0]['before'],versions[1]['expected'])
        self.assertEqual(len(self.req(self.history)),2)

    def test_partial_restore(self):
        self.restore_plan()
        a,b=self.a['id'],self.b['id']
        self.req(self.undo,'POST',dict(reason='복원',versions={b:2}))
        self.assertEqual(self.req('/requirements/'+b)['expected'],self.b['expected'])
        current=self.req('/requirements/'+a)
        self.assertEqual(current['expected'],'24시간 후 취소')
        self.req('/requirements/'+a,'PUT',dict(current,title='이후 제목'))
        self.req(self.undo,'POST',dict(reason='복원',versions={a:4}))
        latest=self.req('/requirements/'+a)
        self.assertEqual(latest['title'],'이후 제목')
        self.assertEqual(latest['expected'],self.a['expected'])

    def test_restore_conflict_and_roles(self):
        self.restore_plan()
        a,b=self.a['id'],self.b['id']
        self.req(self.undo,'POST',dict(reason='복원',versions={self.c['id']:1}),400)
        self.req(self.undo,'POST',dict(reason='',versions=self.versions),400)
        current=self.req('/requirements/'+a)
        self.req('/requirements/'+a,'PUT',dict(current,expected='추가 변경'))
        self.versions[a]=4
        self.req(self.undo,'POST',self.restoreBody,409)
        self.assertEqual(self.req('/requirements/'+b)['version'],2)
        self.req('/users','POST',dict(username='member',name='일반',role='member',password='member-password-123'))
        self.req('/login','POST',dict(username='member',password='member-password-123'))
        self.req(self.undo,'POST',dict(reason='복원',versions={b:2}),403)


    def restore_impact(self):
        self.restore_plan()
        self.c=self.req('/requirements/'+self.c['id'],'PUT',dict(self.c,expected='취소 24시간 후 재고 복구'))
        self.review=self.undo.replace('/restore','/preview')
        suggestion=dict(source=self.a['id'],peer=self.c['id'],field='expected',quote='취소 24시간 후 재고 복구',
            change=self.a['expected'],conflict='충돌',risk='높음',impact='시점 충돌',revision='취소 후 즉시 복구',check='승인 시점 검수')
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',return_value=dict(suggestions=[suggestion])) as model:
            data=self.req(self.review,'POST',self.restoreBody)
            self.assertIn(self.c['id'],model.call_args_list[0].args[2]['later'])
        self.assertEqual(data['suggestions'],[suggestion])
        self.assertEqual(data['later'][self.c['id']],1)
        self.assertEqual(len(data['choices']),1)
        self.assertEqual(len(self.req(self.history)),1)
        return dict(self.restoreBody,token=data['token'],edits=[dict(index=0,after='승인 즉시 재고 복구')])

    def test_combined_restore(self):
        body=self.restore_impact()
        self.req(self.undo,'POST',dict(body,edits=[dict(index=1,after='오류')]),400)
        self.req(self.undo,'POST',dict(body,versions={self.a['id']:3}),409)
        with patch.object(system.app,'markdown',side_effect=['ok','ok',OSError('disk full')]):
            self.req(self.undo,'POST',body,503)
        self.assertEqual(len(self.req(self.history)),1)
        saved=self.req(self.undo,'POST',body)
        self.assertEqual(saved['adjustedIds'],[self.c['id']])
        self.assertEqual(set(saved['restoreIds']),set(self.versions))
        for r in [self.a,self.b]:
            self.assertEqual(self.req('/requirements/'+r['id'])['expected'],r['expected'])
        c=self.req('/requirements/'+self.c['id'])
        self.assertEqual(c['expected'],'승인 즉시 재고 복구')
        self.assertEqual(c['batchChange']['id'],saved['id'])
        self.assertTrue(c['retest'])
        self.req(self.undo,'POST',body,409)

    def test_restore_retained_field(self):
        self.restore_plan()
        a=self.a['id']
        current=self.req('/requirements/'+a)
        self.req('/requirements/'+a,'PUT',dict(current,title='취소 대기 의무'))
        self.versions[a]=4
        suggestion=dict(source=a,peer=a,field='title',quote='취소 대기 의무',
            change=self.a['expected'],conflict='충돌',risk='높음',impact='시점 충돌',revision='즉시 취소',check='시점 검수')
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',return_value=dict(suggestions=[suggestion])):
            data=self.req(self.undo.replace('/restore','/preview'),'POST',self.restoreBody)
        self.assertEqual(data['suggestions'],[suggestion])
        self.assertFalse(data['choices'])

    def test_restore_stale_peer(self):
        body=self.restore_impact()
        self.req('/requirements/'+self.c['id'],'PUT',dict(self.c,title='후속 수정'))
        self.req(self.undo,'POST',body,409)
        self.assertEqual(len(self.req(self.history)),1)

    def test_restore_deselect(self):
        body=self.restore_impact()
        saved=self.req(self.undo,'POST',dict(body,edits=[]))
        self.assertFalse(saved['adjustedIds'])
        self.assertEqual(self.req('/requirements/'+self.c['id'])['version'],2)


    def conflict_plan(self,configured=True):
        self.restore_plan()
        a,b=self.a['id'],self.b['id']
        item=self.req('/requirements/'+a)
        self.req('/requirements/'+a,'PUT',dict(item,expected='본인 확인 후 취소'))
        self.versions[a]=4
        def respond(*args,**kwargs):
            if 'resolutions' not in args[2]:return dict(suggestions=[])
            field=args[2]['resolutions'][a]['fields'][0]
            self.assertEqual((field['previous'],field['current']),('팀장 승인 후 취소','본인 확인 후 취소'))
            return dict(suggestions=[dict(id=a,index=0,merged='팀장 승인과 본인 확인 후 취소',reason='두 승인 조건 보존',check='승인과 본인 확인 검증')])
        with patch.object(ai_guide,'status',return_value=dict(configured=configured)),patch.object(ai_guide,'call_model',side_effect=respond):
            data=self.req(self.undo.replace('/restore','/preview'),'POST',self.restoreBody)
        self.assertTrue(data['cards'][a]['conflict'])
        self.assertEqual(bool(data['cards'][a]['merge']),configured)
        return dict(self.restoreBody,token=data['token'],decisions={a:'merge',b:'keep'})

    def recheck(self,body,sequence=1,suggestions=None):
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',return_value=dict(suggestions=suggestions or [])) as model:
            result=self.req(self.undo.replace('/restore','/preview'),'POST',dict(body,sequence=sequence))
        body['receipt']=result['receipt']
        return result,model.call_args.args[2]

    def test_resolve_merge_and_keep(self):
        body=self.conflict_plan()
        a,b=self.a['id'],self.b['id']
        for bad in [{a:'merge'},{a:'keep',b:'keep'},{a:'restore',b:'merge'},{a:'other',b:'keep'}]:
            self.req(self.undo,'POST',dict(body,decisions=bad),400)
        self.req(self.undo,'POST',body,409)
        result,ctx=self.recheck(body)
        self.assertEqual(ctx['peers'][a]['expected'],'팀장 승인과 본인 확인 후 취소')
        self.assertNotIn(b,result['roots'])
        saved=self.req(self.undo,'POST',body)
        self.assertEqual((saved['mergeIds'],saved['keptIds'],saved['restoreIds']),([a],[b],[]))
        self.assertEqual(self.req('/requirements/'+b)['version'],2)
        item=self.req('/requirements/'+a)
        self.assertEqual(item['expected'],'팀장 승인과 본인 확인 후 취소')
        self.assertEqual(item['batchChange']['fields'][0]['before'],'본인 확인 후 취소')
        self.req(self.undo,'POST',body,409)

    def test_resolve_without_ai(self):
        body=self.conflict_plan(False)
        self.req(self.undo,'POST',body,400)
        body['decisions'][self.a['id']]='restore'
        with patch.object(ai_guide,'status',return_value=dict(configured=False)):
            result=self.req(self.undo.replace('/restore','/preview'),'POST',dict(body,sequence=1))
        self.assertEqual(result['aiCount'],0)
        body['receipt']=result['receipt']
        self.req(self.undo,'POST',body)
        self.assertEqual(self.req('/requirements/'+self.a['id'])['expected'],self.a['expected'])

    def test_resolve_peer_and_restore(self):
        body=self.restore_impact()
        a,b,c=self.a['id'],self.b['id'],self.c['id']
        body.update(decisions={a:'restore',b:'keep',c:'merge'})
        self.req(self.undo,'POST',body,409)
        body['edits']=[]
        suggestion=dict(source=a,peer=c,field='expected',quote='취소 후 즉시 복구',change=self.a['expected'],
                        conflict='충돌',risk='높음',impact='시점 충돌',revision='확인 후 복구',check='검수')
        result,ctx=self.recheck(body,1,[suggestion])
        self.assertEqual(result['clashes'],1)
        self.assertEqual(set(result['roots']),{a,c})
        self.assertEqual(ctx['peers'][c]['expected'],'취소 후 즉시 복구')
        self.assertEqual(ctx['peers'][b]['expected'],'취소 시 24시간 후 환불')
        self.assertEqual(ctx['final'][a]['expected'],self.a['expected'])
        self.assertEqual(len(self.req(self.history)),1)
        old=dict(body)
        other=dict(body,decisions={a:'keep',b:'restore',c:'keep'})
        self.req(self.undo,'POST',other,409)
        result,ctx=self.recheck(other,2)
        self.assertEqual(result['roots'],[b])
        self.assertFalse(result['suggestions'])
        self.req(self.undo,'POST',old,409)
        self.req(self.review,'POST',dict(old,sequence=1),409)
        self.recheck(body,3)
        saved=self.req(self.undo,'POST',body)
        self.assertEqual(saved['selectionReview']['clashes'],0)
        self.assertEqual((saved['restoreIds'],saved['keptIds'],saved['mergeIds']),([a],[b],[c]))
        self.assertEqual(self.req('/requirements/'+c)['expected'],'취소 후 즉시 복구')

    def test_combo_stale_version(self):
        body=self.restore_impact()
        body.update(decisions={k:'restore' for k in self.versions})
        body['decisions'][self.c['id']]='keep'
        body['edits']=[]
        result,_=self.recheck(body)
        self.assertTrue(result['receipt'])
        self.req('/requirements/'+self.c['id'],'PUT',dict(self.c,title='후속 수정'))
        self.req(self.undo,'POST',body,409)
        self.req(self.review,'POST',dict(body,sequence=2),409)
        self.assertEqual(len(self.req(self.history)),1)

    def test_combo_custom_edit_and_replay(self):
        self.restore_plan()
        a,b,c=self.a['id'],self.b['id'],self.c['id']
        self.review=self.undo.replace('/restore','/preview')
        item=self.req('/requirements/'+c)
        suggestion=dict(source=a,peer=c,field='expected',quote=item['expected'],
            change=self.a['expected'],conflict='검토',risk='중간',impact='재고 시점',revision='승인 직후 복구',check='복구 확인')
        with patch.object(ai_guide,'status',return_value=dict(configured=True)),patch.object(ai_guide,'call_model',return_value=dict(suggestions=[suggestion])):
            plan=self.req(self.review,'POST',self.restoreBody)
        body=dict(self.restoreBody,token=plan['token'],decisions={a:'restore',b:'keep'},
                  edits=[dict(index=0,after='팀장 승인 직후 재고 복구')])
        result,ctx=self.recheck(body)
        self.assertEqual(ctx['final'][c]['expected'],body['edits'][0]['after'])
        self.assertEqual(result['decisions'][c],'edit')
        self.req(self.undo,'POST',dict(body,edits=[dict(index=0,after='다른 문구')]),409)
        self.req(self.undo,'POST',dict(body,edits=[]),409)
        saved=self.req(self.undo,'POST',body)
        self.assertEqual(saved['adjustedIds'],[c])
        self.assertEqual(self.req('/requirements/'+c)['expected'],body['edits'][0]['after'])
