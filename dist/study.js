const $=id=>document.getElementById(id)
const data=[
['Ridge','#84d6c9','Watch a fingerprint take shape as curved ridges spread across the screen. Remix the pattern to explore another whorl.','M3 16Q2 4 12 4T21 16 M6 19Q4 7 12 7T18 20 M9 21Q7 10 12 10T15 22 M11 19L12 13'],
['Slime','#e5bc63','Follow branching trails from a central colony. This short study previews the visual language of the slime mold project.','M2 5L9 9L12 18L22 12L9 9L15 2 M12 18L4 21 M22 12L20 4'],
['Morph','#ee9171','Explore a shifting field of spots and stripes inspired by animal markings. Remix to change the spacing.','M1 7Q5 1 12 6T23 5 M1 13Q5 7 12 12T23 11 M1 19Q5 13 12 18T23 17'],
['Flux','#bcc9ea','Trace the two moving edges of a gap as they slowly meet. A visual sketch for a tissue movement workspace.','M3 2Q14 9 4 22 M8 2Q18 9 9 22 M20 2Q11 13 21 22'],
['Neuro','#e9adbc','Follow a pulse across a field of drifting signals. Remix to shift their frequencies.','M1 12H6L9 4L13 21L16 8L18 12H23'],
['Green screen','#55de80','Insert to fill the TV with solid green. The camera locks for filming. Click the TV to expand or return. Press Esc to eject from the room.','M2 5H22V19H2Z']]
let active=-1,sel=0,hover=-1,t=0,seed=0,paused=false,busy=false,angle=0,v=0,drag=null
const rack=$('rack'),tv=$('tv'),overlay=$('overlay'),disc=$('disc'),ctx=$('canvas').getContext('2d')
data.forEach(([n,c,d,path],i)=>{
 const b=document.createElement('button'); b.className='case'; b.style.setProperty('--ink',c)
 b.innerHTML='<svg viewBox="0 0 24 24"><path stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none" d="'+path+'"/></svg><span>'+n.toUpperCase()+'</span>'
 b.onpointerenter=b.onfocus=()=>preview(i);b.onpointerleave=b.onblur=()=>preview(-1);b.onclick=()=>openPanel(i);rack.append(b)
})
function preview(i){hover=i;if(active>=0)return
 $('word').textContent=i<0?'BioLab':data[i][0]
 $('hint').textContent=i<0?'Select a disc':'Disc 0'+(i+1)+'  ·  Click to inspect'
}
function travel(x,y,s,tilt){
 let r=$('room').getBoundingClientRect(),a=$('record').getBoundingClientRect()
 return 'translate('+(r.left+r.width*x-a.left-a.width/2)+'px,'+(r.top+r.height*y-a.top-a.width/2)+'px) perspective(900px) rotateX('+tilt+'deg) scale('+s+')'
}
function openPanel(i){
 if(busy)return
 sel=i;overlay.hidden=false;$('paper').hidden=i>=0;$('card').hidden=$('record').hidden=i<0
 if(i<0){$('journal').focus();return}
 let box=rack.children[i].getBoundingClientRect(),area=$('room').getBoundingClientRect();let [n,c,d]=data[i];rack.children[i].classList.add('out')
 $('title').textContent=$('name').textContent=n;$('label').classList.toggle('studio',i===5);$('desc').textContent=d
 $('serial').textContent='JRYRENG  /  0'+(i+1);$('issue').textContent='Disc 0'+(i+1)+(i===5?'  /  Studio':'  /  Motion study')
 disc.style.setProperty('--ink',c);angle=-45;v=2
 disc.animate([{transform:travel((box.left+box.width/2-area.left)/area.width,(box.top+box.height/2-area.top)/area.height,.14,30)},{transform:'none'}],{duration:500,easing:'cubic-bezier(.2,.8,.3,1)'})
 $('insert').focus()
}
function closePanel(){if(busy)return;overlay.hidden=true;drag=null;for(let b of rack.children)b.classList.remove('out');preview(-1)}
$('cancel').onclick=$('done').onclick=closePanel
overlay.onclick=e=>{if(e.target===overlay)closePanel()}
$('notes').onclick=()=>openPanel(-1)
try{$('journal').value=localStorage.getItem('biolab.study')||''}catch{}
$('journal').oninput=()=>{try{localStorage.setItem('biolab.study',$('journal').value);$('status').textContent='Saved on this device'}catch{$('status').textContent='Session only'}}
function bearing(e){let a=disc.getBoundingClientRect();return Math.atan2(e.clientY-a.top-a.height/2,e.clientX-a.left-a.width/2)*180/Math.PI}
disc.onpointerdown=e=>{disc.setPointerCapture(e.pointerId);drag=bearing(e);v=0}
disc.onpointermove=e=>{if(drag===null)return;let a=bearing(e),d=(a-drag+540)%360-180;angle+=d;drag=a;v=Math.min(24,Math.max(-24,d))}
disc.onlostpointercapture=()=>drag=null
disc.onkeydown=e=>{if(e.key.startsWith('Arrow'))v=e.key==='ArrowLeft'?-12:12}
$('insert').onclick=async()=>{
 if(busy)return;busy=true;v=0;drag=null
 const timing={duration:1050,fill:'forwards',easing:'ease-in-out'}
 let animations=[$('card'),$('tip')].map(el=>el.animate([{opacity:1},{opacity:0,offset:.26},{opacity:0}],timing))
 animations.push(overlay.animate([{background:'transparent',backdropFilter:'none'}],{duration:300,fill:'forwards'}))
 const slot=$('slot').getBoundingClientRect(),roomBox=$('room').getBoundingClientRect(),sx=(slot.left-roomBox.left)/roomBox.width,sy=(slot.top-roomBox.top)/roomBox.height;
 const a=disc.animate([{transform:'rotate('+angle+'deg)'},{transform:travel(sx,sy+.021,.31,77),offset:.65},{transform:travel(sx,sy,.29,86),offset:.85,opacity:1},{transform:travel(sx,sy,.01,90),opacity:0}],timing)
 await a.finished;active=sel;paused=false;t=seed=0;busy=false;closePanel();[...animations,a].forEach(x=>x.cancel());update()
 tv.animate([{opacity:0,filter:'brightness(5)'},{opacity:1,filter:'brightness(1)'}],450)
}
function update(){
 tv.classList.toggle('keying',active===5);$('scene').classList.toggle('locked',active===5)
 $('controls').hidden=$('tag').hidden=active<0||active===5;$('welcome').hidden=active>=0
 $('tag').textContent=active<0?'':data[active][0]+' / visual preview'
 $('play').textContent=paused?'Play':'Pause'
 $('expand').textContent=tv.classList.contains('big')?'Room ↙':'Expand ⛶'
 $('display').ariaLabel=active<0?'Browse Ridge':'Toggle TV size'
}
$('expand').onclick=$('display').onclick=()=>{if(active<0)return openPanel(0);tv.classList.toggle('big');tv.inert=true;setTimeout(()=>tv.inert=false,620);update()}
$('play').onclick=()=>{paused=!paused;update()}
$('next').onclick=()=>{seed++;t=0}
$('back').onclick=()=>{active=-1;paused=false;tv.classList.remove('big');preview(-1);update()}
onkeydown=e=>{if(e.key==='Escape'){if(!overlay.hidden)closePanel();else if(tv.classList.contains('big'))$('expand').click();else $('back').click()}}
update()
const {sin,cos,PI}=Math
let last=0
function frame(ms){
 requestAnimationFrame(frame)
 if(ms-last<30)return
 let dt=Math.min(.06,(ms-last)/1000);last=ms
 if(!overlay.hidden&&sel>=0&&!busy){if(drag===null){angle+=v*dt*60;v*=.935}disc.style.transform='rotate('+angle+'deg)'}
 if(active===5)return
 if(!paused)t+=dt
 const idle=active<0,m=idle?Math.max(0,hover):active,c=ctx
 c.clearRect(0,0,960,540);c.save();c.translate(480,idle?112:266);if(idle)c.scale(.4,.4)
 c.lineCap='round';c.lineJoin='round';c.strokeStyle=c.fillStyle=data[m][1]
 function line(n,f){c.beginPath();for(let j=0;j<=n;j++)c.lineTo(...f(j/n));c.stroke()}
 c.lineWidth=5
 if(m===0){
 c.rotate(.24*sin(seed*3+1)+.08*sin(t))
 for(let i=0;i<19;i++){
 let r=12+9*i,k=1+.1*sin(seed+i*.14+t*.6)
 c.globalAlpha=.65+.35*cos(i*.35-t*2)
 line(110,p=>{let a=-1.45+(.45*sin(seed+i*.23))+(5.85-.9*i/19)*p*(idle?1:Math.min(1,.16+t*.65));return [(r*.86-6*p)*cos(a)*k+15*sin(a*2+t*.6)*i/19,1.07*r*sin(a)+9*cos(a*3+seed)*i/19]})
 }
 }else if(m===1){
 function branch(x,y,a,l,d){if(!d){c.beginPath();c.arc(x,y,4,0,7);c.fill();return}
 let X=x+l*cos(a),Y=y+l*sin(a);c.lineWidth=d;line(1,p=>[x+p*(X-x),y+p*(Y-y)])
 for(let q of [-1,1])branch(X,Y,a+q*(.5+.27*sin(seed+a*3+t+d)),l*.7,d-1)}
 for(let i=0;i<6;i++)branch(0,0,i*PI/3+seed,72,5)
 }else if(m===2){
 for(let i=-12;i<=12;i++)for(let j=-7;j<=7;j++){let r=6+5*sin(i*.5+cos(j*.7+t)+seed+j*.2);c.beginPath();c.ellipse(i*25,j*25,r,r*.81,0,0,7);c.fill()}
 }else if(m===3){
 for(let s of [-1,1])for(let i=0;i<14;i++){c.globalAlpha=1-i/16;line(100,p=>[s*(95+80*cos(t*.55)+i*11+10*sin(18*p+seed+s+t)+4*sin(46*p)),340*p-170])}
 }else if(m===5){c.fillRect(-235,-132,470,264)}else for(let i=0;i<14;i++){c.globalAlpha=.9-i*.045;c.lineWidth=3;line(240,p=>[660*p-330,120*sin(p*(9+seed%8)+t+i*.23)*sin(p*PI)+34*cos(p*21-t)])}
 c.restore()
}
requestAnimationFrame(frame)
