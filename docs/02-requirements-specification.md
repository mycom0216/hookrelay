# HookRelay 요구사항명세서

작성일 2026년 12월 2일 · 버전 1.0

## 개요

로컬 CLI의 입력·상태 전이·실패 처리와 수용 기준을 정의한다. 구현 기준은 src/queue.mjs, receiver.mjs, rag.mjs 및 cli.mjs다.

| ID | 요구사항 | 수용 기준 |
| --- | --- | --- |
| FR01 | 이벤트 등록 | key 1~100자, JSON 객체 payload 64KiB 이하, 최대 시도 1~10 |
| FR02 | 멱등 등록 | 동일 key·직렬화 본문·URL이면 기존 작업 반환, 내용 다르면 거절 |
| FR03 | 작업 claim | due_at 이하 ready/retry 한 건, BEGIN IMMEDIATE로 lease 부여 |
| FR04 | 완료 저장 | 소유자와 유효 lease를 확인하고 상태·시도 이력 함께 저장 |
| FR05 | 재시도 | 네트워크, 408·425·429·5xx는 제한 횟수까지 재시도 |
| FR06 | 실패 보관 | 기타 비2xx·3xx 및 시도 한도 초과는 dead |
| FR07 | 수동 redrive | dead만 ready로 바꾸고 generation 증가, 기존 이력 보존 |
| FR08 | 서명 | timestamp.key.body의 HMAC-SHA256, 5분 범위 및 상수시간 비교 |
| FR09 | 중복 수신 | 동일 key·본문은 200, 다른 본문은 409, receipt는 1개 |
| FR10 | RAG | 상태별 원문 검색, 선택적 생성, 잘못된 인용 거절, 근거 없으면 기권 |
| FR11 | 저장 | 재시작 후 작업 보존, 외래키와 UNIQUE 제약 |
| FR12 | 보고서 | demo 결과 JSON과 HTML, 실제 측정 조건 명시 |

## 명령 계약

| 명령 | 입력과 결과 |
| --- | --- |
| demo | 임시 메모리 큐와 실제 HTTP 수신기로 가상 이벤트 6개 실행 |
| receiver [port] | 로컬 시연 수신기 실행, 기본 3221 |
| enqueue KEY URL payload.json | 큐 DB에 등록 |
| work | 기한이 된 한 건만 전송, 없으면 null |
| list / attempts ID | 작업 및 전송 이력 JSON |
| redrive ID | dead 작업의 수동 재전송 예약 |
| ask ID 질문 | 저장된 작업 상태에 대응하는 RAG 결과, advice 저장 |

work와 receiver는 환경변수 HOOK_SECRET 16자 이상이 필요하다. demo는 공개된 시연 전용 secret을 내부 사용하며 운영 키로 사용하면 안 된다. 기본 DB는 data/hookrelay.sqlite와 data/receiver.sqlite다.

## 재시도 및 중단 규칙

기본 최대 3회다. 지연은 1초부터 2배 증가하여 최대 60초다. Retry-After는 정수 초만 지원하고 최대 1시간으로 제한하여 기본 지연보다 큰 값을 사용한다. HTTP 날짜 형태는 해석하지 않는다. redirect는 따라가지 않는다. 전송 timeout 기본 2초, 설정 범위 1~30000ms다. lease 60초가 만료되면 다음 claim이 작업을 회수하며 이미 최대 횟수를 사용했으면 dead가 된다. 중단된 시도는 attempts 완료 이력에 없을 수 있으므로 job.attempt와 완료 이력 수는 다를 수 있다.

정확히 한 번 전송, 외부 업무 전체의 원자성, 자동 스케줄 실행을 보장하지 않는다. 수신 데모의 업무 효과는 receipt INSERT 하나다. 별도 결제·메일 전송과 receipt의 원자성은 구현하지 않았다.
