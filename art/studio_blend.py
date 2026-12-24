import bpy as b, json,math
from mathutils import Matrix, Vector
b.ops.wm.read_factory_settings(use_empty=True)
s=b.context.scene
s.render.engine='CYCLES';s.cycles.samples=64;s.cycles.use_denoising=False;s.cycles.max_bounces=5
s.render.resolution_x=1920;s.render.resolution_y=1080;s.render.resolution_percentage=100
s.world=b.data.worlds.new('Night');s.world.color=(.027,.045,.115)
s.view_settings.view_transform='AgX'
data=json.load(open('build/stage.json'))
mats={};collections={};shapes={}
def link(o,k):
 if k not in collections:
  coll=b.data.collections.new(k.title());collections[k]=coll;s.collection.children.link(coll)
 collections[k].objects.link(o)
def triple(arr,n=3):
 return [arr[i:i+n] for i in range(0,len(arr),n)]
for i,d in data['mats'].items():
 m=b.data.materials.new('Screen print' if d['glow'] else 'Artwork' if d['path'] else d['style'] or 'Bulb')
 mats[int(i)]=m;m.use_nodes=True;m.diffuse_color=(*d['c'],1)
 t=m.node_tree;bs=t.nodes.get('Principled BSDF');bs.inputs['Base Color'].default_value=m.diffuse_color
 bs.inputs['Roughness'].default_value=d.get('r',.68)
 if d['path']:
  img=t.nodes.new('ShaderNodeTexImage');img.location=(-620,370);img.image=b.data.images.load(d['path']);img.image.pack()
  t.links.new(img.outputs[0],bs.inputs['Base Color']);t.links.new(img.outputs[1],bs.inputs['Alpha'])
  if d['glow'] or d['lit']:t.links.new(img.outputs[0],bs.inputs['Emission Color'])
 elif d['lit']:bs.inputs['Emission Color'].default_value=m.diffuse_color
 else:
  tc=t.nodes.new('ShaderNodeTexCoord');tc.location=(-1150,-30)
  scale=t.nodes.new('ShaderNodeVectorMath');scale.operation='MULTIPLY';scale.location=(-935,-35)
  scale.inputs[1].default_value=(1,14,16) if d['style']=='oak' else (1,1,1)
  t.links.new(tc.outputs['Object'],scale.inputs[0])
  noise=t.nodes.new('ShaderNodeTexNoise');noise.location=(-724,-40);noise.inputs['Scale'].default_value=4 if d['style']=='oak' else 84
  t.links.new(scale.outputs[0],noise.inputs['Vector'])
  bump=t.nodes.new('ShaderNodeBump');bump.location=(-411,-170);bump.inputs['Strength'].default_value=.21;bump.inputs['Distance'].default_value=.008
  t.links.new(noise.outputs[0],bump.inputs['Height']);t.links.new(bump.outputs[0],bs.inputs['Normal'])
  ramp=t.nodes.new('ShaderNodeValToRGB');ramp.location=(-434,164)
  for el,x in zip(ramp.color_ramp.elements,[.48,1.49]):el.color=(*(v*x for v in d['c']),1)
  t.links.new(noise.outputs[0],ramp.inputs[0]);t.links.new(ramp.outputs[0],bs.inputs['Base Color'])
 if d['lit'] or d['glow']:bs.inputs['Emission Strength'].default_value=1.1 if d['glow'] else 2 if d['path'] else 3
axis=Matrix.Rotation(math.pi/2,4,'X')
for d in data['objects']:
 if 'light' in d:
  l=b.data.lights.new('Practical','POINT');l.energy=d['light']*21;l.color=d['c'];l.shadow_soft_size=.235
  o=b.data.objects.new('Night lights',l);o.location=axis@Vector(d['p']);link(o,'Lighting')
  if d['light']==1.7:o.hide_viewport=o.hide_render=True
  continue
 key=(d['g'],d['m'])
 if key not in shapes:
  g=data['shapes'][str(key[0])];m=b.data.meshes.new(d['name'])
  verts=triple(g['p']);ids=g['idx'] or list(range(len(verts)))
  m.from_pydata(verts,[],triple(ids));m.update()
  if g['uv']:
   uv=m.uv_layers.new();uv.data.foreach_set('uv',[g['uv'][j*2+k] for j in ids for k in range(2)])
  m.materials.append(mats[key[1]]);shapes[key]=m
 o=b.data.objects.new(d['name'],shapes[key])
 link(o,d['collection'])
 o.matrix_world=axis@Matrix(triple(d['matrix'],4)).transposed()
 o.hide_render=o.hide_viewport=not d['visible']
for name,p,a,f in [('TV',(.51,1.67,1.02),(-3.2,1.61,.42),56),('Room',(-.069,1.955,6.67),(.08,1.346,0),52)]:
 cam=b.data.cameras.new(name);cam.lens=36/(2*16/9*math.tan(math.radians(f/2)));cam.clip_start=.04
 o=b.data.objects.new(name,cam);link(o,'Cameras');o.location=axis@Vector(p);o.rotation_euler=(axis@Vector(a)-o.location).to_track_quat('-Z','Y').to_euler();s.camera=o
for area in b.context.screen.areas:
 if area.type=='VIEW_3D':
  sp=area.spaces.active;sp.region_3d.view_perspective='CAMERA';sp.overlay.show_overlays=False;sp.shading.color_type='TEXTURE';sp.shading.show_cavity=True
s.use_nodes=True
tree=s.node_tree;g=tree.nodes.new('CompositorNodeGlare');g.glare_type='FOG_GLOW';g.threshold=1.4;g.size=7;g.location=(180,100)
tree.nodes['Composite'].location=(510,100);tree.links.new(tree.nodes['Render Layers'].outputs[0],g.inputs[0]);tree.links.new(g.outputs[0],tree.nodes['Composite'].inputs[0])
s.render.filepath='//Studio.png'
b.context.preferences.filepaths.save_version=0
b.ops.wm.save_as_mainfile(filepath=b.path.abspath(str(__import__('pathlib').Path('build/JRYRENG.blend').resolve())),compress=True)
