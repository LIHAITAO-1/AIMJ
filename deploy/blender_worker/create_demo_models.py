from pathlib import Path
import json, math, struct
out=Path(__file__).with_name('fixtures'); out.mkdir(exist_ok=True)
boxes=[('Ground',(0,0,-.2),(14,10,.4),0),('Road',(0,-2.7,.02),(14,4,.08),1),('Sidewalk',(0,2.2,.1),(14,1.7,.2),0),('ShelterRoof',(0,3.6,3),(5.5,1.8,.18),0),('ShelterPostL',(-2.4,3.6,1.5),(.12,.12,3),2),('ShelterPostR',(2.4,3.6,1.5),(.12,.12,3),2),('Bench',(0,3.85,.72),(3,.42,.16),0),('CarBody',(0,-1.4,.72),(4,1.75,.62),0),('CarCabin',(-.25,-1.4,1.35),(2.2,1.4,.68),0),('PersonBody',(3.35,2.35,1),(.42,.34,.72),0),('PersonHead',(3.35,2.35,1.56),(.34,.34,.38),0),('TreeTrunk',(-5.2,4.6,1.2),(.24,.24,2.4),2),('TreeCanopy',(-5.2,4.6,3.2),(1.8,1.8,1.8),0),('TreeTrunk',(5.5,4.7,1.2),(.24,.24,2.4),2),('TreeCanopy',(5.5,4.7,3.2),(1.8,1.8,1.8),0)]
cube=[(-.5,-.5,-.5),(.5,-.5,-.5),(.5,.5,-.5),(-.5,.5,-.5),(-.5,-.5,.5),(.5,-.5,.5),(.5,.5,.5),(-.5,.5,.5)]
tris=[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]
obj=['# AIMJ 白模模拟结果：公交站场景']; stl=['solid aimj_demo']; offset=1
for name,center,size,material in boxes:
 cx,cy,cz=center; sx,sy,sz=size; vv=[(cx+x*sx,cy+y*sy,cz+z*sz) for x,y,z in cube]; obj += [f'o {name}']+[f'v {x} {y} {z}' for x,y,z in vv]
 for i in range(0,len(tris),3):
  ids=tris[i:i+3]; obj.append('f '+' '.join(str(offset+j) for j in ids)); a,b,c=[vv[j] for j in ids]; ab=[b[k]-a[k] for k in range(3)]; ac=[c[k]-a[k] for k in range(3)]; n=(ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]); d=math.sqrt(sum(q*q for q in n)) or 1; n=tuple(q/d for q in n); stl.append(f' facet normal {n[0]} {n[1]} {n[2]}'); stl.append('  outer loop'); stl += [f'   vertex {v[0]} {v[1]} {v[2]}' for v in (a,b,c)]; stl += ['  endloop',' endfacet']
 offset+=8
(out/'model.obj').write_text('\n'.join(obj)+'\n',encoding='utf8'); (out/'model.stl').write_text('\n'.join(stl+['endsolid aimj_demo'])+'\n',encoding='ascii')
# GLB 使用单独的立方体网格和节点变换，便于网页端交互预览。
views=[]; accessors=[]; binary=bytearray()
def add_view(data,target):
 while len(binary)%4: binary.append(0)
 off=len(binary); binary.extend(data); views.append({'buffer':0,'byteOffset':off,'byteLength':len(data),'target':target}); return len(views)-1
pos_view=add_view(b''.join(struct.pack('<3f',*v) for v in cube),34962); accessors.append({'bufferView':pos_view,'componentType':5126,'count':8,'type':'VEC3','min':[-.5,-.5,-.5],'max':[.5,.5,.5]})
idx_view=add_view(struct.pack('<36H',*tris),34963); accessors.append({'bufferView':idx_view,'componentType':5123,'count':36,'type':'SCALAR','min':[0],'max':[7]})
colors=[[.82,.84,.86,1],[.43,.47,.51,1],[.62,.65,.68,1]]
materials=[{'name':n,'pbrMetallicRoughness':{'baseColorFactor':c,'metallicFactor':0,'roughnessFactor':.88}} for n,c in zip(['白模','道路灰模','结构灰模'],colors)]
meshes=[]; nodes=[]
for i,(name,center,size,material) in enumerate(boxes):
 meshes.append({'name':name,'primitives':[{'attributes':{'POSITION':0},'indices':1,'material':material,'mode':4}]}); nodes.append({'name':name,'mesh':i,'translation':list(center),'scale':list(size)})
root={'asset':{'version':'2.0','generator':'AIMJ 模拟白模工作流'},'scene':0,'scenes':[{'nodes':list(range(len(nodes)))}],'nodes':nodes,'meshes':meshes,'materials':materials,'accessors':accessors,'bufferViews':views,'buffers':[{'byteLength':len(binary)}]}
j=json.dumps(root,ensure_ascii=False,separators=(',',':')).encode('utf8')
while len(j)%4:j+=b' '
while len(binary)%4:binary.append(0)
total=12+8+len(j)+8+len(binary); glb=struct.pack('<4sII',b'glTF',2,total)+struct.pack('<I4s',len(j),b'JSON')+j+struct.pack('<I4s',len(binary),b'BIN\0')+binary
(out/'model.glb').write_bytes(glb)
print('Generated demo OBJ/STL/GLB')
