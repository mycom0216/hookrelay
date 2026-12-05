import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {verify,hash} from './queue.mjs';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
export class Receiver{
 constructor({secret,now=()=>Date.now(),file=':memory:'}={}){
  if(typeof secret!=='string'||secret.length<16)throw Error('16자 이상 secret 필요');
  this.secret=secret;this.now=now;if(file!==':memory:')mkdirSync(dirname(file),{recursive:true});this.db=new DatabaseSync(file);
  this.db.exec('CREATE TABLE IF NOT EXISTS receipts(event_key TEXT PRIMARY KEY,payload_hash TEXT NOT NULL,payload TEXT NOT NULL CHECK(json_valid(payload)),created_at INTEGER NOT NULL)');
  this.calls=new Map();this.server=http.createServer((req,res)=>this.handle(req,res).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end();}));
 }
 async handle(req,res){
  const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
  if(req.method!=='POST'||!['/ok','/flaky','/always-fail','/reject','/redirect','/rate-limit'].includes(req.url))return send(404,{error:'local demo route only'});
  if(req.headers['content-type']!=='application/json')return send(415,{error:'JSON required'});
  // 본문을 일단 모두 받고 크기를 확인하면 큰 요청이 메모리를 점유한다. 스트리밍으로 받은 바이트부터 제한한다.
  const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>65536)return send(413,{error:'too large'});chunks.push(c);}
  const body=Buffer.concat(chunks).toString('utf8'),key=req.headers['x-event-key'];
  // 서버는 승인된 원문을 기준으로 검증하므로 JSON의 구조 해석과 중복 확인에 앞서 서명을 점검한다.
  if(!verify(this.secret,key,req.headers['x-relay-timestamp'],body,req.headers['x-relay-signature'],this.now()))return send(401,{error:'signature or timestamp invalid'});
  let value;try{value=JSON.parse(body);}catch{return send(400,{error:'invalid JSON'});}if(!value||typeof value!=='object'||Array.isArray(value))return send(400,{error:'object required'});
  // 같은 이벤트 ID가 같은 내용일 때만 중복 성공으로 돌려준다. 내용이 달라졌다면 이미 처리한 효과와 구분해 충돌로 처리한다.
  const old=this.db.prepare('SELECT payload_hash FROM receipts WHERE event_key=?').get(key);
  if(old)return send(old.payload_hash===hash(body)?200:409,{duplicate:true});
  // 실패 경로는 로컬 데모의 고정 시나리오다. 네트워크 고장에 의존하지 않고 큐 상태 변화를 확인할 수 있다.
  const count=(this.calls.get(key)||0)+1;this.calls.set(key,count);
  if(req.url==='/always-fail'||req.url==='/flaky'&&count<=2)return send(503,{error:'synthetic failure'});
  if(req.url==='/reject')return send(422,{error:'synthetic permanent failure'});
  if(req.url==='/redirect'){res.writeHead(302,{Location:'http://127.0.0.1:1/never'});res.end();return;}
  if(req.url==='/rate-limit'&&count===1){res.writeHead(429,{'Retry-After':'4'});res.end();return;}
  // INSERT is the demo's entire business effect. Conflicting concurrent requests cannot create a second receipt.
  const r=this.db.prepare('INSERT OR IGNORE INTO receipts(event_key,payload_hash,payload,created_at) VALUES(?,?,?,?)').run(key,hash(body),body,this.now());
  if(!r.changes){const current=this.db.prepare('SELECT payload_hash FROM receipts WHERE event_key=?').get(key);return send(current.payload_hash===hash(body)?200:409,{duplicate:true});}
  send(200,{accepted:true});
 }
 async start(port=0){await new Promise((ok,no)=>{this.server.once('error',no);this.server.listen(port,'127.0.0.1',ok);});return 'http://127.0.0.1:'+this.server.address().port;}
 receipts(){return this.db.prepare('SELECT * FROM receipts ORDER BY event_key').all();}
 async close(){if(this.server.listening)await new Promise(ok=>this.server.close(ok));this.db.close();}
}
