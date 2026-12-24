document.querySelectorAll('#rack button').forEach((b,i)=>{
 b.style.left=(6.25*(2*i+2))+'%'
 b.setAttribute('aria-label',b.textContent)
})
$('tree').onclick=()=>{
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return
 $('bonsai').animate([0,-3.8,2.6,-1.6,.8,-.3,0].map(a=>({transform:'rotate('+a+'deg)'})),{duration:1150,easing:'ease-out'})
}
