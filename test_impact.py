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

