# HookRelay 데이터정의서

작성일 2026년 12월 2일 · 버전 1.0

## 개요

HookRelay의 실제 SQLite 테이블과 관계를 정의한다. 아래 표는 src/schema.sql을 메모리 DB에 적용한 PRAGMA table_info 및 foreign_key_list 결과에서 생성한다.

## ERD 다이어그램

![물리 ERD](assets/erd.svg)

송신 DB의 jobs 1 대 attempts N, jobs 1 대 advice N 관계가 있다. 수신 DB의 receipts는 별도 데이터베이스이며 event_key로 논리적으로 연결하지만 두 DB 사이 외래키는 없다. key는 payload의 원본 JSON 직렬화 바이트 기준으로 비교하여 키 순서가 다르면 내용 충돌로 처리할 수 있다. 이는 DataSentinel의 정규화 비교와 다르다. secret은 DB에 저장하지 않는다.

job.attempt는 현재 generation의 claim 횟수, generation은 수동 redrive 횟수다. attempts의 job_id/generation/number는 UNIQUE다. created_at, updated_at, due_at, lease_until은 Unix epoch 밀리초 정수다. advice 결과에는 가이드와 답변이 JSON으로 저장된다.

기본 receiver의 호출 횟수 Map은 프로세스 재시작 시 초기화되는 합성 장애용 상태이며 실제 업무 데이터가 아니다. receipts는 file 옵션을 주면 영속 저장한다. CLI receiver는 영속 파일을 사용한다.

## 테이블 정의

### advice

| 열 | 타입 | NOT NULL | 키·참조 |
| --- | --- | --- | --- |
| id | INTEGER | N | PK 없음 |
| job_id | INTEGER | Y | jobs.id |
| question | TEXT | Y | 없음 |
| mode | TEXT | Y | 없음 |
| result_json | TEXT | Y | 없음 |
| created_at | INTEGER | Y | 없음 |

### attempts

| 列 | 型 | NOT NULL | KEY・参照 |
| --- | --- | --- | --- |
| id | INTEGER | N | PK 없음 |
| job_id | INTEGER | Y | jobs.id |
| generation | INTEGER | Y | 없음 |
| number | INTEGER | Y | 없음 |
| status | INTEGER | N | 없음 |
| outcome | TEXT | Y | 없음 |
| created_at | INTEGER | Y | 없음 |

### jobs

| 列 | 型 | NOT NULL | KEY・参照 |
| --- | --- | --- | --- |
| id | INTEGER | N | PK 없음 |
| event_key | TEXT | Y | 없음 |
| target | TEXT | Y | 없음 |
| payload | TEXT | Y | 없음 |
| payload_hash | TEXT | Y | 없음 |
| state | TEXT | Y | 없음 |
| attempt | INTEGER | Y | 없음 |
| max_attempts | INTEGER | Y | 없음 |
| generation | INTEGER | Y | 없음 |
| due_at | INTEGER | Y | 없음 |
| lease_until | INTEGER | N | 없음 |
| owner | TEXT | N | 없음 |
| created_at | INTEGER | Y | 없음 |
| updated_at | INTEGER | Y | 없음 |

### receipts

| 列 | 型 | NOT NULL | KEY・参照 |
| --- | --- | --- | --- |
| event_key | TEXT | N | PK 없음 |
| payload_hash | TEXT | Y | 없음 |
| payload | TEXT | Y | 없음 |
| created_at | INTEGER | Y | 없음 |

## 저장과 백업

서버·CLI worker를 종료한 뒤 data 폴더 전체를 복사한다. WAL 사용 중인 DB 파일만 복사하면 최신 데이터가 빠질 수 있다. 자동 백업·복구 훈련과 개인정보 보존 정책은 구현하지 않았다. 예제와 evidence에는 가상 데이터만 포함한다.
