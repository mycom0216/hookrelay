PRAGMA foreign_keys=ON;
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS jobs(
 id INTEGER PRIMARY KEY, event_key TEXT NOT NULL UNIQUE, target TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)), payload_hash TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','inflight','retry','done','dead')),
 attempt INTEGER NOT NULL DEFAULT 0 CHECK(attempt>=0), max_attempts INTEGER NOT NULL CHECK(max_attempts BETWEEN 1 AND 10),
 generation INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL, lease_until INTEGER, owner TEXT,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
-- 재전송으로 시도 번호가 리셋되어도 세대 값으로 과거 시도와 나뉜다. 작업의 현재 상태와 시도 이력은 별개다.
CREATE TABLE IF NOT EXISTS attempts(
 id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id), generation INTEGER NOT NULL,
 number INTEGER NOT NULL, status INTEGER, outcome TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(job_id,generation,number)
);
-- 운영 지원 답변은 작업과 연결해 저장하지만 큐 상태를 바꾸는 입력으로 사용하지 않는다.
CREATE TABLE IF NOT EXISTS advice(
 id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id), question TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('generated','source-only','abstained')), result_json TEXT NOT NULL CHECK(json_valid(result_json)), created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_due ON jobs(state,due_at);
CREATE INDEX IF NOT EXISTS idx_advice_job ON advice(job_id);
