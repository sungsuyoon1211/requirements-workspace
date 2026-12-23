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

