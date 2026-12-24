import bpy as b, math, random,json
from math import *
from mathutils import Vector
b.ops.wm.read_factory_settings(use_empty=True)
random.seed(28)
rand=random.uniform
models={}
def part(name):
 global group
 group=name;models[group]=[]
def surface(name,col,rings,wrap=True,closed=False,solid=0):
 w=len(rings[0]);v=[(x,-z,y) for row in rings for x,y,z in row];f=[]
 for i in range(len(rings)-1):
  for j in range(w if wrap else w-1):
   a=i*w+j;d=i*w+(j+1)%w
   f.append((a,a+w,d+w,d))
 if closed:f.extend([tuple(range(w)),tuple(range(len(v)-1,len(v)-w-1,-1))])
 m=b.data.meshes.new(name);m.from_pydata(v,[],f);m.update()
 o=b.data.objects.new(name,m);b.context.collection.objects.link(o)
 if solid:
  md=o.modifiers.new('Cloth thickness','SOLIDIFY');md.thickness=solid
  b.context.view_layer.update();m=o.evaluated_get(b.context.evaluated_depsgraph_get()).data
 m.calc_loop_triangles()
 models[group].append([name,col,[round(t*10000) for p in m.vertices for t in (p.co.x,p.co.z,-p.co.y)],[j for tri in m.loop_triangles for j in tri.vertices]])
def loft(name,col,rows,n=12):
 surface(name,col,[[(x+w*cos(a*tau/n),y,z+d*sin(a*tau/n)) for a in range(n)]for y,x,z,w,d in rows],closed=True)
def tube(name,col,pts,r,n=7):
 rows=[];up=Vector((0,0,1))
 for i,p in enumerate(pts):
  t=(Vector(pts[min(i+1,len(pts)-1)])-Vector(pts[max(0,i-1)])).normalized()
  if abs(up.dot(t))>.99:up=Vector((0,1,0))
  u=t.cross(up).normalized();up=u.cross(t).normalized()
  rows.append([Vector(p)+(u*cos(a*tau/n)+up*sin(a*tau/n))*(r[i] if type(r)==list else r) for a in range(n)])
 surface(name,col,rows,closed=True)
def ball(name,col,x,y,z,w,h,d,n=10):
 loft(name,col,[(y+h*sin(a),x,z,w*cos(a),d*cos(a)) for a in [-1.56,-.91,-.4,.14,.68,1.1,1.56]],n)
part('Window seat')
for i,(x,col) in enumerate([(-2.42,'#44547a'),(-1.78,'#a64549'),(-1.3,'#425d7a')]):
 rows=[]
 for j in range(17):
  a=j*pi/8;row=[]
  for k in range(17):
   u=k/8-1;v=cos(a);h=sin(a)
   d=(1-u*u)**.57
   row.append((x+u*(.47-.072*v*v)+.128*v*(-1)**i,1.36+v*(.37-.047*d)-.08*u,.57+i*.076+h*(.21*d+.015)+.043*cos(u*16)*v**6-.16*v))
  rows.append(row)
 surface('Envelope cushion',col,rows,False)
 for j in [0,8]:tube('Piping','#8795b1',rows[j],.008,4)
def blanket(coat):
 rows=[]
 for j in range(32):
  t=j/31;r=[]
  for k in range(31):
   u=k/30
   f=.054*sin(u*22+2*t)+.027*cos(u*47+3*t)+.03*sin(11*u-5*t)
   if coat:
    a=min(1,t*3)*pi
    r.append((-.47+u*.77+.14*t*sin(t*6+u),1.885+.19*sin(a)-max(0,t-.34)*(1.46+.13*cos(10*u))+.62*f,.49-.211*cos(a)+f-.18*t*t))
   else:
    a=min(1,max(0,t-.36)*5)*pi*.5
    r.append((-1.38+1.29*u+.51*t+.033*sin(20*u+t),1.03+.21*(1-min(1,t*3))-.16*(1-cos(a))-max(0,t-.55)*(1.56+.22*cos(8*u))+f*cos(a),.46+min(.36,t)*1.32+.164*sin(a)+f*sin(a)))
  rows.append(r)
 surface('Falling folds','#873c56' if coat else '#52618a',rows,False,solid=.014)
 for j in [26,28,30]:tube('Woven border','#da795f' if coat else '#aeb6ce',[(x,y,z+.016) for x,y,z in rows[j]],.007 if j!=28 else .015,4)
 for k in [0,30]:tube('Hem','#293048',[r[k] for r in rows],.009,4)
blanket(False)
part('Varsity')
blanket(True)
for i in [-1,1]:
 pts=[(-.12+i*(.32+.16*sin(t*pi)),1.96-t*1.03,.51+.12*sin(t*pi)+.09*t)for t in [j/14 for j in range(15)]]
 tube('Sleeve','#79344d',pts,[.13+.015*sin(3*j)-.038*j/15 for j in range(15)],10)
 tube('Rib cuff','#2b273e',pts[-2:],.105)
ball('Hood','#89394c',-.08,1.95,.6,.34,.18,.22)
part('Mouse')
fur='#191b30'
loft('Feline silhouette',fur,[(.013,0,0,.238,.17),(.08,0,0,.255,.195),(.24,-.034,0,.238,.182),(.45,.018,.027,.154,.14),(.52,.027,.04,.16,.145),(.66,.026,.06,.113,.125)])
ball('Head',fur,.034,.698,.084,.192,.163,.172)
for k in [-1,1]:
 loft('Ears',fur,[(.74,.034+k*.112,.078,.087,.094),(.815,.034+k*.121,.07,.062,.055),(.949,.034+k*.173,.043,.007,.006)],6)
 ball('Haunch',fur,.144*k,.127,-.022,.128,.128,.179)
 tube('Forepaw',fur,[(k*.085,.41,.105),(k*.093,.245,.15),(k*.096,.067,.18),(k*.1,.047,.224)],[.065,.049,.044,.057])
 ball('Amber eye','#f6c05a',.034+.077*k,.704,.232,.035,.027,.021)
 ball('Pupil','#141426',.034+.077*k,.704,.249,.007,.024,.005)
part('Tail')
tube('Curl',fur,[(.02,.07,0),(.25,.06,.04),(.42,.054,.154),(.416,.045,.3),(.303,.027,.398),(.25,-.11,.44),(.21,-.29,.45),(.236,-.412,.45),(.32,-.46,.44)],[.064,.055,.05,.048,.045,.044,.041,.039,.027])
part('Ivy')
loft('Thrown clay','#85584c',[(0,0,0,.19,.19),(.02,0,0,.216,.216),(.358,0,0,.287,.287),(.371,0,0,.31,.31),(.412,0,0,.31,.31),(.412,0,0,.269,.269)],20)
for j in range(12):
 a=j*2.4
 def vine(t):return ((.098+.39*sin(t*2.08))*cos(a)+.04*sin(10*t),.389+.33*sin(t*3.8)-max(0,t-.53)**1.2*(2.3 if j%3==0 else .5),(.1+.41*sin(t*2))*sin(a))
 pts=[vine(i/10) for i in range(11)]
 tube('Vine','#375433',pts,.009,4)
 for i in range(2,11,2):
  p=Vector(pts[i]);q=a+(-1)**(i//2)*.94;d=Vector((cos(q),.87-i*.179,sin(q))).normalized();u=Vector((-sin(q),0,cos(q)))
  v=Vector((0,1,0));s=rand(.76,1.2)
  surface('Folded leaf',random.choice(['#225344','#3c804d','#3b7146','#65853c']),[[p+(d*t+u*k*w+v*(h-.035*abs(k)))*s for k in [-1,0,1]] for t,w,h in [(0,.01,0),(.032,.089,.038),(.134,.107,.037),(.229,.062,.01),(.322,.001,-.045)]],False)
part('Pine')
loft('Shino bowl','#507786',[(.006,0,0,.164,.128),(.037,0,0,.16,.13),(.044,0,0,.22,.159),(.139,0,0,.294,.217),(.157,0,0,.295,.22),(.159,0,0,.251,.191)],18)
ball('Moss','#5f6737',0,.16,0,.251,.049,.192)
tube('Trunk','#593525',[(0,.178,0),(-.09,.26,0),(-.122,.313,0),(.051,.432,0),(.068,.5,0),(-.044,.63,0),(.046,.714,0)],[.073,.059,.042,.038,.031,.023,.009])
for i,(x,y,z) in enumerate([(-.285,.406,.019),(.272,.491,.01),(-.151,.618,-.04),(.062,.732,0),(.14,.594,.095)]):
 tube('Branch','#573829',[(-.083 if i==0 else .047,y-.105,0),(x*.87,y-.04,z),(x,y,z)],[.023,.014,.01])
 for j in range(19):
  a=rand(0,tau);r=rand(.01,.16)
  ball('Canopy',random.choice(['#47773a','#4a803d','#365a2d','#739640']),x+r*cos(a),y+.065-.42*r+rand(-.015,.018),z+r*sin(a),.091,.054,.081,6)
part('Studio phones')
for i in [-1,1]:
 for x,r,col in [(.293,.176,'#111121'),(.35,.182,'#373443'),(.39,.139,'#171932'),(.408,.092,'#796450')]:
  tube('Driver',col,[(i*x,.07,0),(i*(x+.044),.07,0)],r,20)
for z in [-.04,.04]:
 tube('Headband','#242332',[(.36*cos(a*pi/24),.094+.51*sin(a*pi/24),z) for a in range(25)],.036,8)
tube('Cable',fur,[(-.35,.03,0),(-.37,-.221,0),(-.334,-.45,.04),(-.22,-.47,.14),(-.097,-.386,.19),(-.017,-.113,.15)],.009)
part('Sneaker')
for k in [-1,1]:
 def shoe(x,y,z):return (x+.194*k+z*.23*k,y,z+.088*k)
 for levels,color in [([(0,.125),(.024,.153),(.098,.156)],'#ede0bc'),([(.101,.15),(.148,.15),(.202,.143)],'#a33341')]:
  surface('Vulcanised sole',color,[[shoe(w*cos(a*pi/10),y,.323*sin(a*pi/10))for a in range(20)] for y,w in levels],closed=True)
 for y in [.044,.086]:tube('Foxing','#302636',[shoe(.155*cos(a*pi/10),y,.324*sin(a*pi/10))for a in range(21)],.005,4)
 surface('Collar','#922f3a',[[shoe(w*cos(a*pi/8),y,z+d*sin(a*pi/8))for a in range(16)] for y,z,w,d in [(.177,0,.145,.317),(.227,-.026,.142,.233),(.365,-.151,.133,.144),(.398,-.167,.127,.129),(.4,-.167,.098,.1)]],closed=True)
 for i in range(6):
  tube('Lacing','#e8ddc9',[shoe(j*.086,.238+.023*i,.176-i*.033+j*.009*(-1)**i) for j in [-1,0,1]],.01)
json.dump(models,open('art/forms.json','w'),separators=(',',':'))
