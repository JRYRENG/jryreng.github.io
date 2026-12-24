(()=>{
 const scene=document.getElementById('scene'), shelf=document.getElementById('rack')
 const reduce=matchMedia('(prefers-reduced-motion: reduce)')
 let x=0,y=0,u=0,w=0,last=0,raf=0
 function look(ms){
   raf=0
   if(reduce.matches||document.querySelector('dialog[open]')||!overlay.hidden||tv.classList.contains('big'))return
   const blend=1-Math.exp(-Math.min(36,ms-last)/165)
   last=ms;x+=(u-x)*blend;y+=(w-y)*blend
   scene.style.transform='perspective(185vw) translate3d('+(-x*.82)+'%,'+(-y*.76)+'%,0) scale(1.035) rotateY('+(-x*.67)+'deg) rotateX('+(y*.58)+'deg)'
   // The spines move with the wall-mounted cabinet.
   tv.style.setProperty('--light',50+x*36+'%')
   if(Math.abs(x-u)+Math.abs(y-w)>.001)raf=requestAnimationFrame(look)
 }
 function target(a,b){
   u=a;w=b
   if(!raf)raf=requestAnimationFrame(look)
 }
 window.addEventListener('pointermove',e=>{
   if(e.pointerType==='touch'&&e.target.closest('button,textarea,#disc'))return
   if(document.querySelector('dialog[open]')||!overlay.hidden||tv.classList.contains('big'))return
   target(2*e.clientX/innerWidth-1,2*e.clientY/innerHeight-1)
 },{passive:true})
 document.documentElement.addEventListener('pointerleave',()=>target(0,0))
 window.addEventListener('blur',()=>target(0,0))
 new MutationObserver(()=>{if(overlay.hidden&&!tv.classList.contains('big'))target(0,0)}).observe(overlay,{attributes:true,attributeFilter:['hidden']})
})()
