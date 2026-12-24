import * as T from 'three'
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js'
const renderer=new T.WebGLRenderer({antialias:true,alpha:false})
const stage=renderer.domElement
stage.id='world3d'
const S=new T.Scene(), C=new T.PerspectiveCamera(50,1,.04,100)
const V=(...a)=>new T.Vector3(...a)
S.background=new T.Color('#121835')
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap
renderer.shadowMap.autoUpdate=false
renderer.shadowMap.needsUpdate=true
let seedN=451
const R=()=>((seedN=seedN*16807%2147483647)/2147483647),pick=a=>a[Math.floor(R()*a.length)]
const ink='#191930',wood='#965345',trim='#39263e',gold='#ffa642',white='#fbe7cb',blue='#375787',rose='#e63857'
const palette=[ink,rose,'#df8645','#488e9d','#d1cbab','#78406b',blue,'#352533']
const group=(parent,x=0,y=0,z=0,a=0)=>{let g=new T.Group();parent.add(g);g.position.set(x,y,z);g.rotation.y=a;return g}
const materials=new Map()
function mat(c){
 if(typeof c!='string')return c
 if(!materials.has(c))materials.set(c,c.startsWith('!')?new T.MeshBasicMaterial({color:c.slice(1)}):surface(new T.MeshStandardMaterial({color:c}),c))
 return materials.get(c)
}
const cube=new T.BoxGeometry(),sphere=new T.IcosahedronGeometry(1,0)
function mesh(p,geo,c,x,y,z,w=1,h=1,d=1){
 let o=new T.Mesh(geo,mat(c));o.position.set(x,y,z);o.scale.set(w,h,d);p.add(o);o.receiveShadow=o.castShadow=!o.material.isMeshBasicMaterial;return o
}
function B(p,c,x,y,z,w,h,d,r=0){return r?mesh(p,new RoundedBoxGeometry(w,h,d,1,r),c,x,y,z):mesh(p,cube,c,x,y,z,w,h,d)}
const F=(p,c,...a)=>mesh(p,sphere,c,...a)
const cyl=(p,c,x,y,z,r,h,rt=r,n=12)=>mesh(p,new T.CylinderGeometry(rt,r,h,n),c,x,y,z)
function rod(p,c,a,b,r){let v=V(...a),u=V(...b),o=cyl(p,c,...v.clone().lerp(u,.5).toArray(),r,v.distanceTo(u));o.quaternion.setFromUnitVectors(V(0,1,0),u.sub(v).normalize());return o}
function canvas(w,h,paint){
 let c=document.createElement('canvas');c.width=w;c.height=h;paint(c.getContext('2d'),w,h);return c
}
function tex(c,lit=false,transparent=false){
 let map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4
 return new (lit?T.MeshStandardMaterial:T.MeshBasicMaterial)({map,transparent,depthWrite:!transparent})
}
function panel(p,m,x,y,z,w,h){return mesh(p,new T.PlaneGeometry(w,h),m,x,y,z)}
import forms from './art/forms.json'
function form(parent,key,x=0,y=0,z=0,s=1,a=0){
 const root=group(parent,x,y,z,a);root.scale.setScalar(s);root.name=key
 for(const [name,c,verts,idx] of forms[key]){
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(verts.map(n=>n/10000),3))
 g.setIndex(idx);g.computeVertexNormals()
 const m=mat(c);m.side=T.DoubleSide
 const o=mesh(root,g,m,0,0,0);o.name=name
 }
 return root
}
const prints=[],photos=[[1068,41,280,220],[1066,299,279,155],[577,154,414,240],[505,24,111,75],[675,26,108,74],[839,23,108,76]]
function photo(i){
 const paper=canvas(512,512,(c,w,h)=>{c.fillStyle='#6b7891';c.fillRect(0,0,w,h)})
 const m=tex(paper,true)
 prints.push(()=>{const c=paper.getContext('2d');c.drawImage(sheet,...photos[i%6],0,0,512,512);m.map.needsUpdate=true})
 return m
}
const sheet=new Image()
sheet.onload=()=>prints.forEach(f=>f())
sheet.src='close.webp'
function filmLabel(text,col=white){
 return tex(canvas(512,72,(c,w,h)=>{c.fillStyle=col;c.font='bold 42px monospace';c.textAlign='center';c.fillText(text,256,50,480)}),true,true)
}

// Object-space grain and broken highlights, stable as the camera moves.
const micro=tex(canvas(512,512,(ctx,w,h)=>{
 const pix=ctx.createImageData(w,h),arr=pix.data
 for(let i=0;i<arr.length;i+=4){
 arr[i]=R()*255;arr[i+1]=R()*255;arr[i+2]=R()*255;arr[i+3]=255
 }
 ctx.putImageData(pix,0,0)
})).map
micro.colorSpace=T.NoColorSpace;micro.wrapS=micro.wrapT=T.RepeatWrapping
function surface(m,c){
 let timber=[wood,trim,'#613d4b','#573846','#694450','#593647'].includes(c)
 let wall=['#574961','#49455c','#49405c'].includes(c)
 let metal=['#82869b','#31384e','#384057','#a4a3ac','#353551'].includes(c)
 m.roughness=metal?.34:timber?.43:wall?.84:.66
 m.metalness=metal?.24:.024
 m.customProgramCacheKey=()=>timber?'oak':wall?'plaster':'enamel'
 m.onBeforeCompile=shader=>{
 shader.uniforms.grain={value:micro}
 shader.vertexShader='varying vec3 posW; varying vec3 nW;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nposW=(modelMatrix*vec4(position,1.)).xyz;nW=mat3(modelMatrix)*normal;')
 shader.fragmentShader='varying vec3 posW; varying vec3 nW;uniform sampler2D grain;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
 vec3 p=posW, a=abs(normalize(nW));
 vec2 g=a.y>.62?p.xz:(a.x>a.z?p.zy:p.xy);
 float b=texture2D(grain,g*.067).x;
 float f=texture2D(grain,g*.73).z;
 float h=texture2D(grain,g*.021).y;
 ${timber?`
 float k=g.y+.052*sin(g.x*1.78+g.y*6.45)+.013*h+.003*b;
 float ring=texture2D(grain,vec2(.012*g.x,.53*k)).r;
 float wood=texture2D(grain,vec2(g.x*.026,k*.197)).g;
 diffuseColor.rgb*=.52+.48*ring+.46*wood+.17*b+.09*sin(221.*k+3.*ring);
 `:wall?`diffuseColor.rgb*=.64+.24*h+.24*b+.22*f+.14*texture2D(grain,g*.235).g;`:`diffuseColor.rgb*=.88+.18*f+.06*b;`}
 `)
 }
 return m
}

const glowMap=tex(canvas(128,128,c=>{
 let g=c.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,'#fff');g.addColorStop(.33,'#ffffff55');g.addColorStop(1,'#ffffff00');c.fillStyle=g;c.fillRect(0,0,128,128)
})).map
function glow(p,x,y,z,w,h,color,opacity=.55){
 let o=new T.Sprite(new T.SpriteMaterial({map:glowMap,blending:T.AdditiveBlending,color,transparent:true,opacity,depthWrite:false}));o.scale.set(w,h,1);o.position.set(x,y,z);p.add(o);return o
}
function light(p,c,x,y,z,power,dist,shadow=false){
 let l=new T.PointLight(c,power,dist,1.6);p.add(l);l.position.set(x,y,z)
 if(shadow){l.castShadow=true;l.shadow.mapSize.set(512,512);l.shadow.bias=-.001;l.shadow.normalBias=.016;l.shadow.camera.near=.06}
 return l
}
S.add(new T.HemisphereLight(0x92adfd,0x816897,.48))
light(S,'#26baff',-.64,2.72,-3.52,26,10,true)
light(S,'#ff1b6c',3.25,3.32,-2.76,7,6)
light(S,'#7a63ff',-2,3.7,3.8,4,7)
const floor=group(S),left=group(S,-3.8,0,0,Math.PI/2),right=group(S,3.8,0,0,-Math.PI/2),back=group(S,0,0,-4)
for(let i=0;i<25;i++)for(let k=0;k<3;k++)B(floor,pick(['#613d4b','#573846','#694450','#593647']),(i%2?-.32:.32)+3*(k-1),-.06,-3.8+i*.4,2.994,.12,.395)
B(floor,ink,0,-.16,1,7.6,.15,10)
for(let wall of [left,right]){
 B(wall,'#574961',-1,2.4,-.12,11,4.8,.23)
 B(wall,trim,0,.11,.04,10,.22,.08)
 for(let i=-4;i<5;i++)B(wall,trim,i*1.45,4.3,.11,.09,.38,.21)
}
B(back,trim,0,.43,0,7.65,.86,.28)
B(back,trim,0,4.35,0,7.65,.41,.3)
for(let x of [-3.54,3.54])B(back,'#49455c',x,2,0,.54,4,.35)
for(let x of [-3.25,-1.12,1.12,3.25]){
 B(back,ink,x,2.49,.02,.14,3.47,.2)
 B(back,blue,x+.06,2.49,.14,.025,3.47,.02)
}
for(let x of [-2.17,0,2.17])B(back,ink,x,2.5,0,.05,3.38,.08)
for(let y of [.87,1.62,3.2,4.14])B(back,ink,0,y,.05,6.7,.077,.16)
const city=group(back)
const sky=tex(canvas(32,512,(c,w,h)=>{let g=c.createLinearGradient(0,0,0,h);['#051637','#0c3467','#225588','#be5b86','#441557'].forEach((v,i)=>g.addColorStop(i/4,v));c.fillStyle=g;c.fillRect(0,0,w,h)}))
panel(city,sky,0,4,-30,100,33)
for(let layer=0;layer<3;layer++){
 for(let i=-14;i<=14;i++){
 let x=i*1.84+R(),z=-17+layer*5+R()*1.5,h=R()*3.1+2.43-layer*.79
 if(i===1&&layer===1)h=5.62
 let map=tex(canvas(96,384,(c,w,y)=>{
 c.fillStyle=['#36538d','#1b3767','#0c2142'][layer];c.fillRect(0,0,w,y)
 for(let a=6;a<92;a+=11)for(let b=8;b<380;b+=14)if(R()>.67){c.fillStyle=pick(['#60bdff','#468aff','#fa6398','#ffa971','#1f5282']);c.fillRect(a,b,4,6)}
 }))
 B(city,map,x,h-5,z,1.55,10,1.34)
 if(R()>.55){B(city,'!#233276',x,h+.22,z,.85,.45,.79);B(city,'!#334482',x,h+.7,z,.047,1,.06);F(city,'!#ff5792',x,h+1.2,z,.05,.05,.05);glow(city,x,h+1.2,z,.6,.6,'#ff1468')}
 }
}
for(let i=0;i<36;i++)glow(city,R()*10-5,R()*3.5,-2-R()*3,.32,.32,pick(['#2faaff','#ff4178','#ffa755']),.55)
const rug=group(S,0,.024,1.24,-.055)
B(rug,'#20224a',0,0,0,4.88,.048,4.39,.023)
const print=canvas(1536,1280,(c,w,h)=>{
 let pool=c.createLinearGradient(0,0,w,h);['#35316a','#262047','#191737','#382451'].forEach((col,i)=>pool.addColorStop(i/3,col));c.fillStyle=pool;c.fillRect(0,0,w,h)
 c.save()
 c.globalAlpha=.35
 for(let j=0;j<12;j++)for(let i=0;i<16;i++){
 let x=i*92+82,y=j*95+79
 c.beginPath();c.moveTo(x-40,y);c.lineTo(x,y+40);c.lineTo(x+40,y);c.lineTo(x,y-40);c.closePath();c.strokeStyle='#60456d';c.lineWidth=4;c.stroke()
 c.fillStyle='#714967';c.fillRect(x-4,y-4,8,8)
 }
 c.restore()
 for(let j of [16,28,55,63]){c.strokeStyle=j<40?'#a34669':'#625477';c.lineWidth=j%2?4:7;c.strokeRect(j,j,w-j*2,h-j*2)}
 for(let i=0;i<35;i++){c.fillStyle='#633956';for(let y of [100,h-100]){c.save();c.translate(92+i*40,y);c.rotate(.785);c.fillRect(-8,-8,16,16);c.restore()}}
 const px=c.getImageData(0,0,w,h);for(let i=0;i<px.data.length;i+=4){
 let a=.67+R()*.5+.12*Math.sin(i/2)+.09*Math.cos(Math.floor(i/(4*w))*2)
 for(let j=0;j<3;j++)px.data[i+j]*=a}
 c.putImageData(px,0,0)
})
panel(rug,tex(print),0,.026,0,4.85,4.36).rotation.x=-Math.PI/2
for(let k of [-1,1])for(let i=0;i<70;i++)B(rug,'#ae7082',i*.068-2.36,0,k*2.23,.033,.012,.1+R()*.08)
for(let k of [-1,1])glow(back,k*1.12,1.18,.35,4.41,3.87,'#168bff',.4)
light(S,'#279dff',1.1,1.33,-3.67,2.3,3.8)
light(S,'#176dff',-1.32,1.39,-1.51,3.9,4.7)

const actions=new Map()
function action(o,label,f){actions.set(o,{label,f});return o}
function poster(p,x,y,w,h,n){
 const image=photo(n)
 

 B(p,'#a99e90',x,y,.044,w+.066,h+.066,.056,.012)
 panel(p,image,x,y,.075,w,h)

}
const media=group(S,-3.78,0,.42,Math.PI/2)
const home=()=>$('TV').click()
const cabinet=action(group(media),'TV view',home)
for(let y of [.19,.76])B(cabinet,wood,0,y,.53,4.85,.105,1.04,.025)
for(let x of [-2.34,-1.1,1.1,2.34])B(cabinet,trim,x,.47,.52,.1,.52,1)
B(cabinet,ink,0,.445,.1,4.7,.6,.1)
for(let x of [-2.18,2.18])for(let z of [.23,.9])cyl(cabinet,ink,x,.08,z,.065,.16)
const games=[]
for(let i=-42;i<=42;i++){
 let x=i*.054
 if(Math.abs(Math.abs(x)-1.1)<.084)continue
 let j=(i+9)/3,program=Number.isInteger(j)&&j>=0&&j<6
 let o=group(cabinet,x,.244,.75)
 let col=program?data[j][1]:pick(['#625977','#263055','#774463','#d5af96','#506795','#32304a'])
 B(o,col,0,.212,0,.048,.422,.476)
 for(let y of [.022,.397])B(o,ink,0,y,.24,.048,.025,.006)
 B(o,program?'!'+col:white,0,.326,.24,.035,.04,.006)
 for(let k=0;k<4;k++)B(o,k===1?ink:white,0,.056+k*.012,.246,.034,.004,.002)
 if(program)panel(o,filmLabel(data[j][0].toUpperCase(),ink),0,.184,.246,.23,.038).rotation.z=Math.PI/2
 if(program){
 games.push(o);o.position.z=.772
 action(o,data[j][0],()=>openPanel(j))
 }else B(o,ink,0,.125,.24,.021,.12,.005)
}
const crt=action(group(media),'TV',()=>active<0?home():$('expand').click())
B(crt,ink,0,.87,.58,1.55,.12,.75,.04)
B(crt,'#82869b',0,1.537,.829,1.827,1.309,.39,.073)
B(crt,'#31384e',0,1.55,.438,1.69,1.16,.47,.083)
B(crt,'#242739',0,1.551,.21,1.49,1.037,.311,.092)
B(crt,'#131830',0,1.61,1.022,1.643,1.04,.086,.042)
for(let side of [-1,1]){
 for(let j=0;j<23;j++)B(crt,ink,.847*side,1.204,.278+j*.014,.009,.194,.008)
 for(let j=0;j<8;j++)B(crt,ink,.853*side,1.872+j*.021,.463,.012,.313*.033,.29)
 B(crt,'#384057',side*.908,1.523,.73,.008,1.18,.018)
 B(crt,'#232a40',side*.916,1.147,.848,.006,.145,.123)
 for(let k=0;k<3;k++)cyl(crt,[gold,rose,white][k],side*.922,1.108+.04*k,.85,.012,.018).rotation.z=Math.PI/2
}
panel(crt,filmLabel('JR    •    STEREO'),-.202,1.038,1.035,.357,.056)
for(let j=0;j<4;j++)panel(crt,filmLabel(['−','+','CH','AV'][j]),.103+.074*j,1.042,1.038,.114,.027)

const video=canvas(960,600,()=>{}),vm=tex(video)
const glass=new T.PlaneGeometry(1.54,.956,32,24),pos=glass.attributes.position
for(let i=0;i<pos.count;i++){
 let x=pos.getX(i),y=pos.getY(i),u=x/.77,v=y/.478
 pos.setXYZ(i,x*(1-.045*v**6),y*(1-.049*u**6),.077*(1-u*u)*(1-v*v))
}
glass.computeVertexNormals()
mesh(crt,glass,vm,0,1.608,1.068)
for(let k=-1;k<=1;k+=2)for(let i=0;i<10;i++)B(crt,ink,k*(.51+i*.027),.998,1.022,.014,.082,.014)
for(let i=0;i<4;i++)cyl(crt,ink,.1+i*.074,.996,1.035,.023,.043).rotation.x=Math.PI/2
B(crt,ink,-.214,.994,1.026,.34,.035,.02)
F(crt,'!#5dffbb',.38,.99,1.033,.017,.017,.017)
light(media,'#399fff',0,1.54,1.57,2.19,3.9)

const board=action(group(media,-1.68,2.15,.04),'Whiteboard',()=>$('wallBoard').click())
B(board,ink,0,0,0,1.36,1.34,.08,.035)
B(board,'#e5dcdc',0,0,.046,1.29,1.25,.026)
const bm=tex($('mini'),true,true)
panel(board,bm,0,0,.064,1.29,1.25)
for(let i=0;i<4;i++)B(board,i%2?gold:rose,i<2?-.56:.56,.48-(i%2)*.18,.07,.135,.15,.006).rotation.z=R()*.22
B(board,trim,0,-.66,.09,1.38,.05,.16)
for(let k of [-1,1]){
 B(board,'#beb7a2',k*.658,0,.058,.033,1.28,.044)
 B(board,'#beb7a2',0,k*.645,.058,1.316,.032,.044)
 for(let m of [-1,1])B(board,ink,k*.647,m*.635,.061,.084,.084,.057,.014)
}
const draft=panel(board,photo(2),.013,.021,.078,.989,.618)
draft.material.transparent=true;draft.material.opacity=.28
draft.material.depthWrite=false
draft.visible=!localStorage.getItem('biolab.whiteboard.v1')
for(let i=0;i<3;i++)cyl(board,[blue,rose,ink][i],i*.21-.25,-.613,.12,.017,.19).rotation.z=1.57
poster(media,1.71,2.61,1.11,.87,0)
poster(media,1.71,1.777,1.11,.65,1)
const billboard=group(media,0,2.906,.06)
billboard.name='JRYRENG • Night service'
B(billboard,'#231b2e',0,0,0,2.084,1.391,.09,.016)
B(billboard,'#96857b',0,0,.048,2.032,1.34,.018)
const posterInk=tex(canvas(1500,960,(c,w,h)=>{
 const ivory='#ffe8af',scarlet='#e6433f',black='#17192f'
 c.fillStyle=ivory;c.fillRect(0,0,w,h)
 c.fillStyle=scarlet;c.fillRect(24,24,w-48,h-48)
 c.save();c.beginPath();c.rect(25,25,w-50,h-50);c.clip()
 c.fillStyle=ivory;c.beginPath();c.arc(945,666,291,0,7);c.fill()
 let r=972;const rand=()=>((r=r*16807%2147483647)/2147483647)
 for(let y=29;y<h;y+=8)for(let x=y%16;x<w;x+=8){
 c.fillStyle='#33173c38';c.beginPath();c.arc(x,y,2.9*y/h,0,7);c.fill()
 }
 for(let x=12;x<1510;x+=48){
 let y=623+rand()*151-120*Math.cos(x*.004)
 c.fillStyle=black;c.fillRect(x,y,53,h-y);c.fillRect(x+8,y-26,17,35)
 for(let a=x+7;a<x+43;a+=11)for(let b=y+9;b<883;b+=23)if(rand()>.54){c.fillStyle=rand()<.3?ivory:scarlet;c.fillRect(a,b,5,10)}
 }
 c.lineWidth=22;c.strokeStyle=black
 for(let i=0;i<9;i++){
 c.lineWidth=i?3:17;c.beginPath();c.moveTo(-40,795+i*9);c.quadraticCurveTo(133,791+i*4,392,400);c.bezierCurveTo(553,612+i*9,1184,856+i*7,1605,311);c.stroke()
 }
 for(let i=0;i<68;i++){c.fillStyle=black;c.fillRect(i*24,Math.min(700,411+Math.abs(397-i*24)*.7),4,440)}
 c.fillStyle=black;c.fillRect(328,383,158,550);c.fillRect(343,363,128,34)
 for(let x of [348,413]){c.fillStyle=scarlet;c.beginPath();c.moveTo(x,713);c.lineTo(x,491);c.lineTo(x+23,433);c.lineTo(x+49,491);c.lineTo(x+49,713);c.fill()}
 c.save();c.translate(0,738);c.rotate(-.068);c.fillStyle=black;c.fillRect(0,0,w,43);c.fillRect(0,-12,w,6);c.restore()
 c.fillStyle=black;c.fillRect(0,850,w,110)
 c.textAlign='center';c.translate(750,302);c.transform(1,-.034,-.096,1.38,0,0)
 c.font='1000 282px Arial, sans-serif'
 c.scale(1348/c.measureText('JRYRENG').width,1)
 for(let j=12;j>=0;j--){c.fillStyle=j?black:ivory;c.fillText('JRYRENG',-j,j)}
 c.restore();c.fillStyle=ivory;c.font='bold 31px monospace';c.fillText('N I G H T   S E R V I C E',66,900);c.fillText('NYC    /    VOL. 01',1080,900)
 for(let i=0;i<37000;i++){c.fillStyle=i%2?'#10092639':'#ffc89846';c.fillRect(rand()*w,rand()*h,rand()*4,rand()*3)}
}),true)
posterInk.emissive.set('#ffb698');posterInk.emissiveMap=posterInk.map;posterInk.emissiveIntensity=.53
panel(billboard,posterInk,0,0,.06,1.98,1.285)
poster(left,3.24,2.19,1.095,1.42,1)
poster(left,-3,2.36,1.05,1.22,5)

function plant(p,x,y,z,s){
 form(p,'Ivy',x,y,z,s)
}

const slots=[-1.58,1.53].map((x,i)=>{
 let p=action(group(media,x,.814,.7),i?'Right decor':'Left decor',()=>$('side').children[i].click())
 let bonsai=form(p,'Pine',0,0,0,.913)

 let books=group(p)
 for(let j=0;j<5;j++){
 let b=group(books,0,.057+j*.114,0,R()*.32-.16)
 B(b,[blue,rose,trim,gold,ink][j],0,0,0,.68,.112,.438,.012)
 B(b,'#b6a99b',.016,0,.01,.66,.076,.445)
 for(let k=-1;k<=1;k++)B(b,'#877865',0,k*.016,.235,.625,.003,.005)
 B(b,'#463345',-.326,0,.012,.041,.099,.441,.01)
 B(b,gold,-.328,.021,.237,.028,.004,.004)
 }
 let cam=group(p)
 B(cam,ink,0,.2,0,.59,.4,.3,.04);B(cam,'#a4a3ac',0,.342,0,.6,.098,.32,.016)
 for(let j=0;j<3;j++)cyl(cam,[trim,ink,blue][j],0,.2,.18+j*.06,.16-j*.03,.102).rotation.x=1.57
 let lamp=group(p)
 cyl(lamp,wood,0,.05,0,.197,.1)
 F(lamp,'!#ff9138',0,.33,0,.23,.36,.22)
 glow(lamp,0,.34,.16,1.36,1.36,'#ff7627')
 light(lamp,'#ff7922',0,.32,.07,1.7,2)
 return p
})
let saved=''
function decorate(){
 let key=localStorage.getItem('room-decor')||'[0,1]'
 if(key===saved)return
 saved=key
 JSON.parse(key).forEach((id,i)=>slots[i].children.forEach((o,n)=>o.visible=n===id||(n===4&&id!==4)))
 renderer.shadowMap.needsUpdate=true
}
decorate()
const sill=group(S,0,0,-4)
B(sill,wood,0,.71,.52,7.5,.15,1.02,.03)
for(let j=-3;j<=3;j++){
 B(sill,'#44425c',j,.35,.5,.978,.7,.94)
 B(sill,ink,j,.56,.98,.3,.066,.046)
}
B(sill,blue,-1.21,.89,.6,3.78,.21,.86,.085)
form(sill,'Window seat')

plant(sill,3.05,.79,.57,1.4)
const cat=action(group(sill,.58,.79,.67,-.42),'Pet cat',()=>pet=performance.now())
let pet=-5000
form(cat,'Mouse')
const tail=form(cat,'Tail',.096,.01,0)

const work=group(S,3.79,0,.16,-Math.PI/2)
const desk=action(group(work),'Field notes',()=>$('notes').click())
B(desk,wood,0,1.09,.62,4.52,.123,1.2,.03)
for(let s of [-1,1]){
 B(desk,trim,1.79*s,.54,.59,.78,1.06,1.09)
 for(let i=0;i<3;i++){
 B(desk,wood,1.79*s,.21+.33*i,1.14,.71,.298,.039)
 B(desk,ink,1.79*s,.27+.33*i,1.187,.26,.05,.06)
 }
}
B(desk,ink,0,1.19,.39,.73,.055,.41)
B(desk,ink,0,1.45,.35,.16,.58,.13)
B(desk,ink,0,1.864,.38,1.63,.965,.094,.041)
panel(desk,tex(canvas(640,360,(c,w,h)=>{
 c.fillStyle='#16223e';c.fillRect(0,0,w,h)
 c.lineWidth=2;c.strokeStyle='#56d5ff'
 for(let i=0;i<23;i++){c.beginPath();c.ellipse(265,179,195,60,i*.137,0,7);c.stroke()}
 for(let i=0;i<19;i++){c.fillStyle=pick(['#aafaff','#5673ab']);c.fillRect(500,24+16*i,25+R()*90,6)}
})),0,1.866,.431,1.54,.856)
B(desk,ink,0,1.192,.949,1.05,.074,.357)
for(let i=0;i<16;i++)for(let j=0;j<5;j++)B(desk,j==0?blue:'#9190a2',-.467+i*.062,1.24,.82+j*.062,.052,.027,.05)
for(let j=0;j<8;j++)B(desk,pick([white,white,white,rose]),1.59,1.16+.012*j,.89,.64,.011,.48).rotation.y=R()*.69
cyl(desk,'#c85648',.936,1.35,.776,.111,.39)
for(let i=-3;i<4;i++)cyl(desk,pick(palette),.94+i*.027,1.61,.77,.015,.45).rotation.z=-i*.13
cyl(desk,ink,-1.62,1.2,.51,.26,.095)
rod(desk,ink,[-1.62,1.21,.51],[-1.91,2.15,.5],.047)
rod(desk,gold,[-1.91,2.15,.5],[-1.32,2.43,.66],.039)
cyl(desk,'#eb8441',-1.31,2.33,.66,.32,.271,.13).rotation.z=.25
cyl(desk,'!#fffbbf',-1.28,2.189,.66,.298,.02).rotation.z=.25
glow(desk,-1.28,2.116,.76,1.38,1.15,'#ffad3b')
light(work,'#ff9c3c',-1.21,2.04,.83,4.7,4.2,true)
light(work,'#78afff',.2,1.8,.71,1.3,2.4)
for(let i of [0,1]){
 let y=2.86+i*.72
 B(work,wood,0,y,.274,4.66,.088,.54)
 for(let k=0;k<39;k++){
 let h=.27+R()*.32,x=-2+k*.092
 if(i===0&&k>20&&k<30)continue
 B(work,pick(palette),x,y+h/2+.05,.244,.085,h,.32)
 B(work,white,x,y+.12,.41,.069,.02,.01)
 }
}
plant(work,1.972,2.91,.38,.86)
poster(right,3.09,2.1,1,1.35,1)
poster(right,-3.16,2.1,1.33,1.58,3)
const chair=group(work,.33,0,1.66,-.32)
cyl(chair,ink,0,.36,0,.083,.61)
for(let i=0;i<5;i++){
 let g=group(chair,0,0,0,1.256*i)
 B(g,ink,0,.132,.29,.078,.07,.562)
 cyl(g,ink,0,.078,.552,.076,.072).rotation.z=1.57
}
B(chair,'#34324c',0,.676,0,1.04,.19,.932,.083)
B(chair,ink,0,1.32,.446,.96,1.28,.164,.079).rotation.x=.12
for(let k of [-1,1]){
 B(chair,trim,k*.532,.855,0,.053,.46,.076)
 B(chair,ink,k*.532,1.091,0,.116,.091,.691,.041)
}
form(chair,'Varsity')

// Foreground record crate and loose sketchbook
const crate=group(S,-2.59,0,3.124,-.36)
for(let j of [-1,1]){
 B(crate,ink,j*.507,.379,0,.055,.75,.96)
 for(let i=0;i<5;i++)B(crate,blue,0,.124+i*.133,j*.474,1,.08,.05)
}
for(let j=0;j<10;j++)B(crate,pick(palette),0,.566,-.37+j*.078,.91,.901,.055).rotation.x=-.14
for(let s of [-1,1])for(let z of [-.48,.48])B(crate,ink,s*.485,.397,z,.082,.83,.083)
for(let z of [-.47,.47]){
 B(crate,ink,0,.799,z,1.09,.106,.127,.026)
 for(let i=-4;i<=4;i++)for(let k of [-1,1])B(crate,ink,i*.099,.384,z,.024,.625,.042).rotation.z=k*.324
}
panel(crate,photo(0),0,.652,.38,.841,.842)
plant(S,-3.01,0,-2.72,1.81)
plant(sill,-2.998,.806,.754,1.16)

// Lamp pivots, strain relief and articulated tension rods
for(let xy of [[-1.62,1.21],[-1.91,2.15],[-1.32,2.43]]){
 for(let k of [-1,1])cyl(desk,k>0?'#af835e':ink,xy[0],xy[1],xy[1]>2.3?.683:.52,.067,.096).rotation.x=Math.PI/2
}
rod(desk,trim,[-1.71,1.21,.51],[-1.99,2.15,.5],.017)
rod(desk,ink,[-1.91,2.22,.5],[-1.32,2.5,.66],.021)
function cable(parent,pts,width=.011,color='#161129'){
 const path=new T.CatmullRomCurve3(pts.map(a=>V(...a)))
 mesh(parent,new T.TubeGeometry(path,38,width,5),color,0,0,0)
}
cable(desk,[[-1.34,2.44,.67],[-1.49,2.27,.62],[-1.86,2.13,.51],[-1.71,1.71,.5],[-1.62,1.21,.53],[-1.51,1.18,.24],[-.91,1.18,.15]])
cable(media,[[-.58,1.06,.12],[-1.02,.834,.17],[-2.01,.83,.21],[-2.51,.722,.31],[-2.53,.076,.34],[-2.22,.021,.77],[-1.84,.02,.62]],.017)
cable(work,[[0,1.22,.36],[.18,1.27,.24],[.14,.53,.124],[-.1,.09,.21],[-.47,.023,.67],[0,.028,.97],[.43,.03,.48],[1.06,.026,.1]],.018)
for(let k of [-1,1]){
 let sp=group(desk,k*1.047,1.162,.375,-.15*k)
 B(sp,'#29243a',0,.315,0,.331,.63,.363,.033)
 for(let j of [0,1]){
 let radius=j?.062:.134
 for(let i=0;i<3;i++)cyl(sp,[trim,ink,'#686076'][i],0,j?.477:.212,.186+.016*i,radius*[1,.824,.34][i],.022).rotation.x=Math.PI/2
 }
}
for(let i=0;i<4;i++){
 const pad=group(S,2.2+.22*R(),.064+i*.009,2.31+.28*R(),R()*.8)
 B(pad,white,0,0,0,.475,.006,.61)
 const top=panel(pad,photo(i+2),0,.004,0,.391,.478)
 top.rotation.x=-Math.PI/2
}
for(let k=0;k<2;k++){
 let p=group(desk,-1.036+.117*k,1.166+.011*k,1.016,.071*k-.23)
 B(p,white,0,0,0,.61,.01,.47)
 panel(p,photo(k+2),0,.006,0,.548,.416).rotation.x=-Math.PI/2
}
for(let i=0;i<6;i++){
 B(work,wood,1.321,2.965+.086*i,.292,.703,.078,.448).rotation.y=R()*.22-.11
 B(work,pick(palette),1.321,2.973+.086*i,.492,.699,.076,.139)
}
for(let k of [-1,1]){
 const beam=group(back,3.19*k,.75,.174)
 B(beam,trim,0,1.711,0,.141,3.43,.123)
 for(let i=0;i<10;i++)F(beam,blue,0,.215+i*.33,.073,.014,.014,.009)
}
for(let i=0;i<4;i++){
 let a=group(city,1.43+i*.024,4.33+.43*i,-11.94)
 B(a,'!#223961',0,0,0,1.09-i*.237,.47,1.09-i*.237)
 for(let k=-3;k<=3;k++)B(a,i===3?'!#ffa371':'!#6edbff',k*(.138-.03*i),.09,.549-i*.118,.014,.18,.021)
}
B(city,'!#76dfff',1.5,6.02,-11.94,.043,1.22,.045)
glow(city,1.5,6.625,-11.94,.62,.62,'#ff334a',.94)
for(let i=0;i<4;i++)B(back,blue,0,3.72+.077*i,.114,6.52,.038,.084).rotation.x=-.45

const particles=[]
const entry=group(S,0,0,5.45,Math.PI)
B(entry,'#49405c',0,2.24,0,7.63,4.5,.18)
B(entry,trim,0,.12,.14,7.6,.24,.1)
B(entry,ink,1.85,1.61,.14,1.78,3.22,.13)
B(entry,wood,1.85,1.57,.224,1.59,3.12,.085)
for(let y of [.82,2.3])B(entry,trim,1.85,y,.274,1.28,1.23,.023)
F(entry,gold,1.23,1.48,.31,.099,.099,.088)
for(let j=0;j<3;j++)poster(group(entry,0,0,.11),-2.73+j*1.16,2.3,.94,1.5,j+1)
const roof=group(S)
for(let j=-2;j<=3;j++)B(roof,trim,0,4.349,j*1.45,7.6,.114,.213)
B(roof,'#262842',0,4.48,1,7.8,.16,11)
form(crate,'Studio phones',.08,1.025,.47,.94,.18)
light(media,'#ff8753',-2.79,1.55,.978,1.92,4)
for(let i=0;i<8;i++){
 let g=group(sill,1.38+i*.109,.8,.68)
 g.rotation.z=i===7?-.27:0
 B(g,pick(palette),0,.208,0,.104,.411+R()*.088,.36)
 B(g,white,0,.313,.183,.077,.028,.01)
}
form(S,'Sneaker',-1.78,.05,2.34,1,.58)

const contact=tex(canvas(128,128,c=>{
 let g=c.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,'#080321e0');g.addColorStop(.56,'#08032185');g.addColorStop(1,'#08032100');c.fillStyle=g;c.fillRect(0,0,128,128)
}),false,true)
for(let [x,y,z,w,d] of [[2,.054,.23,3.2,2.6],[-1.95,.054,2.41,1.43,1.21],[0,.789,-3.32,2.52,.5],[-3,.01,0,2.9,7.3],[3,.01,0,3,7]]){
 panel(S,contact,x,y,z,w,d).rotation.x=-Math.PI/2
}
for(let g of slots)panel(g,contact,0,.003,0,1.2,.67).rotation.x=-Math.PI/2
for(let i=0;i<146;i++)particles.push(R()*7-3.5,R()*3.5+.33,R()*7-3.5)
const dust=new T.Points(new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(particles,3)),new T.PointsMaterial({color:'#ffdc9a',size:.017,opacity:.5,transparent:true}))
S.add(dust)
// Batch fixed meshes within each interactive part.
function batch(p){
 const sets=new Map()
 for(const o of [...p.children]){
 if(o.isGroup){batch(o);continue}
 if(!o.isMesh||o.material.map||actions.has(o))continue
 if(!sets.has(o.material))sets.set(o.material,[])
 sets.get(o.material).push(o)
 }
 for(const [m,objects] of sets){
 if(objects.length<3)continue
 let merged=mergeGeometries(objects.map(o=>{
 o.updateMatrix();let g=o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone();return g.applyMatrix4(o.matrix)
 }))
 p.remove(...objects);mesh(p,merged,m,0,0,0)
 }
}
batch(S)
// Camera composite. Sample the actual scene depth so the street stays behind the glass.
const target=new T.WebGLRenderTarget(1,1,{depthTexture:new T.DepthTexture(1,1),type:renderer.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType})
const lensScene=new T.Scene(),orth=new T.OrthographicCamera(-1,1,1,-1,0,1)
const uniforms={frame:{value:target.texture},depth:{value:target.depthTexture},pixel:{value:new T.Vector2()},focus:{value:11.5}}
lensScene.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
 uniforms, depthTest:false,depthWrite:false,
 vertexShader:'varying vec2 p;void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}',
 fragmentShader:`varying vec2 p;uniform highp sampler2D frame,depth;uniform vec2 pixel;uniform float focus;
 float z(vec2 u){return .04/(1.-.9996*texture2D(depth,u).x);}
 float hash(vec2 q){return fract(52.982*fract(dot(q,vec2(.06711056,.00583715))));}
 void main(){
 float d=z(p),gr=hash(gl_FragCoord.xy);
 vec2 q=p-.5;
 vec3 rgb=texture2D(frame,p).rgb;
 float farBlur=smoothstep(focus,focus+3.0,d);
 float nearBlur=1.-smoothstep(.5,2.3,d);
 vec3 bloom=vec3(0.),defocus=vec3(0.);
 float radius=max(nearBlur*2.1,farBlur*1.93);
 float ao=0.;
 vec2 v=vec2(cos(gr*6.28),sin(gr*6.28));
 for(int i=1;i<=16;i++){
 float r=float(i)*.0625;
 v=mat2(-.737,.675,-.675,-.737)*v;
 vec2 off=v*pixel;
 float dd=d-z(p+off*(2.+r*16.)*clamp(5./d,.45,1.8));
 ao+=smoothstep(.026,.098,dd)*(1.-smoothstep(.11,.55,dd));
 vec3 t=texture2D(frame,p+off*(2.+r*r*32.)).rgb;
 bloom+=max(vec3(0.),t-.22)*(.88-.38*r);
 if(radius>.03)defocus+=texture2D(frame,p+off*radius*sqrt(r)).rgb;
 }
 if(radius>.03)rgb=mix(rgb,defocus/16.,min(radius,1.));
 rgb*=1.-min(.55,ao*.051)*(1.-farBlur);
 rgb+=bloom*.052;
 rgb.r+=.13*(texture2D(frame,p+pixel*q*3.).r-texture2D(frame,p).r)*(1.-farBlur);
 rgb=max(vec3(0.),rgb);
 rgb*=vec3(1.03,1.05,1.16);
 rgb=rgb*(1.52*rgb+.69)/(rgb*(1.49*rgb+.83)+.56);
 rgb+=(vec3(.002,.0025,.009)+.012*vec3(.12,.47,.92)*farBlur);
 rgb*=1.-.73*dot(q,q);
 float dots=sin((gl_FragCoord.x+gl_FragCoord.y*.49)*1.52)*sin((gl_FragCoord.y-gl_FragCoord.x*.49)*1.52);
 rgb*=1.+.087*dots*(1.-smoothstep(.04,.32,rgb.b));
 gl_FragColor=vec4(rgb,1.);
 #include <colorspace_fragment>
 gl_FragColor.rgb+=.031*(gr-.5);
 }`
})))
function picture(){
 const w=stage.width,h=stage.height
 target.setSize(w,h)
 uniforms.pixel.value.set(1/w,1/h)
 uniforms.focus.value=10.35+Math.max(0,C.position.z-6)
 renderer.setRenderTarget(target);renderer.render(S,C)
 renderer.setRenderTarget(null);renderer.render(lensScene,orth)
}

// Controls
const room=$('room')
room.prepend(stage)
document.body.classList.add('mode3d')
const sceneNode=$('scene')
sceneNode.hidden=false
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches
const presets=[
 [V(-.069,1.955,6.67),V(.08,1.346,0),52],
 [V(.51,1.67,1.02),V(-3.2,1.61,.42),56]
]
let aim=presets[0][1].clone(),lens=52,flight=null,selected=0,over=null,moving=false
C.position.copy(presets[0][0])
const ray=new T.Raycaster()
const ui=document.createElement('div')
ui.id='tools3d'
room.after(ui)
ui.innerHTML='<button id="discs">CD rack</button><button id="draw">Whiteboard</button><button id="play3">Expand TV</button><button id="stop3">Eject</button>'
const hint=document.createElement('div')
hint.id='orbitTip';hint.textContent=''+(matchMedia('(pointer:coarse)').matches?'Drag to orbit  ·  Pinch to zoom':'Drag to orbit  ·  Scroll to zoom')+'';document.body.append(hint)
setTimeout(()=>hint.hidden=true,6000)
const tag=document.createElement('div');tag.id='hover3';tag.hidden=true;document.body.append(tag)
const list=document.createElement('dialog')
list.id='library';document.body.append(list)
list.innerHTML='<button id="shut" aria-label="Close">×</button><h2>CD rack</h2>'
data.forEach(([name,color],i)=>{
 const b=document.createElement('button');b.textContent=name;b.style.setProperty('--disc',color);list.append(b)
 b.onclick=()=>{list.close();openPanel(i)}
})
$('shut').onclick=()=>list.close()
$('discs').onclick=()=>list.showModal()
$('draw').onclick=()=>$('wallBoard').click()
$('play3').onclick=()=>$('expand').click()
$('stop3').onclick=()=>$('back').click()
function size(){
 C.aspect=innerWidth/innerHeight
 renderer.setPixelRatio(Math.min(1.65,devicePixelRatio,1800/innerWidth))
 renderer.setSize(innerWidth,innerHeight)
}
size();addEventListener('resize',size)
const walkBtn=document.createElement('button')
walkBtn.innerHTML='<svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="2"/><path d="M6 13l2-5 4-1 3 5 4 1M12 8l-2 7 5 2 2 5M10 15l-2 4-4 3"/></svg>Walk'
walkBtn.title='Toggle walk (F)'
walkBtn.id='Walk';walkBtn.setAttribute('aria-pressed','false')
$('TV').after(walkBtn)
const pad=document.createElement('div')
pad.id='footpad'
document.body.append(pad)
let walking=false,yaw=0,pitch=0,pace=0,showHelp
const held=new Set()
const obstacles=[[-3.9,-2.66,-1.97,2.91],[-3.9,-2.03,2.5,3.82],[1.5,3.8,-.92,1.12],[2.55,3.8,-2.15,2.49],[-3.8,3.8,-4,-2.96],[-3.8,-2.29,-3.1,-2.01]]
function clearPath(x,z){
 return Math.abs(x)<3.54&&z<5.08&&z> -2.73&&!obstacles.some(([l,r,b,t])=>x>l-.17&&x<r+.17&&z>b-.17&&z<t+.17)
}
function face(){
 aim.set(-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch)).add(C.position)
}
function leaveWalk(){
 walking=false;held.clear();walkBtn.setAttribute('aria-pressed','false')
 document.body.classList.remove('walking');hint.hidden=true
}
function toggleWalk(){
 if(walking){
  leaveWalk()
  const reach=Math.max(1.5,Math.min(4.3,Math.hypot(C.position.x,C.position.z)))
  aim.sub(C.position).multiplyScalar(reach).add(C.position)
  return
 }
 const forward=aim.clone().sub(C.position).normalize()
 yaw=Math.atan2(-forward.x,-forward.z);pitch=Math.asin(forward.y)
 setView(-1);walking=true;walkBtn.setAttribute('aria-pressed','true')
 document.body.classList.add('walking')
 if(!clearPath(C.position.x,C.position.z)){
 C.position.set(0,1.63,4.39);yaw=0;pitch=-.085
 }
 C.position.y=1.63;lens=67;face()
 hint.textContent=matchMedia('(pointer:coarse)').matches?'Use the arrows  ·  Drag to look':'WASD to walk  ·  Drag to look  ·  F to exit'
 hint.hidden=false;clearTimeout(showHelp);showHelp=setTimeout(()=>hint.hidden=true,4300)
}
walkBtn.onclick=toggleWalk
for(let [letter,title,arrow] of [['W','Forward','↑'],['A','Left','←'],['S','Backward','↓'],['D','Right','→']]){
 const b=document.createElement('button');b.ariaLabel=title;b.textContent=arrow;pad.append(b)
 b.onpointerdown=e=>{e.preventDefault();b.setPointerCapture(e.pointerId);held.add('Key'+letter)}
 b.onlostpointercapture=b.onpointercancel=b.onpointerup=()=>held.delete('Key'+letter)
}
const blocked=()=>!!document.querySelector('dialog[open]')||!overlay.hidden||tv.classList.contains('big')
addEventListener('blur',()=>held.clear())
addEventListener('keyup',e=>held.delete(e.code))
addEventListener('keydown',e=>{
 if(blocked()||e.ctrlKey||e.metaKey||e.altKey||e.target.matches?.('textarea,input'))return
 if(e.code==='KeyF'&&!e.repeat){toggleWalk();return}
 if(!walking)return
 if(e.code==='Escape'){toggleWalk();e.stopImmediatePropagation();return}
 if(['KeyW','KeyA','KeyS','KeyD','ShiftLeft','ShiftRight'].includes(e.code)){held.add(e.code);e.preventDefault()}
},true)
function step(dt){
 if(blocked()){held.clear();return}
 const f=+held.has('KeyW')-held.has('KeyS'),s=+held.has('KeyD')-held.has('KeyA')
 const speed=dt*(held.has('ShiftLeft')||held.has('ShiftRight')?3.75:2.12)/Math.max(1,Math.hypot(f,s))
 const dx=(s*Math.cos(yaw)-f*Math.sin(yaw))*speed
 const dz=(-f*Math.cos(yaw)-s*Math.sin(yaw))*speed
 const pos=C.position
 if(clearPath(pos.x+dx,pos.z))pos.x+=dx
 if(clearPath(pos.x,pos.z+dz))pos.z+=dz
 pace+=Math.hypot(dx,dz)
 pos.y=1.63+(reduce?0:.013*Math.sin(8*pace))
 face()
}

function setView(i){
 if(walking)leaveWalk()
 selected=i;hint.hidden=true
 ;[$('World'),$('TV')].forEach((b,j)=>b.setAttribute('aria-pressed',i===j))
 if(i>=0)flight={pos:C.position.clone(),aim:aim.clone(),fov:lens,start:performance.now(),end:presets[i]}
 else flight=null
}
$('World').onclick=()=>setView(0)
$('TV').onclick=()=>setView(1)
actions.get(cabinet).f=()=>selected===1?list.showModal():home()
actions.get(crt).f=()=>selected!==1?home():active===-1?list.showModal():$('expand').click()
function hit(e){
 ray.setFromCamera({x:e.clientX/innerWidth*2-1,y:1-e.clientY/innerHeight*2},C)
 const hits=ray.intersectObjects(S.children,true)
 for(let h of hits){
 let o=h.object,found=null
 if(!o.isMesh||o.material===contact)continue
 let visible=true
 while(o){if(!o.visible){visible=false;break}if(!found&&actions.has(o))found=o;o=o.parent}
 if(visible)return found
 }
 return null
}
const pointers=new Map()
let start,travelled=false,pinch=0
const dist=()=>{const [a,b]=[...pointers.values()];return Math.hypot(a.x-b.x,a.y-b.y)}
function orbit(dx,dy,ratio=1){
 if(walking){yaw-=dx*.004;pitch=T.MathUtils.clamp(pitch-dy*.004,-1.39,1.39);lens=T.MathUtils.clamp(lens*ratio,42,83);face();return}
 
 const sph=new T.Spherical().setFromVector3(C.position.clone().sub(aim))
 sph.theta-=dx*.006
 sph.phi=T.MathUtils.clamp(sph.phi-dy*.005,.14,1.72)
 sph.radius=T.MathUtils.clamp(sph.radius*ratio,1.3,12)
 C.position.setFromSpherical(sph).add(aim)
 C.position.y=Math.max(.28,C.position.y)
 setView(-1)
}
stage.onpointerdown=e=>{
 window.wasOrbit=false;stage.setPointerCapture(e.pointerId)
 pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
 if(pointers.size===1){start=e;travelled=false}
 else {pinch=dist();travelled=true}
 tag.hidden=true;over=null
}
stage.onpointermove=e=>{
 const prev=pointers.get(e.pointerId)
 if(prev){
 const dx=e.clientX-prev.x,dy=e.clientY-prev.y
 pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
 if(pointers.size===2){window.wasOrbit=true;let d=dist();if(d>1&&pinch>1)orbit(0,0,pinch/d);pinch=d;return}
 if(Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>4)travelled=true
 if(travelled){window.wasOrbit=true;orbit(dx,dy);stage.style.cursor='grabbing'}
 return
 }
 if(e.pointerType==='touch'||flight)return
 over=hit(e)
 stage.style.cursor=over?'pointer':'grab'
 tag.hidden=!over
 if(over){tag.textContent=actions.get(over).label;tag.style.left=Math.min(innerWidth-132,e.clientX+13)+'px';tag.style.top=Math.max(6,e.clientY-42)+'px'}
}
stage.onpointerup=e=>{
 pointers.delete(e.pointerId);stage.style.cursor='grab'
 if(!travelled&&!flight&&!document.body.classList.contains('clean')){let o=hit(e);if(o)actions.get(o).f()}
}
stage.onpointercancel=e=>pointers.delete(e.pointerId)
stage.onpointerleave=()=>{tag.hidden=true;over=null}
stage.onwheel=e=>{e.preventDefault();orbit(0,0,Math.exp(T.MathUtils.clamp(e.deltaY,-180,180)*.0015))}
addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]')||!overlay.hidden||tv.classList.contains('big'))return
 if(e.key==='1')setView(0)
 if(e.key==='2')setView(1)
 if(e.key.startsWith('Arrow'))orbit(({ArrowLeft:-16,ArrowRight:16})[e.key]||0,({ArrowUp:-16,ArrowDown:16})[e.key]||0)
})
function screen(){
 let c=video.getContext('2d')
 const phosphor=c.createRadialGradient(465,221,15,480,300,608)
 phosphor.addColorStop(0,'#278dcc');phosphor.addColorStop(.83,'#0a5089');phosphor.addColorStop(1,'#102551')
 c.fillStyle=active===5?'#00ff00':phosphor;c.fillRect(0,0,960,600)
 if(active!==5){
 c.drawImage($('canvas'),0,0,960,600)
 if(active<0){
 c.fillStyle='#defaff';c.textAlign='center';c.font='bold 115px Arial';c.fillText($('word').textContent,480,362,855)
 c.font='38px monospace';c.fillStyle='#85dfff';c.fillText('S E L E C T   D I S C',480,473)
 }
 c.fillStyle='#03102c3d';for(let y=1;y<600;y+=7)c.fillRect(0,y,960,2)
 }
 vm.map.needsUpdate=true
}
let prevTime=-100,lastActive,boardOpen=true
function animate(ms){
 requestAnimationFrame(animate)
 if(ms-prevTime<30&&!flight&&!pointers.size)return
 const dt=Math.min(.1,(ms-prevTime)/1000);prevTime=ms
 if(walking)step(dt)
 if(flight){
 const f=reduce?1:T.MathUtils.clamp((ms-flight.start)/710,0,1),k=f*f*(3-2*f)
 const {pos,aim:target,fov,end}=flight
 C.position.lerpVectors(pos,end[0],k)
 aim.lerpVectors(target,end[1],k)
 lens=T.MathUtils.lerp(fov,end[2],k)
 if(f>=1){C.position.copy(end[0]);aim.copy(end[1]);flight=null}
 }
 const portrait=Math.min(1,innerWidth/innerHeight/1.52)
 C.fov=Math.min(110,Math.atan(Math.tan(lens*Math.PI/360)/portrait)*360/Math.PI)
 C.updateProjectionMatrix();C.lookAt(aim)
 left.visible=C.position.x>-3.69
 right.visible=C.position.x<3.69
 back.visible=C.position.z>-3.87
 roof.visible=C.position.y<4.13
 entry.visible=walking||C.position.z<aim.z-.05
 decorate()
 const drawing=!!document.querySelector('dialog[aria-label="Whiteboard"][open]')
 if(boardOpen&&!drawing)bm.map.needsUpdate=true
 if(drawing)draft.visible=false
 boardOpen=drawing
 if(!reduce){
 tail.rotation.y=.35*Math.sin(ms*.002)
 dust.position.y=.12*Math.sin(ms*.00041)
 }
 cat.rotation.x=Math.max(0,1-(ms-pet)/1100)*.21*Math.sin((ms-pet)*.012)
 cat.position.y=.79+.16*Math.max(0,1-(ms-pet)/540)*Math.abs(Math.sin((ms-pet)*.009))
 games.forEach((o,i)=>{o.position.z=T.MathUtils.lerp(o.position.z,over===o||active===i?.914:.772,Math.min(1,dt*13))})
 ui.hidden=selected!==1&&!(walking&&C.position.x<-.74&&Math.abs(C.position.z-.42)<2.6)
 if(active!==lastActive){
 $('play3').hidden=$('stop3').hidden=active<0
 lastActive=active
 }
 const coord=V(-2.74,.996,.63).project(C)
 $('slot').style.left=50*(1+coord.x)+'%';$('slot').style.top=50*(1-coord.y)+'%'
 if(!overlay.hidden||tv.classList.contains('big')||drawing)return
 screen();if(active===5)renderer.render(S,C);else picture()
}
requestAnimationFrame(animate)
