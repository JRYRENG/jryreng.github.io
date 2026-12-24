// Serialize the live layout before batching. No browser, user data or GPU required.
const fs=require('node:fs'),esbuild=require('esbuild')
const read=file=>fs.readFileSync(file,'utf8')
const source=read('studio.js')
const clip=(a,b)=>{
 const i=source.indexOf(a),j=source.indexOf(b,i+1)
 if(i<0||j<0)throw Error('Check export boundaries near '+a)
 return source.slice(i,j)
}
const library=read('dist/study.js').match(/const data=\[[\s\S]*?\]\](?=\s*let active)/)
if(!library)throw Error('Update disc metadata import')
const program=[
 clip('import * as T','const renderer='),
 "const renderer={shadowMap:{}}",
 "const {createCanvas,loadImage}=require('@napi-rs/canvas')",
 "const document={createElement:()=>createCanvas(1,1)},localStorage={getItem:()=>null},$=()=>createCanvas(16,16)",
 library[0],
 clip('const S=new','const sheet=new'),
 "const sheet=await loadImage('dist/close.webp')",
 clip('function filmLabel','function batch('),
 read('art/export.js')
].join('\n')
fs.mkdirSync('build',{recursive:true})
const imports=program.match(/^import .*$/gm).join('\n')
esbuild.buildSync({stdin:{contents:imports+'\n;(async()=>{\n'+program.replace(/^import .*$/gm,'')+'\n})().catch(e=>{console.error(e);process.exitCode=1})',resolveDir:process.cwd()},bundle:true,platform:'node',external:['@napi-rs/canvas'],outfile:'build/stage.cjs'})
require('../build/stage.cjs')
