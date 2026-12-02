# HookRelay 순서도

작성일 2026년 12월 2일 · 버전 1.0

## 개요

웹훅 재시도·중복 처리·실패 보관과 RAG 운영 안내를 제공하는 로컬 CLI 개발 도구의 처리 경로와 실패 분기를 설명한다.

## 전체 순서도

![서비스 순서도](assets/flow.svg)

## 처리 단계

1. 이벤트 key·payload·로컬 URL 입력
2. 동일 key 검사 → 같으면 기존 반환 / 다르면 거절
3. due_at 충족 작업 claim 및 60초 lease
4. HMAC 서명 → 실제 로컬 HTTP POST
5. 2xx → done / 일시 오류 → retry / 영구·한도 → dead
6. lease 만료는 다음 claim에서 회수
7. dead 수동 redrive → 세대 증가, ready
8. 상태별 RAG 검색 → 원문·생성·기권, 이력 저장

## RAG 분기

관련 근거가 없으면 abstained로 끝내고 모델을 호출하지 않는다. 모델이 미설정되었거나 연결·응답·인용 검증이 실패하면 source-only 원문을 반환한다. generated는 인용 ID를 검사한 생성 초안이다. RAG는 원본 데이터나 작업 상태를 자동 변경하지 않는다.
