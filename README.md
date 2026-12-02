# HookRelay

웹훅 재시도·중복 처리·실패 보관과 RAG 운영 안내를 제공하는 로컬 CLI 개발 도구입니다.

## 빠른 실행

Node.js 24 이상이 필요하며 v26.13.0으로 시험했습니다. 외부 npm 의존성은 없습니다.

```powershell
npm run demo
npm test
```

Windows에서 start.cmd를 실행하면 시연 후 HTML 보고서를 엽니다. [실행 결과 보고서](evidence/report.html), [실제 실행 JSON](evidence/demo.json), [시험 로그](evidence/tests.txt)를 포함했습니다. CLI 사용법은 node cli.mjs로 확인합니다.

## 문서 6종

[문서 목록](docs/index.html) · [요구사항분석서](docs/01-requirements-analysis.md) · [요구사항명세서](docs/02-requirements-specification.md) · [개발일정표](docs/03-development-schedule.md) · [데이터정의서와 ERD](docs/04-data-dictionary.md) · [순서도](docs/05-flowchart.md) · [포트폴리오](docs/06-portfolio.md)

각 문서는 편집용 Markdown과 브라우저용 HTML로 제공합니다. 요구사항분석서에는 개요와 목차가 있습니다. npm run docs로 HTML과 ERD·순서도를 다시 생성합니다.

## RAG

한국어 bigram BM25로 상태 또는 오류 관련 가이드를 검색합니다. 기본은 검색 원문(source-only)입니다. 로컬 Ollama와 설치된 모델이 있으면 환경변수 OLLAMA_MODEL을 지정해 생성 경로를 사용합니다. 모델 가중치는 포함하지 않으며 새 모델을 자동 다운로드하지 않습니다.

```powershell
$env:OLLAMA_MODEL='kanana2:3b'
node cli.mjs ask 1 "관련 오류를 어떻게 확인하나요?"
```

근거 없으면 기권, 연결·응답·인용 검사 실패는 원문으로 전환합니다. 유효 인용이 있어도 문장 사실 일치를 보장하지 않습니다. 이 프로젝트에서 실제 모델 생성 품질 평가는 수행하지 않았습니다. SpecGuard의 검색·호출 코드를 재사용하고 업무별 가이드와 프롬프트를 변경했습니다.

## 구현 범위와 정직한 기록

전송 대상은 로컬 127.0.0.1 HTTP뿐입니다. 실제 HTTP와 가상 예약 시계를 사용한 시연이며 자동 daemon이나 외부 전송 서비스가 아닙니다. work/receiver에는 HOOK_SECRET 16자 이상이 필요합니다. 수신 데모의 업무 효과는 receipt 저장이며 외부 업무까지 정확히 한 번 처리한다고 보장하지 않습니다.

가상 데이터로 시험한 로컬 CLI 시제품입니다. 인증·다중 사용자·부하·운영 배포는 검증하지 않았습니다. 코드와 문서는 사용자 요청에 따라 Codex가 작성·시험했습니다. 사용자의 직접 기여나 실운영 성과를 임의로 주장하지 않습니다. 기술과 요구의 상세 범위는 문서에 있습니다.

## 참고

- https://nodejs.org/api/sqlite.html
- https://docs.ollama.com/api/generate
- https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks

가이드의 권고 문장은 자체 작성이며 참고 문서의 직접 인용이 아닙니다.
