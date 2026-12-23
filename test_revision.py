"""Regression tests for interview and review workflows, with isolated storage."""
import json
from unittest.mock import patch
import test_system as system

app=system.app
ai=app.ai_guide

class RevisionTests(system.unittest.TestCase):
    setUp=system.SystemTest.setUp
    tearDown=system.SystemTest.tearDown
    req=system.SystemTest.req
    make_project_requirement=system.SystemTest.make_project_requirement
    empty_delta=system.SystemTest.empty_delta

    def project(self):
        p,r=self.make_project_requirement()
        return '/projects/'+p['id']+'/guide/',r

    def result(self):
        return dict(message='차량 등록번호',choices=[],candidates=[],draft={k:'' for k in ai.FIELDS},
                    gaps=[],bdd=[],evidence=[])

    def test_citations_and_versioned_link(self):
        base,r=self.project()
        a=self.req(base+'sources','POST',dict(name='이전',text='이전 인용 원문'+'산'*1592),201)
        self.req(base+'sources','POST',dict(name='등록',text='차량 등록번호 '*30000),201)
        s=self.req(base+'sessions','POST',{},201)
        url=base+'sessions/'+s['id']
        result=self.result()
        result['draft']['expected']='첫 초안'
        result['evidence']=[dict(sourceId=a['id'],quote='이전 인용 원문')]
        delta=self.empty_delta()
        delta['evidence']['upsert']=[dict(index=-1,value=dict(sourceId=a['id'],quote='인용 원문'))]
        with patch.object(ai,'credentials',return_value=('mock','mock')),patch.object(ai,'call_model',side_effect=[result,delta]):
            self.req(url,'POST',dict(version=0,message='이전 인용 원문'))
            updated=self.req(url,'POST',dict(version=1,message='차량 등록번호'))
        self.assertEqual(updated['result']['evidence'],result['evidence'])
        self.assertEqual(len(updated['turns']),2)
        self.assertEqual(updated['turns'][0]['citations'][0]['start'],0)
        r['expected']='첫 초안'
        r['guideRef']=dict(id=s['id'],version=1)
        self.req('/requirements','POST',r,409)
        r['guideRef']['version']=2
        saved=self.req('/requirements','POST',r,201)
        self.assertIn('이전 인용 원문',app.markdown(saved))
        self.assertEqual(saved['guideLinks'][s['id']]['draft']['expected'],'첫 초안')
        self.assertEqual(self.req('/requirements/'+saved['id'],'PUT',dict(saved,expected='사람 수정'))['guideLinks'],saved['guideLinks'])

    def test_private_drafts(self):
        base,r=self.project()
        url=base+'drafts/new'
        self.req(url,'PUT',dict(value={'text':'긴 입력'}))
        self.assertEqual(self.req(url)['value']['text'],'긴 입력')
        self.req('/users','POST',dict(username='another',name='팀원',password='test-member-123',role='member'))
        self.req('/login','POST',dict(username='another',password='test-member-123'))
        self.assertIsNone(self.req(url)['value'])


    def test_quality_large_check_and_search(self):
        base,r=self.project()
        self.req('/requirements','POST',dict(r,status='확정',expected='미정'),400)
        r['expected']='가'*350000+'좁은검색어'
        self.assertTrue(self.req('/check','POST',r)['ready'])
        saved=self.req('/requirements','POST',r,201)
        from urllib.parse import quote
        rows=self.req('/projects/'+r['projectId']+'/requirements?q='+quote('좁은검색어'))
        self.assertEqual(rows[0]['id'],saved['id'])
        self.assertNotIn('expected',rows[0])

    def test_first_retry_and_related(self):
        base,r=self.project()
        self.req(base+'sources','POST',dict(name='긴 자료',text='자료'*50000),201)
        first=self.req(base+'sessions','POST',{},201)
        second=self.req(base+'sessions','POST',{},201)
        url=base+'sessions/'
        with patch.object(ai,'credentials',return_value=('mock','mock')),patch.object(ai,'call_model',side_effect=[self.result(),app.Problem('context length',502),self.result()]) as model:
            self.req(url+first['id'],'POST',dict(message='지난합의',version=0))
            item=self.req(url+second['id'],'POST',dict(message='참조',version=0,relatedSessions=[first['id']]))
            self.assertEqual(item['id'],second['id'])
            self.assertIn('지난합의',str(model.call_args.args[2]))
            self.assertEqual(model.call_count,3)
        with patch.object(ai,'credentials',return_value=('mock','mock')),patch.object(ai,'call_model',side_effect=app.Problem('context length',502)) as model:
            self.req(url+second['id'],'POST',dict(message='답'*40000,version=1),502)
            self.assertEqual(model.call_count,1)
        self.req(url+second['id'],'POST',dict(message='답',version=1,relatedSessions=['CHAT-012345678901']),403)

    def test_excerpt_original_offsets(self):
        base,r=self.project()
        source=self.req(base+'sources','POST',dict(name='원본',text='앞부분 선택구간 뒷부분'),201)
        s=self.req(base+'sessions','POST',{},201)
        result=self.result()
        result['evidence']=[dict(sourceId=source['id'],quote='선택구간')]
        with patch.object(ai,'credentials',return_value=('mock','mock')),patch.object(ai,'call_model',return_value=result) as model:
            value=self.req(base+'sessions/'+s['id'],'POST',dict(version=0,message='선택',excerpt=dict(id=source['id'],start=4,end=8)))
            self.assertEqual(value['turns'][0]['citations'][0]['start'],4)
            self.assertNotIn('앞부분',str(model.call_args.args[2]))


    def test_snapshot_restore_and_roles(self):
        base,r=self.project()
        self.req('/users','POST',dict(username='viewer',name='조회',role='member',password='member-password-123'))
        self.req('/users','POST',dict(username='blocked',name='제한',role='member',password='member-password-123'))
        p=self.req('/projects')[0]
        self.req('/projects/'+p['id'],'PUT',dict(p,roles=dict(viewer='view')))
        self.req(base+'sources','POST',dict(name='원문',text='원문 내용'),201)
        self.req(base+'sessions','POST',{},201)
        saved=self.req('/requirements','POST',r,201)
        f=next(name for name in self.req('/backups')['files'] if name.endswith('-daily.zip'))
        self.assertIn('daily',f)
        self.req('/requirements/'+saved['id'],'PUT',dict(saved,title='이후 변경'))
        copy=system.Path(self.req('/backups','POST',dict(restore=f))['copy'])
        restored=app.Store(copy)
        self.assertEqual(restored.get(saved['id'])['title'],r['title'])
        self.assertEqual(self.server.store.get(saved['id'])['title'],'이후 변경')
        self.assertTrue(list(restored.archive().glob('projects/*/guide/sessions/*.json')))
        self.assertTrue(list(restored.archive().glob('projects/*/guide/sources/*.json')))
        self.req('/login','POST',dict(username='viewer',password='member-password-123'))
        self.assertEqual(self.req('/catalog')[0]['myAccess'],'view')
        self.req('/requirements','POST',r,403)
        self.req('/backups',expect=403)
        self.req(base+'sessions','POST',{},403)
        self.req('/login','POST',dict(username='blocked',password='member-password-123'))
        self.assertEqual(self.req('/catalog'),[])
        self.assertEqual(self.req('/requirements'),[])
        self.req(base+'sources',expect=403)
        self.req('/requirements/'+saved['id']+'/history',expect=403)
        self.req('/projects/'+p['id']+'/export',expect=403)


    def test_rule_graph(self):
        base,r=self.project()
        def edge(x,t):
            return dict(requirementId=x['id'],type=t,status='확인',reason='회의록 A')
        rule=self.req('/requirements','POST',dict(r,title='승인',nodeType='규칙'),201)
        sub=self.req('/requirements','POST',dict(r,title='환불 승인',nodeType='규칙',relations=[edge(rule,'상위 규칙')]),201)
        self.req('/requirements/'+rule['id'],'PUT',dict(rule,relations=[edge(sub,'상위 규칙')]),400)
        self.req('/requirements/'+rule['id'],'PUT',dict(rule,nodeType='업무'),400)
        req=self.req('/requirements','POST',dict(r,relations=[edge(sub,'적용 규칙'),edge(rule,'예외 규칙')]),201)
        wiki=self.req('/projects/'+r['projectId']+'/wiki')
        node=wiki['nodes'][req['id']]
        self.assertEqual(len(node['paths']),3)
        self.assertTrue(any('겹침' in x for x in node['issues']))
        self.assertIn(req['id'],wiki['pages'][sub['id']+'.md'])
        self.assertIn('회의록 A',wiki['pages'][req['id']+'.md'])
