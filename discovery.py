"""Interview prompts and traceable intake decisions for project source paragraphs."""
import re
import hashlib


PROFILES={
 '홈페이지':'사이트맵·원고 제공과 승인·다국어·반응형·문의 전환·접근성·검색 노출',
 '쇼핑몰':'재고 동시성·쿠폰 중복·결제 실패·부분 취소·정산·환불',
 '플랫폼':'역할별 권한·매칭 실패·신고·분쟁·정산 책임',
 '관리자 시스템':'권한 위임·일괄 변경·승인·감사 이력·복구',
 '웹서비스':'가입과 탈퇴·알림·인증 만료·서비스 성능·API 장애',
 '리뉴얼':'기존 URL과 리디렉션·데이터 이관·대조·중단·롤백'}
METHODS=[
 ('실제 경험','최근 문제가 발생한 한 건을 처음부터 설명해 주세요.'),
 ('원인 탐색','그때 일이 중단된 직접 원인은 무엇인가요? 답변에 따라 왜 그런지 더 확인하세요.'),
 ('달성 목표','사용자가 얻어야 하는 결과와 성공을 판단할 지표는 무엇인가요?'),
 ('업무 사건','누가 어떤 사건을 일으키면 다음 담당자와 상태는 어떻게 바뀌나요?'),
 ('사용자 여정','고객과 운영자가 각 단계에서 보는 화면과 빈 상태는 무엇인가요?'),
 ('예시와 반례','규칙이 적용되는 실제 사례와 예외 사례는 무엇인가요?'),
 ('검수','어떤 조건에서 무엇을 하면 어떤 결과가 보여야 하나요?'),
 ('우선순위','오픈일 필수, 권장, 선택, 이번 제외 중 어디에 해당하나요?'),
 ('합의 확인','결정자별 의견 차이와 미정 사항을 요약하고 고객에게 정정할 부분을 확인하세요.')]
def prompt(project):
    kind=project.get('siteType','홈페이지')
    return ('프로젝트 유형 '+kind+' · '+PROFILES[kind]+
        '\n인터뷰 순서에서 답한 내용은 건너뛰고 가장 중요한 한 가지를 묻는다. 첫 실제 경험은 자유 답변부터 받고 선택지로 유도하지 않는다. 해결책과 문제를 구분한다. '
        '역할별 의견 충돌은 결정자와 함께 gaps에 남기고 고객 확인 전 합의로 단정하지 않는다. '
        '해당하는 경우 콘텐츠 책임, 접근성, SEO, 오류, 데이터 보관, API, 운영·교육, 배포·복구도 확인한다.\n'+
        '\n'.join(k+' · '+q for k,q in METHODS))

def segments(store,pid):
    import project_model
    result=[]
    for path in sorted((store.archive()/'projects'/pid/'guide/sources').glob('SRC-*.json')):
        doc=project_model.snapshot(path)
        for m in re.finditer(r'[^\r\n]+',doc['text']):
            if not m.group().strip():continue
            digest=hashlib.sha256(m.group().encode()).hexdigest()[:12]
            result.append(dict(key=f"{doc['id']}-{m.start()}-{digest}",name=doc['name'],text=m.group(),start=m.start(),end=m.end()))
    return result

def register(body,parts,items,old,user,now,Problem):
    known={p['key'] for p in parts};ids={r['id'] for r in items}
    result={}
    for x in body['entries']:
        key=x['key']
        if key not in known or key in result:raise Problem('자료가 변경되었습니다. 다시 열어 주세요.',409)
        state=x['state']
        if state not in ['미분류','채택','중복','보류','제외','질문']:raise Problem('처리 상태 오류')
        if not isinstance(x['targets'],list) or not set(x['targets'])<=ids:raise Problem('현재 프로젝트의 요건을 연결하세요.')
        row={k:x.get(k,'').strip() for k in ('opinion','reason','owner','due')}
        if state in ['채택','중복'] and not x['targets']:raise Problem('채택과 중복에는 요건 연결이 필요합니다.')
        if state!='미분류' and not row['reason']:raise Problem('결정 또는 질문 근거가 필요합니다.')
        if state in ['보류','질문'] and not (row['owner'] and row['due']):raise Problem('담당자와 기한이 필요합니다.')
        result[key]=dict(row,state=state,targets=x['targets'])
    if known!=set(result):raise Problem('자료가 변경되었습니다. 다시 열어 주세요.',409)
    return dict(version=old['version']+1,entries=result,by=user['username'],at=now())
