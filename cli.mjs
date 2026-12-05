import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Queue,deliver,sign} from './src/queue.mjs';
import {Receiver} from './src/receiver.mjs';
import {answer} from './src/rag.mjs';
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
// 명령 출력에 쓰는 결과를 사람이 읽는 정적 HTML로 만든다. 표시할 문자열은 마크업과 구분해서 이스케이프한다.
export function report(data,file){
 const rows=data.jobs.map(j=>`<tr><td>${j.id}</td><td>${esc(j.event_key)}</td><td>${esc(j.state)}</td><td>${j.attempt}</td><td>${esc(j.target)}</td></tr>`).join('');
 const attempts=data.attempts.map(a=>`<tr><td>${a.job_id}</td><td>${a.generation}</td><td>${a.number}</td><td>${a.status??'network'}</td><td>${esc(a.outcome)}</td></tr>`).join('');
 const html=`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HookRelay 실행 보고서</title><style>body{font:15px/1.8 Segoe UI,Malgun Gothic,sans-serif;background:#f0f5f7;color:#193447;margin:0}main{max-width:1100px;background:white;margin:28px auto;padding:36px;border-top:7px solid #067d75}h1{font-size:32px}h2{margin-top:30px}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border:1px solid #d2e0e7;padding:9px;text-align:left;overflow-wrap:anywhere}th{background:#eaf5f2}.tables{overflow-x:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f6f8;padding:18px}@media print{body{background:white}main{margin:0;padding:0}}</style><main><p>LOCAL WEBHOOK DELIVERY LAB</p><h1>HookRelay 실행 보고서</h1><p>${esc(data.description)} · ${esc(data.measuredAt)}</p><pre>${esc(JSON.stringify(data.summary,null,2))}</pre><h2>이벤트별 최종 상태</h2><div class="tables"><table><tr><th>ID</th><th>이벤트</th><th>상태</th><th>시도</th><th>로컬 수신 URL</th></tr>${rows}</table></div><h2>전송 시도 이력</h2><table><tr><th>작업</th><th>세대</th><th>시도</th><th>HTTP</th><th>결과</th></tr>${attempts}</table><h2>RAG 안내</h2><pre>${esc(JSON.stringify(data.advice,null,2))}</pre><p>가상 이벤트와 합성 장애를 사용하는 로컬 시연입니다. 네트워크는 실제 HTTP이며 due_at 진행은 가상 시계입니다. 처리량·운영 가용성 측정이 아닙니다.</p></main></html>`;
 writeFileSync(file,html);
}
// 실패/중복 등 여러 상황을 로컬 수신기에 연결한다. 예제 실행은 실제 외부 서비스로 웹훅을 발송하지 않는다.
export async function demo(){
 mkdirSync(new URL('./evidence/',import.meta.url),{recursive:true});
 const q=new Queue(),secret='local-demo-secret-only-2026';let now=Date.now();const receiver=new Receiver({secret,now:()=>now});
 try{
  const url=await receiver.start();
  for(const [key,path] of [['ok','/ok'],['flaky','/flaky'],['dead','/always-fail'],['reject','/reject'],['rate','/rate-limit'],['redirect','/redirect']])q.enqueue(key,url+path,{event:'demo.created',id:key},{now});
  const duplicate=q.enqueue('ok',url+'/ok',{event:'demo.created',id:'ok'},{now}).duplicate;
  let processed=0;
  while(processed<30){const pending=q.list().filter(x=>['ready','retry'].includes(x.state));if(!pending.length)break;now=Math.max(now,Math.min(...pending.map(x=>x.due_at)));const r=await deliver(q,{secret,now});if(r)processed++;}
  const body=JSON.stringify({event:'tampered'});const invalid=await fetch(url+'/ok',{method:'POST',headers:{'Content-Type':'application/json','X-Event-Key':'tampered','X-Relay-Timestamp':String(now),'X-Relay-Signature':'0'.repeat(64)},body});const invalidStatus=invalid.status;await invalid.body.cancel();
  const first=q.get(1);const replay=await fetch(url+'/ok',{method:'POST',headers:{'Content-Type':'application/json','X-Event-Key':first.event_key,'X-Relay-Timestamp':String(now),'X-Relay-Signature':sign(secret,first.event_key,now,first.payload)},body:first.payload});const replayStatus=replay.status;await replay.body.cancel();
  const dead=q.list().find(x=>x.state==='dead');const advice=await answer({rule:dead.state,jobId:dead.id},'실패 보관 최대 시도 횟수 원인 확인 수동 재전송',{model:process.env.OLLAMA_MODEL||''});q.saveAdvice(dead.id,'실패 보관 최대 시도 횟수 원인 확인 수동 재전송',advice,now);
  const jobs=q.list(),attempts=jobs.flatMap(j=>q.attempts(j.id));const result={measuredAt:new Date().toISOString(),node:process.version,description:'자체 작성 이벤트 6개, 실제 로컬 HTTP와 가상 예약 시계',summary:{jobs:jobs.length,done:jobs.filter(j=>j.state==='done').length,dead:jobs.filter(j=>j.state==='dead').length,attempts:attempts.length,receipts:receiver.receipts().length,duplicateEnqueue:duplicate,invalidSignatureStatus:invalidStatus,replayStatus,ragMode:advice.mode},jobs,attempts,receipts:receiver.receipts(),advice};
  writeFileSync(new URL('./evidence/demo.json',import.meta.url),JSON.stringify(result,null,2));report(result,new URL('./evidence/report.html',import.meta.url));console.log(JSON.stringify(result.summary,null,2));return result;
 }finally{await receiver.close();q.close();}
}
// 사용자 명령을 큐나 리포트 동작에 연결한다. 핵심 상태 전이 규칙은 Queue에 두어 테스트에서 CLI 없이도 확인한다.
async function main(){
 const [command,...args]=process.argv.slice(2);
 if(command==='demo')return demo();
 if(command==='receiver'){
  const receiver=new Receiver({secret:process.env.HOOK_SECRET,file:process.env.RECEIVER_DB||'data/receiver.sqlite'});const url=await receiver.start(Number(args[0]||3221));console.log(url);for(const s of ['SIGINT','SIGTERM'])process.on(s,()=>receiver.close().then(()=>process.exit(0)));return;
 }
 if(!['enqueue','work','list','attempts','redrive','ask'].includes(command)){console.log('HookRelay\nnode cli.mjs demo\nnode cli.mjs receiver [port]\nnode cli.mjs enqueue EVENT_KEY http://127.0.0.1:3221/ok payload.json\nnode cli.mjs work\nnode cli.mjs list\nnode cli.mjs attempts ID\nnode cli.mjs redrive ID\nnode cli.mjs ask ID "질문"\n실제 work/receiver에는 HOOK_SECRET 16자 이상 필요.');return;}
 const q=new Queue(process.env.HOOKRELAY_DB||'data/hookrelay.sqlite');try{
  let result;if(command==='enqueue')result=q.enqueue(args[0],args[1],JSON.parse(readFileSync(args[2],'utf8')));
  if(command==='list')result=q.list();if(command==='attempts')result=q.attempts(Number(args[0]));if(command==='redrive')result=q.redrive(Number(args[0]));
  if(command==='work')result=await deliver(q,{secret:process.env.HOOK_SECRET});
  if(command==='ask'){const job=q.get(Number(args[0])),question=args.slice(1).join(' ');result=await answer({rule:job.state,jobId:job.id},question);q.saveAdvice(job.id,question,result);}
  console.log(JSON.stringify(result,null,2));
 }finally{q.close();}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(e.message);process.exitCode=1;});
