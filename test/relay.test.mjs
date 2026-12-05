import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Queue,deliver,sign,verify,retryDelay,targetUrl} from '../src/queue.mjs';
import {Receiver} from '../src/receiver.mjs';
import {answer} from '../src/rag.mjs';
import {demo} from '../cli.mjs';
const secret='test-secret-16-characters',url='http://127.0.0.1:3221/ok';
function fixture(){const q=new Queue();q.enqueue('a',url,{id:1},{now:1000});return q;}
test('중복 등록과 다른 payload 충돌',()=>{const q=fixture();try{assert.equal(q.enqueue('a',url,{id:1}).duplicate,true);assert.throws(()=>q.enqueue('a',url,{id:2}),/같은/);assert.equal(q.list().length,1);}finally{q.close();}});
test('외부 URL과 우회 URL 거절',()=>{for(const u of ['https://example.com','http://localhost:3221/','http://127.0.0.1.evil:80/','http://u:p@127.0.0.1:3210/'])assert.throws(()=>targetUrl(u));});
test('payload와 최대 시도 입력 검사',()=>{const q=new Queue();try{for(const p of [null,[],{x:'x'.repeat(65536)}])assert.throws(()=>q.enqueue('a',url,p));assert.throws(()=>q.enqueue('a',url,{}, {maxAttempts:0}));}finally{q.close();}});
test('due_at 이전 claim 방지',()=>{const q=fixture();try{assert.equal(q.claim(999),null);assert.equal(q.claim(1000).attempt,1);assert.equal(q.claim(1001),null);}finally{q.close();}});
test('2xx 완료와 시도 이력 저장',()=>{const q=fixture();try{const j=q.claim(1000);assert.equal(q.finish(j,{status:204,outcome:'accepted'},1001).state,'done');assert.equal(q.attempts(j.id).length,1);}finally{q.close();}});
test('503 지수 지연 재시도',()=>{const q=fixture();try{const j=q.claim(1000),r=q.finish(j,{status:503,outcome:'http-error'},1000);assert.equal(r.state,'retry');assert.equal(r.due_at,2000);assert.equal(q.claim(1999),null);}finally{q.close();}});
test('400과 302는 실패 보관',()=>{for(const status of [400,401,422,302]){const q=fixture();try{assert.equal(q.finish(q.claim(1000),{status},1000).state,'dead');}finally{q.close();}}});
test('최대 3회 시도 후 실패 보관',()=>{const q=fixture();try{for(const now of [1000,2000,4000])q.finish(q.claim(now),{status:503},now);assert.equal(q.get(1).state,'dead');assert.equal(q.get(1).attempt,3);}finally{q.close();}});
test('Retry-After 초 값과 1시간 상한',()=>{assert.equal(retryDelay(1,'4'),4000);assert.equal(retryDelay(1,'99999'),3600000);assert.equal(retryDelay(2,'Wed, 21 Oct 2015'),2000);});
// 시간을 실제로 기다리지 않고 임대 만료 앞뒤를 고정 시각으로 전달해 경합 시 소유권을 검사한다.
test('lease 회수와 이전 worker 완료 거절',()=>{const q=fixture();try{const old=q.claim(1000),next=q.claim(61000);assert.equal(next.attempt,2);assert.notEqual(next.owner,old.owner);assert.throws(()=>q.finish(old,{status:200},61001),/lease/);q.finish(next,{status:200},61001);assert.equal(q.get(1).state,'done');}finally{q.close();}});
test('최종 시도의 lease 만료는 실패 보관',()=>{const q=new Queue();try{q.enqueue('a',url,{},{now:0,maxAttempts:1});q.claim(0);assert.equal(q.claim(60000),null);assert.equal(q.get(1).state,'dead');}finally{q.close();}});
test('redrive 세대 증가와 이력 보존',()=>{const q=fixture();try{q.finish(q.claim(1000),{status:422},1000);const r=q.redrive(1,2000);assert.equal(r.generation,1);assert.equal(r.attempt,0);q.finish(q.claim(2000),{status:200},2000);assert.equal(q.attempts(1).length,2);assert.throws(()=>q.redrive(1));}finally{q.close();}});
test('본문·key·시각 서명 변조 거절',()=>{const s=sign(secret,'a',1000,'{}');assert.ok(verify(secret,'a',1000,'{}',s,1000));assert.equal(verify(secret,'b',1000,'{}',s,1000),false);assert.equal(verify(secret,'a',1000,'{"x":1}',s,1000),false);assert.equal(verify(secret,'a',1000,'{}',s,301001),false);assert.equal(verify(secret,'a',1000,'{}','x',1000),false);});
test('같은 DB 두 연결의 중복 claim 방지',()=>{const dir=mkdtempSync(join(tmpdir(),'hookrelay-'));const a=new Queue(join(dir,'test.db')),b=new Queue(join(dir,'test.db'));try{a.enqueue('a',url,{},{now:0});assert.ok(a.claim(0));assert.equal(b.claim(0),null);}finally{a.close();b.close();rmSync(dir,{recursive:true,force:true});}});
test('재시작 후 영속성',()=>{const dir=mkdtempSync(join(tmpdir(),'hookrelay-'));let q=new Queue(join(dir,'test.db'));try{q.enqueue('persist',url,{});q.close();q=new Queue(join(dir,'test.db'));assert.equal(q.get(1).event_key,'persist');}finally{q.close();rmSync(dir,{recursive:true,force:true});}});
test('전송 예외 재시도',async()=>{const q=fixture();try{const r=await deliver(q,{secret,now:1000,fetchImpl:async()=>{throw Error('network');}});assert.equal(r.state,'retry');assert.equal(q.attempts(1)[0].status,null);}finally{q.close();}});
test('secret 부족 시 claim 방지',async()=>{const q=fixture();try{await assert.rejects(deliver(q,{secret:'x',now:1000}));assert.equal(q.get(1).attempt,0);}finally{q.close();}});
test('RAG 원문과 범위 밖 질문',async()=>{const a=await answer({rule:'dead'},'최대 시도 횟수 원인 확인 수동 재전송',{model:''});assert.equal(a.mode,'source-only');assert.equal(a.sources[0].id,'G02');assert.equal((await answer({rule:'dead'},'목성 위성 공전주기',{model:''})).mode,'abstained');});
test('모의 RAG 인용 검사',async()=>{for(const [id,mode] of [['G02','generated'],['G99','source-only']]){const r=await answer({rule:'dead'},'실패 보관 원인 확인 재전송',{model:'mock',fetchImpl:async()=>({ok:true,json:async()=>({done:true,response:JSON.stringify({answer:'확인합니다.',citations:[id]})})})});assert.equal(r.mode,mode);}});
// 큐 단독 테스트와 달리 여기서는 로컬 수신 서버를 띄워 실제 요청/응답과 저장 결과를 함께 확인한다.
test('실제 로컬 HTTP 시나리오 6개와 재전송 중복 방지',async()=>{const r=await demo();assert.deepEqual(r.summary,{jobs:6,done:3,dead:3,attempts:11,receipts:3,duplicateEnqueue:true,invalidSignatureStatus:401,replayStatus:200,ragMode:'source-only'});});
test('수신기의 같은 key 다른 본문 충돌',async()=>{const r=new Receiver({secret});const target=await r.start();try{for(const [body,expected] of [['{"a":1}',200],['{"a":2}',409]]){const now=Date.now();const response=await fetch(target+'/ok',{method:'POST',headers:{'Content-Type':'application/json','X-Event-Key':'conflict','X-Relay-Timestamp':String(now),'X-Relay-Signature':sign(secret,'conflict',now,body)},body});assert.equal(response.status,expected);await response.body.cancel();}assert.equal(r.receipts().length,1);}finally{await r.close();}});

