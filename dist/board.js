(()=>{
const dialog=document.createElement('dialog')
dialog.setAttribute('aria-label','Whiteboard')
dialog.innerHTML=`<div id="layers"><img id="reference" hidden alt=""><canvas id="drawing" aria-label="Draw here"></canvas></div><div id="tray">
<button data-ink="#202631" aria-label="Black marker" title="Black"></button>
<button data-ink="#155aba" aria-label="Blue marker" title="Blue"></button>
<button data-ink="#c72c39" aria-label="Red marker" title="Red"></button>
<button data-ink="erase">Eraser</button>
<button id="undo">Undo</button><button id="wipe">Clear</button><span id="saved" role="status"></span><button id="finish">Done</button></div>
<div id="refs"><input hidden type=file accept="image/png,image/jpeg,image/webp" id="file">
<button id="import">Import image</button><label for="alpha">Opacity</label><input id="alpha" type="range" min="0" max="100" value="40"><output id="pct"></output><button id="removeRef">Remove</button></div>
<div role="status" id="refStatus"></div>`
document.body.append(dialog)
const colors=dialog.querySelectorAll('[data-ink]'), key='biolab.whiteboard.v1', board=$('drawing'), mini=$('mini')
const ctx=board.getContext('2d'),thumb=mini.getContext('2d')
const ref=$('reference'),alpha=$('alpha'),refKey='biolab.reference',pic=$('file')
let ink,history=[],redo=[],current=null,id=null
board.width=mini.width=1400;board.height=mini.height=1350
try{history=JSON.parse(localStorage.getItem(key)||'[]')}catch{}
function select(b){
 ink=b.dataset.ink
 colors.forEach(c=>c.setAttribute('aria-pressed',c===b))
 board.style.cursor=ink==='erase'?'cell':'crosshair'
}
for(const c of colors){c.onclick=()=>select(c);c.style.setProperty('--color',c.dataset.ink)}
select(colors[0])
function line(color,a,b){
 ctx.globalCompositeOperation=color==='erase'?'destination-out':'source-over'
 ctx.lineWidth=color==='erase'?44:5
 ctx.lineCap='round';ctx.strokeStyle=color==='erase'?'black':color
 ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke()
}
function show(){
 ctx.clearRect(0,0,1400,1350)
 for(const s of history){
 if(s.clear){ctx.clearRect(0,0,1400,1350);continue}
 s.pts.forEach((p,i)=>line(s.ink,s.pts[i-1]||p,p))
 }
 thumbnail()
 $('undo').disabled=!history.length;$('wipe').disabled=!history.length||history.at(-1).clear===true
}
function thumbnail(){
 thumb.clearRect(0,0,1400,1350)
 if(!ref.hidden&&ref.naturalWidth){
  thumb.globalAlpha=alpha.value/100
  thumb.drawImage(ref,0,0,1400,1350)
  thumb.globalAlpha=1
 }
 thumb.drawImage(board,0,0)
}
function opacity(){
 ref.style.opacity=alpha.value/100
 $('pct').textContent=alpha.value+'%'
 $('removeRef').disabled=alpha.disabled=ref.hidden
 $('import').textContent=ref.hidden?'Import image':'Replace image'
 thumbnail()
}
function persist(){
 try{
  if(ref.hidden)localStorage.removeItem(refKey)
  else localStorage.setItem(refKey,ref.src)
  localStorage.setItem(refKey+'.alpha',alpha.value)
  $('refStatus').textContent=''
 }catch{
  try{localStorage.removeItem(refKey)}catch{}
  $('refStatus').textContent='Reference available for this session only.'
 }
}
alpha.oninput=opacity;alpha.onchange=persist
$('import').onclick=()=>pic.click()
$('removeRef').onclick=()=>{ref.hidden=true;ref.removeAttribute('src');opacity();persist()}
ref.onload=opacity
pic.onchange=async()=>{
 const f=pic.files[0];if(!f)return
 pic.value=''
 const src=URL.createObjectURL(f)
 try{
  const img=new Image();img.src=src;await img.decode()
  const flat=document.createElement('canvas');flat.width=1400;flat.height=1350
  const c=flat.getContext('2d'),scale=Math.min(1400/img.width,1350/img.height)
  const w=img.width*scale,h=img.height*scale
  c.drawImage(img,(1400-w)/2,(1350-h)/2,w,h)
  ref.src=flat.toDataURL('image/webp',.91);ref.hidden=false
  if(+alpha.value===0)alpha.value=40
  opacity();persist()
 }catch{$('refStatus').textContent='Unable to read image. Try PNG, JPEG or WebP.'}
 finally{URL.revokeObjectURL(src)}
}
try{
 const url=localStorage.getItem(refKey)
 if(url){alpha.value=localStorage.getItem(refKey+'.alpha')||40;ref.src=url;ref.hidden=false}
}catch{}
opacity()
function save(){
 show()
 try{localStorage.setItem(key,JSON.stringify(history));$('saved').textContent='Saved locally'}catch{$('saved').textContent='Session only'}
}
function point(e){
 const r=board.getBoundingClientRect()
 return [Math.round((e.clientX-r.left)*1400/r.width),Math.round((e.clientY-r.top)*1350/r.height)]
}
function move(e){
 if(!current||e.pointerId!==id)return
 const p=point(e)
 line(current.ink,current.pts.at(-1)||p,p);current.pts.push(p)
}
function end(){
 if(!current)return
 history.push(current);current=null;id=null;redo=[];save()
}
board.onpointerdown=e=>{
 if(id!==null||e.button!==0)return
 id=e.pointerId;board.setPointerCapture(id);current={ink,pts:[]};move(e)
}
board.onpointermove=move
board.onpointerup=e=>{if(e.pointerId===id){move(e);end()}}
board.onlostpointercapture=e=>{if(e.pointerId===id)end()}
$('undo').onclick=()=>{if(history.length){redo.push(history.pop());save()}}
$('wipe').onclick=()=>{history.push({clear:true});redo=[];save()}
$('wallBoard').onclick=()=>dialog.showModal()
$('finish').onclick=()=>dialog.close()
dialog.onclose=end
dialog.onkeydown=e=>{
 e.stopPropagation()
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
 e.preventDefault()
 if(e.shiftKey){if(redo.length){history.push(redo.pop());save()}}else $('undo').click()
 }
}
show()
})()
