;(()=>{
const icons={
World:'M3 10l9-7 9 7v10H3z M9 20v-7h6v7',
TV:'M4 6h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2M8 2l4 4 4-4M17 11h1m-1 4h1',
Closet:'M9 6a3 3 0 1 1 3 3v2L2 17v2h20v-2l-10-6',
Hide:'M1 12Q12-4 23 12Q12 28 1 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
Fullscreen:'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6',
Notes:'M5 3h15v18H5zM9 3v18M12 8h5M12 12h4'}
function control(k,label=''){return '<button id="'+k+'" aria-label="'+(label||k)+'" title="'+(k==='Hide'?'Hide controls (H)':label||k)+'"><svg viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>'+label+'</button>'}
document.body.insertAdjacentHTML('beforeend',`
<header><strong><svg viewBox="0 0 32 32"><g transform="translate(16 16)"><ellipse rx="15" ry="6" transform="rotate(30)"/><ellipse rx="15" ry="6" transform="rotate(-30)"/><ellipse rx="6" ry="15"/><circle r="2" fill="currentColor"/></g></svg>BioLab</strong>
<aside>${control('Closet','Closet')+control('Notes')+control('Hide')+control('Fullscreen')}</aside></header>
<nav>${control('World','Room view')+control('TV','TV view')}</nav>
<dialog id="wardrobe"><button id="exit" aria-label="Close">×</button><h2>Closet</h2><div id="side"><button>Left spot</button><button>Right spot</button></div><div id="choices"></div></dialog>`)
const scene=$('scene'),wide=document.createElement('div')
wide.id='wide';$('room').prepend(wide)
const props=['Bonsai','Books','Camera','Salt lamp','Empty']
let items=JSON.parse(localStorage.getItem('room-decor')||'[0,1]'),spot=0
function button(parent,name,fn){
 let b=document.createElement('button');parent.append(b);b.ariaLabel=name;b.onclick=fn;return b
}
function render(){
 for(let place of [scene,wide]){
 place.querySelectorAll('.prop').forEach(b=>b.remove())
 items.forEach((id,i)=>{
 const b=button(place,(i?'Right':'Left')+' spot · '+props[id],()=>closet(i))
 b.className='prop '+(i?'right':'left')+' item'+id
 if(id!==4)b.innerHTML='<img alt="" src="decor'+id+'.webp">'
 })
 }
 Array.from($('side').children).forEach((b,i)=>b.setAttribute('aria-pressed',spot===i))
 Array.from($('choices').children).forEach((b,i)=>b.setAttribute('aria-pressed',items[spot]===i))
}
function closet(i){spot=i;render();$('wardrobe').showModal()}
props.forEach((p,i)=>{
 const b=button($('choices'),p,()=>{items[spot]=i;localStorage.setItem('room-decor',JSON.stringify(items));render()})
 b.innerHTML=(i===4?'':'<img alt="" src="decor'+i+'.webp">')+p
})
Array.from($('side').children).forEach((b,i)=>b.onclick=()=>closet(i))
$('Closet').onclick=()=>closet(spot)
$('exit').onclick=()=>$('wardrobe').close()
$('Notes').onclick=()=>$('notes').click()
render()
function view(world){
 wide.hidden=!world;scene.hidden=world
 $('World').setAttribute('aria-pressed',world);$('TV').setAttribute('aria-pressed',!world)
 if(!matchMedia('(prefers-reduced-motion:reduce)').matches)(world?wide:scene).animate([{opacity:.25,scale:world?1.08:.96},{opacity:1,scale:1}],{duration:360})
 document.body.scrollLeft=($('room').offsetWidth-innerWidth)/2
}
$('World').onclick=()=>view(true);$('TV').onclick=()=>view(false)
view(true)
function point(label,x,y,w,h,fn){
 let b=button(wide,label,fn);b.className='point';b.dataset.label=label
 b.style.cssText='left:'+x+'%;top:'+y+'%;width:'+w+'%;height:'+h+'%'
 return b
}
point('Whiteboard',13,21,15,23,()=>$('wallBoard').click())
point('TV view',22,46,9,20,()=>view(false))
point('CD rack',20,74,14,14,()=>{view(false);rack.children[0].focus({preventScroll:true})})
point('Field notes',93,40,12,18,()=>{document.body.scrollLeft=($('room').offsetWidth-innerWidth)/2;$('notes').click()})
point('Pet cat',59.5,44,6,13,()=>{
 const heart=document.createElement('em');wide.append(heart);heart.textContent='♥'
 heart.animate([{opacity:0},{opacity:1,offset:.2},{transform:'translateY(-55px)',opacity:0}],1200).onfinish=()=>heart.remove()
})
const clean=()=>document.body.classList.toggle('clean')
$('Hide').onclick=e=>{e.stopPropagation();clean()}
document.addEventListener('click',e=>{if(document.body.classList.contains('clean')&&!window.wasOrbit){e.stopPropagation();clean()}},true)
$('Fullscreen').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
if(!document.fullscreenEnabled)$('Fullscreen').hidden=true
addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]')){e.stopImmediatePropagation();return}
 if(!overlay.hidden)return
 if(e.key.toLowerCase()==='h'||(e.key==='Escape'&&document.body.classList.contains('clean'))){e.stopImmediatePropagation();clean()}
},true)
})()
