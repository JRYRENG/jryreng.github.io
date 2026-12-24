entry.visible=false;prints.forEach(f=>f())
const fs=require('fs')
const objects=[],mats={},shapes={}
for(const [key,node] of Object.entries({city,back,left,right,roof,entry,sill,rug,cat,floor,media,cabinet,crt,board,work,chair,desk,crate,billboard}))node.name=key==='billboard'?'JRYRENG':key
S.updateMatrixWorld()
const vs=video.getContext('2d');vs.fillStyle='#186895';vs.fillRect(0,0,960,600);vs.fillStyle='#c7f4ff';vs.font='bold 121px Arial';vs.textAlign='center';vs.fillText('BioLab',480,338)
const clean=a=>Array.from(a,x=>Number(x.toFixed(6)))
S.traverse(o=>{
 if(o.isPointLight){objects.push({light:o.intensity,c:o.color.toArray(),p:o.getWorldPosition(V()).toArray()});return}
 if(!o.isMesh||o.material===contact||o.material===bm)return
 const g=o.geometry,m=o.material
 if(!shapes[g.id])shapes[g.id]={p:clean(g.attributes.position.array),uv:g.attributes.uv?clean(g.attributes.uv.array):null,idx:g.index?Array.from(g.index.array):null}
 if(!mats[m.id]){
 const path=m.map?'build/paper'+m.id+'.png':null
 if(path)fs.writeFileSync(path,m.map.image.toBuffer('image/png'))
 mats[m.id]={path,r:m.roughness,c:m.color.toArray(),lit:!!m.isMeshBasicMaterial,style:m.isMeshStandardMaterial?m.customProgramCacheKey().slice(0,12):'',glow:m===posterInk}
 }
 let names=[],visible=true
 for(let p=o;p;p=p.parent){if(p.name)names.unshift(p.name);if(!p.visible)visible=false}
 objects.push({name:names.join(' • ')||'Studio',collection:names[0]||'Accessories',visible,g:g.id,m:m.id,matrix:clean(o.matrixWorld.elements)})
})
fs.writeFileSync('build/stage.json',JSON.stringify({objects,mats,shapes}))
