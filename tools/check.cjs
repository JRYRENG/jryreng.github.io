const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const read=x=>fs.readFileSync(x,'utf8')
for(const name of fs.readdirSync('dist').filter(x=>x.endsWith('.js')))new vm.Script(read('dist/'+name),{filename:name})
const html=read('dist/index.html')
for(let [,p] of html.matchAll(/(?:src|href)=["']?([\w.-]+\.(?:js|css|webp|png))/g))assert(fs.existsSync('dist/'+p),p)
for(const p of ['close.webp','loft.webp','room.png',...[0,1,2,3].map(x=>'decor'+x+'.webp')])assert(fs.existsSync('dist/'+p),p)
const forms=require('../art/forms.json')
for(const name of ['Window seat','Varsity','Mouse','Ivy','Pine','Tail','Sneaker','Studio phones']){
 assert(forms[name]?.length,name)
 for(const [,color,pos,idx] of forms[name]){
  assert.equal(pos.length%3,0);assert.equal(idx.length%3,0)
  assert(idx.every(i=>i>=0&&i<pos.length/3))
 }
}
const library=read('dist/study.js')
for(const n of ['Ridge','Slime','Morph','Flux','Neuro','Green screen'])assert(library.includes("['"+n+"'"),n)
const built=require('esbuild').buildSync({entryPoints:['studio.js'],bundle:true,minify:true,write:false})
assert(Buffer.from(built.outputFiles[0].contents).equals(fs.readFileSync('dist/studio.min.js')),'Stale bundle. Run npm run build')
console.log('Passed asset, syntax, model index, disc inventory and bundle checks.')
