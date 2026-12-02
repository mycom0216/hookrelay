import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash,randomUUID,createHmac,timingSafeEqual} from 'node:crypto';
export class RelayError extends Error{}
export const hash=s=>createHash('sha256').update(s).digest('hex');
export function targetUrl(value){
 let u;try{u=new URL(value);}catch{throw new RelayError('수신 URL 형식 오류');}
 if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.username||u.password||!u.port||u.hash)throw new RelayError('명시적 포트의 http://127.0.0.1 수신기만 지원합니다.');return u.href;
}
function secretCheck(secret){if(typeof secret!=='string'||secret.length<16)throw new RelayError('서명 secret은 16자 이상이어야 합니다.');}
export function sign(secret,id,timestamp,body){secretCheck(secret);return createHmac('sha256',secret).update(`${timestamp}.${id}.${body}`).digest('hex');}
export function verify(secret,id,timestamp,body,signature,now=Date.now()){
 if(typeof id!=='string'||!id||!/^\d+$/.test(String(timestamp))||Math.abs(now-Number(timestamp))>300000||typeof signature!=='string'||!/^[a-f0-9]{64}$/.test(signature))return false;
 return timingSafeEqual(Buffer.from(sign(secret,id,timestamp,body),'hex'),Buffer.from(signature,'hex'));
}
export function retryDelay(attempt,retryAfter){
 const exponential=Math.min(60000,1000*2**(attempt-1));
 const seconds=typeof retryAfter==='string'&&/^\d+$/.test(retryAfter)?Math.min(3600,Number(retryAfter)):0;
 return Math.max(exponential,seconds*1000);
}
export class Queue{
 constructor(file=':memory:'){if(file!==':memory:')mkdirSync(dirname(file),{recursive:true});this.db=new DatabaseSync(file);this.db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));}
 enqueue(eventKey,target,payload,{now=Date.now(),maxAttempts=3}={}){
  if(typeof eventKey!=='string'||!eventKey.trim()||eventKey.length>100)throw new RelayError('event key는 1~100자입니다.');
  target=targetUrl(target);if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new RelayError('payload는 JSON 객체여야 합니다.');
  const raw=JSON.stringify(payload);if(Buffer.byteLength(raw)>65536)throw new RelayError('payload는 64KiB 이하입니다.');
  if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>10)throw new RelayError('maxAttempts는 1~10입니다.');
  const payloadHash=hash(raw);this.db.exec('BEGIN IMMEDIATE');
  try{
   const old=this.db.prepare('SELECT * FROM jobs WHERE event_key=?').get(eventKey);
   if(old){if(old.payload_hash!==payloadHash||old.target!==target)throw new RelayError('같은 event key의 payload 또는 수신 URL이 다릅니다.');this.db.exec('COMMIT');return {...old,duplicate:true};}
   const id=Number(this.db.prepare('INSERT INTO jobs(event_key,target,payload,payload_hash,max_attempts,due_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(eventKey,target,raw,payloadHash,maxAttempts,now,now,now).lastInsertRowid);
   this.db.exec('COMMIT');return {...this.get(id),duplicate:false};
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 get(id){const row=this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id);if(!row)throw new RelayError('작업을 찾을 수 없습니다.');return row;}
 list(){return this.db.prepare('SELECT * FROM jobs ORDER BY id').all();}
 attempts(id){this.get(id);return this.db.prepare('SELECT * FROM attempts WHERE job_id=? ORDER BY id').all(id);}
 claim(now=Date.now()){
  this.db.exec('BEGIN IMMEDIATE');
  try{
   this.db.prepare("UPDATE jobs SET state=CASE WHEN attempt>=max_attempts THEN 'dead' ELSE 'retry' END,owner=NULL,lease_until=NULL,due_at=?,updated_at=? WHERE state='inflight' AND lease_until<=?").run(now,now,now);
   const row=this.db.prepare("SELECT * FROM jobs WHERE state IN ('ready','retry') AND due_at<=? AND attempt<max_attempts ORDER BY due_at,id LIMIT 1").get(now);
   if(!row){this.db.exec('COMMIT');return null;}
   const owner=randomUUID();this.db.prepare("UPDATE jobs SET state='inflight',attempt=attempt+1,owner=?,lease_until=?,updated_at=? WHERE id=?").run(owner,now+60000,now,row.id);
   this.db.exec('COMMIT');return this.get(row.id);
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 finish(job,{status=null,outcome='network-error',retryAfter=null},now=Date.now()){
  const success=status>=200&&status<300,transient=status===null||[408,425,429].includes(status)||status>=500&&status<=599;
  const state=success?'done':transient&&job.attempt<job.max_attempts?'retry':'dead';
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const result=this.db.prepare("UPDATE jobs SET state=?,due_at=?,lease_until=NULL,owner=NULL,updated_at=? WHERE id=? AND state='inflight' AND owner=? AND lease_until>?").run(state,now+retryDelay(job.attempt,retryAfter),now,job.id,job.owner,now);
   if(result.changes!==1)throw new RelayError('lease가 만료되었거나 다른 worker가 소유합니다.');
   this.db.prepare('INSERT INTO attempts(job_id,generation,number,status,outcome,created_at) VALUES(?,?,?,?,?,?)').run(job.id,job.generation,job.attempt,status,outcome,now);
   this.db.exec('COMMIT');return this.get(job.id);
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 redrive(id,now=Date.now()){
  const r=this.db.prepare("UPDATE jobs SET state='ready',attempt=0,generation=generation+1,due_at=?,updated_at=? WHERE id=? AND state='dead'").run(now,now,id);
  if(r.changes!==1)throw new RelayError('dead 작업만 수동 재전송할 수 있습니다.');return this.get(id);
 }
 saveAdvice(id,q,result,now=Date.now()){this.get(id);return this.db.prepare('INSERT INTO advice(job_id,question,mode,result_json,created_at) VALUES(?,?,?,?,?)').run(id,q,result.mode,JSON.stringify(result),now);}
 close(){this.db.close();}
}
export async function deliver(queue,{secret,now=Date.now(),timeout=2000,fetchImpl=fetch}={}){
 secretCheck(secret);if(!Number.isInteger(timeout)||timeout<1||timeout>30000)throw new RelayError('timeout은 1~30000ms입니다.');
 const job=queue.claim(now);if(!job)return null;const started=performance.now();
 const headers={'Content-Type':'application/json','X-Event-Key':job.event_key,'X-Relay-Timestamp':String(now),'X-Relay-Signature':sign(secret,job.event_key,now,job.payload)};
 let result;
 try{
  const r=await fetchImpl(targetUrl(job.target),{method:'POST',headers,body:job.payload,redirect:'manual',signal:AbortSignal.timeout(timeout)});
  result={status:r.status,outcome:r.status>=200&&r.status<300?'accepted':r.status>=300&&r.status<400?'redirect-rejected':'http-error',retryAfter:r.headers.get('retry-after')};
  await r.body?.cancel();
 }catch(e){result={status:null,outcome:e.name==='TimeoutError'?'timeout':'network-error'};}
 return queue.finish(job,result,now+Math.max(0,Math.floor(performance.now()-started)));
}
