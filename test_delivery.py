import unittest
import test_system as system
import io,zipfile,urllib.request
from unittest.mock import patch

class Delivery(unittest.TestCase):
    setUp=system.SystemTest.setUp
    tearDown=system.SystemTest.tearDown
    req=system.SystemTest.req
    make_project_requirement=system.SystemTest.make_project_requirement

    def init(self):
        self.p,self.r=self.make_project_requirement()
        self.r.update(source='고객 회의록',status='확정')
        self.url='/projects/'+self.p['id']+'/delivery'
        self.change=dict(changeReason='수정',changeApprover='고객',changeImpact='주문')
        self.approval=dict(customer='책임자',approvedOn='2025-01-01',proof='회의록 A')

    def publish(self,expect=201,**args):
        return self.req(self.url+'/publish','POST',dict(self.approval,token=self.req(self.url)['token'],**args),expect)

    def test_freeze(self):
        self.init()
        a=self.req('/requirements','POST',self.r,201)
        self.publish()
        self.req('/requirements/'+a['id'],'PUT',dict(a,status='검토',expected='미승인',**self.change))
        self.publish(400)
        self.assertEqual(self.req(self.url+'/B1')['items'][0]['version'],1)
        self.req(self.url+'/B1','POST',{},405)

    def test_retest(self):
        self.init()
        v=dict(status='통과',actual='통과',tester='QA',date='2025-01-01',evidence='QA1')
        a=self.req('/requirements','POST',dict(self.r,status='완료',verification=v),201)
        changed=dict(a,expected='변경',**self.change)
        self.req('/requirements/'+a['id'],'PUT',changed,400)
        b=self.req('/requirements/'+a['id'],'PUT',dict(changed,status='검토'))
        self.assertEqual(b['verification']['status'],'미실시')

    def test_indirect(self):
        self.init()
        def create(name,parent=None):
            links=[] if not parent else [dict(type='상위 요건',requirementId=parent['id'],status='확인',reason='고객')]
            return self.req('/requirements','POST',dict(self.r,title=name,relations=links),201)
        a=create('상위');b=create('중간',a);c=create('하위',b)
        self.publish()
        self.req('/requirements/'+a['id'],'PUT',dict(a,expected='수정',**self.change))
        self.assertIn(c['id'],self.req(self.url)['issues'])
        self.publish(400)

    def test_intake(self):
        self.init()
        r=self.req('/requirements','POST',self.r,201)
        self.req('/projects/'+self.p['id']+'/guide/sources','POST',dict(name='회의록',text='변경 요청'),201)
        self.publish(400)
        p=self.req(self.url)['parts'][0]
        x=dict(key=p['key'],state='채택',targets=[r['id']],reason='고객 요청')
        self.req(self.url+'/ledger','POST',dict(version=0,entries=[x]))
        self.req(self.url+'/ledger','POST',dict(version=0,entries=[]),409)
        self.publish()
        self.assertEqual(self.req(self.url+'/B1')['ledger']['entries'][p['key']]['targets'],[r['id']])

    def test_rules(self):
        self.init()
        rule=self.req('/requirements','POST',dict(self.r,nodeType='규칙',category='규정',authority='고객사',clause='제3조',effective='2020-01-01',expires='2021-01-01',rank='1',appliesTo='모두',propagate='직접만'),201)
        def add(t,target,title):
            return self.req('/requirements','POST',dict(self.r,title=title,relations=[dict(type=t,status='확인',reason='고객',requirementId=target['id'])]),201)
        parent=add('적용 규칙',rule,'중간')
        child=add('상위 요건',parent,'하위')
        nodes=self.req('/projects/'+self.p['id']+'/wiki')['nodes']
        self.assertTrue(nodes[parent['id']]['rules'])
        self.assertFalse(nodes[child['id']]['rules'])
        self.assertIn('효력 만료',self.req(self.url)['issues'][rule['id']])
        self.publish(400)

    def test_conflict(self):
        self.init()
        r=self.req('/requirements','POST',self.r,201)
        self.req('/requirements','POST',dict(self.r,title='반대',relations=[dict(type='충돌',status='확인',reason='모순',requirementId=r['id'])]),201)
        self.publish(400)

    def test_quality(self):
        self.init()
        self.req('/requirements','POST',dict(self.r,source='',expected='빠르고 편리하게'),201)
        self.publish(400)

    def test_tracking(self):
        self.init()
        r=self.req('/requirements','POST',dict(self.r,screenRef='A01'),201)
        self.publish()
        link=self.url+'/B1/tracking'
        record=dict(id=r['id'],progress='구현 완료',result='통과',version=0)
        self.req(link,'POST',record,400)
        record.update(commit='https://github.com/org/repo/commit/abc1234',build='12',tester='Kim',env='stage',evidence='QA12')
        self.req(link,'POST',record)
        self.req(link,'POST',record,409)
        self.req(link,'POST',dict(record,version=1,build='13'),400)
        self.assertEqual(self.req(link)['entries'][r['id']]['build'],'12')
        for kind in ('build','customer'):
            req=urllib.request.Request(self.base+'/api'+self.url+'/B1/'+kind,headers={'Cookie':self.cookie})
            with urllib.request.urlopen(req) as res,zipfile.ZipFile(io.BytesIO(res.read())) as z:
                if kind=='customer':
                    self.assertEqual(z.namelist(),['index.md'])
                    self.assertNotIn('회의록',z.read('index.md').decode())
                else:
                    self.assertIn('A01',z.read('screens.md').decode())
                    self.assertIn(r['id'],z.read('qa.md').decode())
        self.publish()
        self.assertFalse(self.req(self.url+'/B2/tracking')['entries'])
        files=self.req('/backups')['files']
        latest=next(f for f in files if f.endswith('-latest.zip'))
        from pathlib import Path
        copy=Path(self.req('/backups','POST',dict(restore=latest))['copy'])
        self.assertTrue(list(copy.rglob('B2.json')))

    def test_trash_restore(self):
        self.init()
        r=self.req('/requirements','POST',self.r,201)
        self.publish()
        url='/projects/'+self.p['id']
        p=self.req('/catalog')[0]
        self.req(url+'/trash','POST',dict(p,name='오류'),400)
        self.req(url+'/trash','POST',p)
        self.assertFalse(self.req('/catalog'))
        self.assertFalse(self.req('/requirements'))
        self.req(url+'/requirements',expect=404)
        self.req(self.url+'/B1',expect=404)
        self.req('/requirements/'+r['id']+'/history',expect=404)
        self.req('/requirements','POST',self.r,400)
        self.req('/requirements/'+r['id'],'PUT',r,404)
        trash=self.req('/projects/trash')[0]
        self.req(url+'/restore','POST',trash)
        self.req(url+'/trash','POST',p,409)
        self.assertEqual(self.req(self.url+'/B1')['items'][0]['id'],r['id'])
        self.req('/users','POST',dict(username='member',name='팀원',role='member',password='member-password-123'))
        self.req('/login','POST',dict(username='member',password='member-password-123'))
        self.req(url+'/trash','POST',self.req('/catalog')[0],403)
        self.req('/projects/trash',expect=403)

    def test_changed_parent_blocks_done(self):
        self.init()
        a=self.req('/requirements','POST',self.r,201)
        v=dict(status='통과',actual='확인',tester='QA',date='2025-01-01',evidence='QA1')
        def create(name,parent):
            links=[dict(type='상위 요건',requirementId=parent['id'],status='확인',reason='합의')]
            return self.req('/requirements','POST',dict(self.r,title=name,relations=links,status='완료',verification=v),201)
        b=create('중간',a);c=create('상세',b)
        self.publish()
        self.req('/requirements/'+a['id'],'PUT',dict(a,expected='새 문구',**self.change))
        url='/projects/'+self.p['id']+'/requirements'
        affected={r['id']:r['impact'] for r in self.req(url)}
        self.assertIn('v1 → v2',affected[b['id']])
        self.assertIn('간접 영향',affected[c['id']])
        self.req('/requirements/'+c['id'],'PUT',dict(c,**self.change),400)
        for row in [b,c]:
            row['relations'][0]['targetVersion']=2
            updated=self.req('/requirements/'+row['id'],'PUT',dict(row,status='확정',**self.change))
            self.assertTrue(updated['retest'])
            self.assertEqual(updated['verification']['status'],'미실시')
        self.assertFalse(any(r['impact'] for r in self.req(url)))
        self.publish()
        self.assertEqual({r['version'] for r in self.req(self.url+'/B1')['items']},{1})
        self.assertEqual({r['version'] for r in self.req(self.url+'/B2')['items']},{2})

    def test_approved_batch_preserves_baseline(self):
        self.init()
        v=dict(status='통과',actual='통과',tester='QA',date='2025-01-01',evidence='QA1')
        a=self.req('/requirements','POST',dict(self.r,status='완료',verification=v),201)
        b=self.req('/requirements','POST',dict(self.r,title='연관 요건',relations=[dict(type='선행 필요',requirementId=a['id'],status='확인',reason='합의')]),201)
        self.publish()
        path='/projects/'+self.p['id']+'/impact/'+a['id']
        with patch('ai_guide.status',return_value=dict(configured=False)):
            preview=self.req(path+'/preview','POST',dict(version=1,proposal='승인 후 취소'))
        self.req(path+'/approve','POST',dict(token=preview['approvalToken'],reason='고객 요청',selected=[dict(index=-1,field='expected',after='승인 후 취소')]))
        current=self.req('/requirements/'+a['id'])
        self.assertEqual(current['verification']['status'],'미실시')
        self.assertFalse(current['signoff'])
        self.assertIn(b['id'],self.req(self.url)['issues'])
        self.assertEqual({r['version'] for r in self.req(self.url+'/B1')['items']},{1})
        self.publish(400)
