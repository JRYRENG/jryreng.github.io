const fs=require('node:fs'),http=require('node:http'),path=require('node:path')
const dir=path.resolve(__dirname,'../dist')
const mime={html:'text/html',js:'text/javascript',css:'text/css',webp:'image/webp',png:'image/png',txt:'text/plain'}
const port=Number(process.env.PORT||4173)
http.createServer((req,res)=>{
 let file=req.url.split('?')[0].slice(1)||'index.html'
 if(!/^[\w.-]+$/.test(file)||!fs.statSync(path.join(dir,file),{throwIfNoEntry:false})?.isFile()){res.writeHead(404);return res.end()}
 res.setHeader('Content-Type',mime[file.split('.').pop()]||'application/octet-stream')
 res.setHeader('Cache-Control','no-store')
 fs.createReadStream(path.join(dir,file)).pipe(res)
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port))
