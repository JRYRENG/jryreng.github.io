import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const htmlPath=process.env.CUTLINE_HTML||fileURLToPath(new URL('../public/apps/cutline/index.html',import.meta.url));
const html=await readFile(htmlPath,'utf8');
const rooms=new Map();
const token=()=>randomBytes(24).toString('base64url');
const code=()=>Array.from(randomBytes(6),b=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b%32]).join('');
const send=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))};
const emit=(peer,data)=>{if(peer?.stream&&!peer.stream.destroyed){if(peer.stream.writableLength>128000){peer.stream.destroy();return}peer.stream.write('data: '+JSON.stringify(data)+'\n\n')}};
function close(room,id){if(!rooms.delete(id))return;for(const p of room.peers){emit(p,{kind:'closed'});p.stream?.end()}}
function createPeer(){return {token:token(),stream:null,last:Date.now()}}
async function body(req){let data='';for await(const chunk of req){data+=chunk;if(data.length>32000)throw Error('Too large')}return JSON.parse(data||'{}')}
const server=http.createServer(async(req,res)=>{
 try{
 const u=new URL(req.url,'http://local');const origin=req.headers.origin;
 if(origin&&origin!==process.env.ALLOWED_ORIGIN&&new URL(origin).host!==req.headers.host){send(res,403,{error:'Origin denied'});return}
 if(u.pathname==='/health'){send(res,200,{ok:true});return}
 if(u.pathname==='/'||u.pathname==='/apps/cutline/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html.replace('</head>','<meta name="cutline-relay" content="/api/cutline"></head>'));return}
 const p=u.pathname.split('/').filter(Boolean);if(p[0]!=='api'||p[1]!=='cutline'){send(res,404,{error:'Not found'});return}
 const action=p[2];if(action==='status'){send(res,200,{ok:true});return}
 if(req.method==='POST'&&action==='create'){if(rooms.size>=100){send(res,503,{error:'Rooms full'});return}let id;do{id=code()}while(rooms.has(id));const host=createPeer();rooms.set(id,{peers:[host],created:Date.now()});send(res,200,{room:id,token:host.token});return}
 if(req.method==='POST'&&action==='join'){const {room:id}=await body(req);const room=rooms.get(id);if(!room||room.peers.length!==1){send(res,404,{error:'Room unavailable or full'});return}const guest=createPeer();room.peers.push(guest);send(res,200,{room:id,token:guest.token});return}
 const id=p[3],room=rooms.get(id);const auth=req.headers.authorization?.replace(/^Bearer /,'')||u.searchParams.get('token');const peer=room?.peers.find(x=>x.token===auth);if(!peer){send(res,404,{error:'Room expired'});return}peer.last=Date.now();
 if(action==='events'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});res.write(': connected\n\n');peer.stream?.end();peer.stream=res;res.on('close',()=>{if(peer.stream===res)peer.stream=null});if(room.peers.length===2&&room.peers.every(x=>x.stream))for(const x of room.peers)emit(x,{kind:'open'});return}
 if(action==='send'&&req.method==='POST'){const now=Date.now();if(!peer.rateAt||now-peer.rateAt>1000){peer.rateAt=now;peer.rate=0}if(++peer.rate>100){send(res,429,{error:'Rate limited'});return}const msg=await body(req);const other=room.peers.find(x=>x!==peer);emit(other,{kind:'message',data:msg});send(res,200,{ok:true});return}
 if(action==='leave'&&req.method==='POST'){close(room,id);send(res,200,{ok:true});return}send(res,404,{error:'Unknown action'});
 }catch{if(!res.headersSent)send(res,400,{error:'Invalid request'});else res.end()}
});
setInterval(()=>{for(const [id,r] of rooms){if(r.peers.some(p=>!p.stream&&Date.now()-p.last>60000))close(r,id);else for(const p of r.peers)if(p.stream)p.stream.write(': heartbeat\n\n')}},15000).unref();
server.listen(Number(process.env.PORT)||8080,()=>console.log('CUTLINE room server listening'));
