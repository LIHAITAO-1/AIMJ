import json, math, os, random, sys
from pathlib import Path
import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
job_dir = Path(args[0]).resolve()
job = json.loads(Path(args[1]).read_text(encoding='utf-8'))
prompt = job['prompt']
seed = int(job.get('seed', 42))
random.seed(seed)

bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
for datablocks in (bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.cameras, bpy.data.lights):
    pass

def material(name, color):
    m=bpy.data.materials.new(name); m.diffuse_color=(*color,1); m.use_nodes=True
    bs=m.node_tree.nodes.get('Principled BSDF'); bs.inputs['Base Color'].default_value=(*color,1); bs.inputs['Roughness'].default_value=.88
    return m
clay=material('Blockout | warm white',(0.78,.80,.82)); bright=material('Blockout | highlight',(.94,.95,.96)); gray=material('Blockout | structural gray',(.48,.52,.56)); dark=material('Blockout | details',(.20,.23,.27))

def cube(name, loc, scale, mat=clay, bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc); o=bpy.context.object; o.name=name; o.dimensions=scale; bpy.ops.object.transform_apply(location=False, rotation=False, scale=True); o.data.materials.append(mat)
    if bevel:
        b=o.modifiers.new('Blockout edge bevel','BEVEL'); b.width=bevel; b.segments=2; o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    return o

def ico(name, loc, scale, mat=clay, sub=1):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub,radius=1,location=loc); o=bpy.context.object; o.name=name; o.scale=scale; o.data.materials.append(mat); return o

def cylinder(name, loc, radius, depth, mat=gray, verts=16, rot=(0,0,0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts,radius=radius,depth=depth,location=loc,rotation=rot); o=bpy.context.object; o.name=name; o.data.materials.append(mat); return o

def rod(name,a,b,r,mat=gray):
    v1,v2=Vector(a),Vector(b); d=v2-v1; bpy.ops.mesh.primitive_cylinder_add(vertices=10,radius=r,depth=d.length,location=(v1+v2)/2); o=bpy.context.object; o.name=name; o.rotation_mode='QUATERNION'; o.rotation_quaternion=d.to_track_quat('Z','Y'); o.data.materials.append(mat); return o

def sphere(name, loc, scale, mat=clay, segments=16, rings=10):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, radius=1, location=loc)
    obj=bpy.context.object; obj.name=name; obj.scale=scale; obj.data.materials.append(mat); return obj

p=prompt.lower()
is_road=any(w in p for w in ['road','street','bus','car','vehicle','汽车','公交','道路','马路','车辆','停车'])
has_building=any(w in p for w in ['building','house','station','shop','office','architecture','建筑','房屋','车站','商店','大楼','空间'])
has_person=any(w in p for w in ['person','people','woman','man','character','figure','human','人物','女人','男人','角色','人'])
has_trees=any(w in p for w in ['tree','forest','park','garden','树','森林','公园','花园'])
has_shelter=any(w in p for w in ['bus','stop','station','shelter','公交','站台','车站','候车'])
# 铺设地面，并组装清晰可辨的基础白模布局。
cube('Ground',(0,0,-.24),(26,20,.45),bright,.04)
if is_road:
    cube('Road',(0,-3,.01),(25,7,.12),gray)
    for x in range(-11,12,4): cube('Lane marking',(x,-3,.09),(1.7,.12,.025),bright,.008)
    for x in (-10,10):
        cylinder('Street light pole',(x,-1.0,3.0),.055,6.0,gray,12)
        rod('Street light arm',(x,-1.0,5.65),(x,-1.65,5.9),.05,gray)
        sphere('Street light shade',(x,-1.70,5.84),(.24,.18,.09),bright)
    cube('Sidewalk',(0,1.3,.10),(25,1.6,.25),bright,.025)
if has_building:
    # 根据提示词关键词生成通用体块；白模不会进行摄影测量式的精确重建。
    for i in range(3):
        x=-7.0+i*6.8; levels=2+(i%3)
        cube(f'Building mass {i+1}',(x,6,levels*.72),(4.3,3.8,levels*1.44),clay,.10)
        for floor in range(levels):
            for side in (-1,1):
                wx=x+side*1.05; wz=floor*1.42+.85
                cube('Facade recessed window',(wx,4.045,wz),(.90,.045,.72),gray,.025)
                cube('Facade window mullion',(wx,4.01,wz),(.045,.035,.70),bright,.01)
                cube('Facade window transom',(wx,4.01,wz),(.86,.035,.04),bright,.01)
                cube('Facade sill',(wx,3.98,wz-.39),(.98,.13,.09),bright,.02)
        cube('Facade entrance',(x,4.015,.72),(.82,.055,1.42),gray,.035)
        cube('Facade entrance door',(x,3.975,.70),(.65,.035,1.24),bright,.025)
        cube('Facade roof coping',(x,6,levels*1.44+.07),(4.5,4.0,.16),bright,.04)
if has_shelter:
    for x in (-2.8,2.8):
        cylinder('Shelter post',(x,1.25,1.55),.07,3.0,gray,16)
        cube('Shelter foot plate',(x,1.25,.12),(.34,.34,.08),dark,.025)
    cube('Shelter canopy',(0,1.25,3.12),(6.4,2.0,.18),bright,.06)
    cube('Shelter fascia',(0,.25,3.02),(6.3,.10,.24),gray,.025)
    for y in (.55,1.25,1.95):
        cube('Shelter glass panel',(0,y,1.75),(5.45,.035,2.35),bright,.015)
    for x in (-1.2,0,1.2): cube('Shelter glass mullion',(x,.50,1.75),(.045,.06,2.4),gray,.012)
    cube('Shelter bench',(0,1.72,.78),(3.5,.42,.14),clay,.04)
    cube('Shelter bench back',(0,1.91,1.13),(3.5,.10,.56),bright,.04)
    for x in (-1.2,0,1.2): cube('Shelter bench support',(x,1.72,.48),(.08,.30,.48),gray,.02)
    cube('Stop sign',(2.48,.40,2.35),(.48,.08,.68),bright,.035)
    for z in (2.18,2.34,2.50): cube('Stop sign lettering bar',(2.48,.35,z),(.24,.025,.025),dark,.008)
if has_trees:
    for x in (-10,-5,5,10):
        cylinder('Tree trunk',(x,3.0,1.25),.16,2.5,gray,12)
        rod('Tree branch left',(x,3.0,1.65),(x-.65,3.0,2.55),.09,gray)
        rod('Tree branch right',(x,3.0,1.75),(x+.65,3.0,2.60),.09,gray)
        ico('Tree canopy center',(x,3.0,3.0),(1.0,1.0,1.15),bright,2)
        ico('Tree canopy left',(x-.62,3.0,2.65),(.66,.72,.72),bright,1)
        ico('Tree canopy right',(x+.62,3.0,2.72),(.68,.72,.78),bright,1)
person_root=None
if has_person:
    px,py=4.0,1.2
    person_root=bpy.data.objects.new('Person | boarding animation root',None); bpy.context.collection.objects.link(person_root); person_root.location=(px,py,0)
    person_parts=[]
    person_parts.append(ico('Blockout person | head',(px,py,1.66),(.19,.19,.23),bright,2))
    person_parts.append(ico('Blockout person | torso',(px,py,1.12),(.29,.21,.42),clay,2))
    person_parts.append(cube('Blockout person | hips',(px,py,.76),(.42,.32,.20),clay,.05))
    for dx in (-.11,.11): person_parts.append(rod('Blockout person | leg',(px+dx,py,.7),(px+dx,py,.12),.065))
    person_parts.append(rod('Blockout person | arm L',(px-.2,py,1.3),(px-.32,py-.12,.96),.06,bright)); person_parts.append(rod('Blockout person | arm R',(px+.2,py,1.3),(px+.32,py-.12,.96),.06,bright))
    person_parts.append(sphere('Person | neck',(px,py,1.40),(.09,.09,.11),clay))
    person_parts.append(sphere('Person | nose',(px,py-.185,1.66),(.045,.065,.055),bright,12,8))
    for dx in (-.075,.075): person_parts.append(sphere('Person | eye',(px+dx,py-.168,1.72),(.025,.018,.025),dark,10,6))
    person_parts.append(cube('Person | jacket front',(px,py-.205,1.13),(.30,.025,.31),bright,.018))
    person_parts.append(cube('Person | belt',(px,py-.01,.83),(.37,.34,.055),gray,.018))
    for dx in (-.11,.11):
        person_parts.append(sphere('Person | shoe',(px+dx,py-.10,.12),(.10,.20,.075),dark))
        person_parts.append(sphere('Person | knee',(px+dx,py,.47),(.075,.075,.085),bright))
    for dx in (-.32,.32):
        person_parts.append(sphere('Person | hand',(px+dx,py-.12,.94),(.075,.075,.08),bright))
    for part in person_parts:
        part.parent=person_root; part.matrix_parent_inverse=person_root.matrix_world.inverted()
if any(w in p for w in ['car','vehicle','汽车','车辆','轿车','公交']):
    car_root=bpy.data.objects.new('Vehicle | animated root',None); bpy.context.collection.objects.link(car_root)
    parts=[]
    parts.append(cube('Vehicle chassis',(0,0,.43),(3.95,1.72,.22),gray,.10))
    parts.append(cube('Vehicle lower body',(0,0,.76),(4.35,1.86,.68),clay,.24))
    parts.append(cube('Vehicle hood',(1.30,0,1.02),(1.12,1.72,.13),bright,.10))
    parts.append(cube('Vehicle trunk',(-1.57,0,1.00),(.78,1.70,.12),bright,.08))
    parts.append(cube('Vehicle cabin',(-.35,0,1.39),(2.23,1.48,.76),bright,.22))
    parts.append(cube('Vehicle windshield',(.79,0,1.43),(.055,1.32,.56),gray,.025))
    parts.append(cube('Vehicle rear glass',(-1.48,0,1.43),(.055,1.28,.52),gray,.025))
    for side in (-1,1):
        for x in (-.91,.18):
            parts.append(cube('Vehicle side window',(x,side*.755,1.48),(.92,.035,.43),gray,.035))
            parts.append(cube('Vehicle window divider',(x+.48,side*.78,1.48),(.045,.055,.50),dark,.012))
        for x in (-1.35,1.30):
            parts.append(cylinder('Vehicle tire',(x,side*.94,.49),.39,.20,dark,24,(math.pi/2,0,0)))
            parts.append(cylinder('Vehicle wheel hub',(x,side*1.055,.49),.22,.035,bright,20,(math.pi/2,0,0)))
            parts.append(cylinder('Vehicle hub center',(x,side*1.08,.49),.075,.04,gray,16,(math.pi/2,0,0)))
        parts.append(cube('Vehicle bumper',(2.17,side*.01,.58),(.20,1.90,.18),bright,.05))
        parts.append(cube('Vehicle side mirror',(.67,side*.99,1.28),(.28,.20,.13),gray,.045))
        parts.append(cube('Vehicle rocker panel',(0,side*.91,.59),(1.35,.08,.13),bright,.025))
    for y in (-.61,.61):
        parts.append(sphere('Vehicle headlight',(2.16,y,.91),(.07,.24,.13),bright))
        parts.append(cube('Vehicle tail light',(-2.17,y,.88),(.07,.24,.25),gray,.025))
    parts.append(cube('Vehicle front grille',(2.20,0,.72),(.07,.62,.28),dark,.025))
    for z in (.64,.72,.80): parts.append(cube('Vehicle grille slat',(2.245,0,z),(.025,.48,.025),bright,.008))
    parts.append(cube('Vehicle license plate',(2.22,0,.52),(.035,.42,.11),bright,.015))
    for side in (-1,1):
        parts.append(cube('Vehicle door seam',(0,side*.936,.91),(.025,.012,.44),gray,.005))
        parts.append(cube('Vehicle door handle',(-.25,side*.95,1.09),(.22,.035,.045),dark,.015))
    approach=max(18,int(job['frames']*.26)); stop=int(job['frames']*.40); leave=int(job['frames']*.65)
    for o in parts: o.parent=car_root
    wheels=[o for o in parts if o.name.startswith('Vehicle tire')]
    for wheel in wheels:
        for frame,x in ((1,-10),(approach,0),(stop,2),(leave,2),(job['frames'],10)):
            wheel.rotation_euler[1]=-(x+10)/.38; wheel.keyframe_insert('rotation_euler',index=1,frame=frame)
    door_hinge=bpy.data.objects.new('Vehicle passenger door | hinge',None); bpy.context.collection.objects.link(door_hinge); door_hinge.parent=car_root; door_hinge.location=(.52,.92,.95)
    door=cube('Vehicle passenger door',(0,0,0),(1.10,.10,.64),clay,.04); door.parent=door_hinge; door.location=(-.53,.04,0)
    window=cube('Vehicle passenger door window',(0,0,0),(.90,.045,.38),gray,.025); window.parent=door_hinge; window.location=(-.53,.07,.50)
    for frame,x in ((1,-10),(approach,0),(stop,2),(leave,2),(job['frames'],10)):
        car_root.location=(x,-3.0,0); car_root.keyframe_insert('location',frame=frame)
    open_frame=int(job['frames']*.44); close_frame=int(job['frames']*.62)
    for frame,angle in ((1,0),(open_frame,0),(open_frame+8,math.radians(-68)),(close_frame-7,math.radians(-68)),(close_frame,0),(job['frames'],0)):
        door_hinge.rotation_euler[2]=angle; door_hinge.keyframe_insert('rotation_euler',index=2,frame=frame)
    if person_root:
        # 车辆停稳后，人物走到车门旁、进入车厢，并在关门后隐藏。
        for frame,loc,scale in ((1,(px,py,0),(1,1,1)),(int(job['frames']*.45),(px,py,0),(1,1,1)),(int(job['frames']*.49),(3.85,-.65,0),(1,1,1)),(int(job['frames']*.54),(3.55,-1.75,0),(1,1,1)),(int(job['frames']*.58),(3.55,-2.2,0),(.03,.03,.03)),(job['frames'],(3.55,-2.2,0),(.03,.03,.03))):
            person_root.location=loc; person_root.scale=scale; person_root.keyframe_insert('location',frame=frame); person_root.keyframe_insert('scale',frame=frame)
# 将上传的源图片作为参考图嵌入可编辑工程，但不参与渲染。
refs=bpy.data.collections.new('Image references | not part of render'); bpy.context.scene.collection.children.link(refs)
for index, path in enumerate(job.get('images', []),1):
    try:
        image=bpy.data.images.load(path, check_existing=True)
        empty=bpy.data.objects.new(f'Reference image {index} | {Path(path).name}',None); empty.empty_display_type='IMAGE'; empty.data=image; empty.empty_display_size=3; empty.location=(0,0,0); refs.objects.link(empty); empty.hide_render=True
    except Exception as exc: print(f'Could not attach reference {path}: {exc}')
# 通过时间轴摄影机标记切换三个不同的镜头段落。
def shot_camera(name, camera_keys, lens=40):
    bpy.ops.object.empty_add(type='PLAIN_AXES',location=(0,0,1)); aim=bpy.context.object; aim.name=name+' aim'
    bpy.ops.object.camera_add(location=camera_keys[0][1]); cam=bpy.context.object; cam.name=name; cam.data.lens=lens; cam.data.sensor_width=36
    track=cam.constraints.new('TRACK_TO'); track.target=aim; track.track_axis='TRACK_NEGATIVE_Z'; track.up_axis='UP_Y'
    for f,loc,gaze in camera_keys:
        cam.location=loc; cam.keyframe_insert('location',frame=f); aim.location=gaze; aim.keyframe_insert('location',frame=f)
    return cam
frames=int(job['frames']); smoke=job.get('render_mode')=='cpu_smoke'; scene=bpy.context.scene; scene.frame_start=1; scene.frame_end=frames; scene.render.fps=int(job.get('fps',24)); scene.render.resolution_x=320 if smoke else (854 if job.get('quality')=='draft' else 1280); scene.render.resolution_y=180 if smoke else (480 if job.get('quality')=='draft' else 720); scene.render.resolution_percentage=100; f2=max(2,int(frames*.40)); f3=max(f2+1,int(frames*.66))
cam1=shot_camera('Camera A | approach',[(1,(-9,-11,6),(0,-.5,1)),(f2,(-7,-11,5.5),(1,-.5,1))],lens=36)
cam2=shot_camera('Camera B | boarding',[(f2+1,(9,7,4.5),(1,-1,1)),(f3,(8,7,4.2),(1,-1,1))],lens=32)
cam3=shot_camera('Camera C | departure',[(f3+1,(-4,-13,7),(4,-2,1)),(max(f3+2,frames),(9,-14,8),(8,-2,1))],lens=40)
scene.camera=cam1
for frame,camera,label in ((1,cam1,'Approach'),(f2+1,cam2,'Boarding'),(f3+1,cam3,'Departure')):
    marker=scene.timeline_markers.new(label,frame=frame); marker.camera=camera
bpy.ops.object.light_add(type='AREA',location=(0,-4,13)); key=bpy.context.object; key.data.energy=1800; key.data.shape='DISK'; key.data.size=10; key.rotation_euler=(math.radians(18),0,math.radians(-8))
bpy.ops.object.light_add(type='AREA',location=(-8,5,8)); fill=bpy.context.object; fill.data.energy=900; fill.data.size=8
scene.world.color=(.72,.75,.78); scene.render.engine='CYCLES'; scene.cycles.samples=1 if smoke else (8 if job.get('quality')=='draft' else 16); scene.cycles.device='CPU' if smoke else 'GPU'; scene.render.image_settings.file_format='PNG'; frames_dir=job_dir/'frames'; frames_dir.mkdir(parents=True,exist_ok=True); scene.render.filepath=str(frames_dir/'frame_'); scene.view_settings.view_transform='AgX'
# GPU 正式任务要求检测到 CUDA/OptiX；CPU 冒烟测试明确切换到低采样 CPU 渲染。
if not smoke:
    prefs=bpy.context.preferences.addons['cycles'].preferences
    try: prefs.compute_device_type='OPTIX'
    except Exception: prefs.compute_device_type='CUDA'
    prefs.get_devices()
    gpu_devices=[device for device in prefs.devices if device.type in {'OPTIX','CUDA'}]
    if not gpu_devices: raise RuntimeError('未检测到受支持的 NVIDIA OptiX/CUDA 设备')
    for device in prefs.devices: device.use=(device.type in {'OPTIX','CUDA'})
    print('Cycles devices:',[(d.name,d.type,d.use) for d in prefs.devices])
else:
    print('CPU smoke mode: rendering one low-resolution frame without a GPU')
scene.frame_set(1)
try: bpy.ops.file.pack_all()
except Exception as exc: print('Could not pack reference files:',exc)
bpy.ops.wm.save_as_mainfile(filepath=str(job_dir/'scene.blend'))
# 交换格式导出车辆停靠时的整洁静帧；可编辑工程仍从动画起始帧开始。
scene.frame_set(max(1,int(frames*.40)))
bpy.ops.export_scene.gltf(filepath=str(job_dir/'model.glb'),export_format='GLB',export_animations=False)
try: bpy.ops.wm.obj_export(filepath=str(job_dir/'model.obj'),export_selected_objects=False)
except Exception: bpy.ops.export_scene.obj(filepath=str(job_dir/'model.obj'),use_selection=False)
try: bpy.ops.wm.stl_export(filepath=str(job_dir/'model.stl'),export_selected_objects=False)
except Exception: bpy.ops.export_mesh.stl(filepath=str(job_dir/'model.stl'),use_selection=False)
scene.frame_set(1)
bpy.ops.render.render(animation=True)
