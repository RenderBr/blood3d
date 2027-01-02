// Original MIT-licensed low-poly fixture. Run from the repository root.
import {writeFileSync} from 'node:fs'
import {SphereGeometry, CylinderGeometry} from 'three'

const gltf={
  asset:{version:'2.0',copyright:'blood-web3d contributors (MIT)'},
  scene:0,scenes:[{nodes:[0,1,2,6]}],
  nodes:[
    {name:'Body',mesh:0,skin:0},{name:'Eyes',mesh:1,skin:0,weights:[0]},
    {name:'Root',children:[3,4,5]},{name:'Head',translation:[0,1.42,0]},
    {name:'Left',translation:[-.49,1.14,0]},{name:'Right',translation:[.49,1.14,0]},
    {name:'Stage',mesh:2}
  ],
  materials:[[.035,.59,.57],[.9,.92,.97],[.012,.022,.062],[1,.24,.043],[1,.76,.24],[.14,.18,.31]].map(
    (color,i)=>({pbrMetallicRoughness:{baseColorFactor:[...color,1],metallicFactor:.14,roughnessFactor:.45},
      ...(i===4?{emissiveFactor:[.7,.4,.07]}:{})})),
  meshes:[{primitives:[]},{primitives:[],weights:[.1]},{primitives:[]}],
  bufferViews:[],accessors:[],animations:[]
}
const chunks=[]
let offset=0
function data(values,type,componentType=5126,normalized=false) {
  const ArrayType=({5121:Uint8Array,5123:Uint16Array,5126:Float32Array})[componentType]
  const bytes=Buffer.from(new ArrayType(values).buffer)
  const padding=Buffer.alloc((4-bytes.length%4)%4)
  chunks.push(bytes,padding)
  const bufferView=gltf.bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length})-1
  offset+=bytes.length+padding.length
  const size=({MAT4:16,VEC3:3,VEC4:4,SCALAR:1})[type]
  const a={bufferView,componentType,type,count:values.length/size,normalized}
  if(size!==16) for(const op of ['min','max']) {
    a[op]=Array.from({length:size},(_,k)=>Math[op](...values.filter((_,j)=>j%size===k)))
  }
  return gltf.accessors.push(a)-1
}
const inverse=gltf.nodes.slice(2,6).flatMap(n=>[1,0,0,0,0,1,0,0,0,0,1,0,...(n.translation??[0,0,0]).map(v=>-v),1])
gltf.skins=[{skeleton:2,joints:[2,3,4,5],inverseBindMatrices:data(inverse,'MAT4')}]
function part(which,color,joint,shapes) {
  const positions=[],normals=[],joints=[],weights=[],indices=[],delta=[]
  for(const [x,y,z,w,h,d] of shapes) {
    const mesh=which===2?new CylinderGeometry(1,1,2,48):new SphereGeometry(1,12,8)
    mesh.scale(w,h,d).translate(x,y,z)
    const base=positions.length/3
    for(const i of mesh.index.array) indices.push(base+i)
    positions.push(...mesh.attributes.position.array)
    normals.push(...mesh.attributes.normal.array)
    for(let i=0;i<mesh.attributes.position.count;i++) {
      const dy=mesh.attributes.position.getY(i)-y
      delta.push(0,-dy*.87,0)
      joints.push(joint,0,0,0)
      const flex=joint>=2?Math.max(0,Math.round(48*(dy/h))):0
      weights.push(255-flex,flex,0,0)
    }
  }
  const attributes={POSITION:data(positions,'VEC3'),NORMAL:data(normals,'VEC3')}
  const p={attributes,material:color,indices:data(indices,'SCALAR',5123)}
  if(which!==2) {
    attributes.JOINTS_0=data(joints,'VEC4',5121)
    attributes.WEIGHTS_0=data(weights,'VEC4',5121,true)
  }
  if(which===1) p.targets=[{POSITION:data(delta,'VEC3')}]
  gltf.meshes[which].primitives.push(p)
}
part(0,0,0,[[0,.83,0,.55,.69,.46]])
part(0,1,0,[[0,.82,.29,.41,.46,.23]])
part(0,3,0,[[-.26,.15,.15,.24,.15,.34],[.26,.15,.15,.24,.15,.34],[0,1.33,0,.52,.15,.44]])
part(0,0,2,[[-.62,.82,0,.17,.47,.21]])
part(0,0,3,[[.62,.82,0,.17,.47,.21]])
part(0,1,1,[[0,1.82,0,.7,.55,.55]])
part(0,2,1,[[0,1.82,.31,.61,.4,.31],[0,2.38,0,.045,.2,.045]])
part(0,3,1,[[0,2.58,0,.12,.12,.12],[-.68,1.82,0,.12,.23,.21],[.68,1.82,0,.12,.23,.21]])
part(1,4,1,[[-.21,1.86,.59,.082,.148,.045],[.21,1.86,.59,.082,.148,.045]])
part(2,5,0,[[0,-.11,0,2.35,.11,2.35]])
part(2,0,0,[[0,-.25,0,2.3,.07,2.3]])
function clip(name) {
  const a={name,samplers:[],channels:[]}
  gltf.animations.push(a)
  return (node,path,interpolation,values,times=[0,.5,1,1.5,2])=>{
    const sampler=a.samplers.length
    const type={weights:'SCALAR',translation:'VEC3',rotation:'VEC4'}[path]
    a.samplers.push({interpolation,input:data(times,'SCALAR'),output:data(values.flat(),type)})
    a.channels.push({sampler,target:{node,path}})
  }
}
const q=a=>[0,0,Math.sin(a/2),Math.cos(a/2)]
const a=clip('Dance')
a(2,'translation','CUBICSPLINE',[[0,0,0],[0,0,0],[1.6,.8,0],[0,-.8,0],[.75,.24,0],[0,.8,0],[-1.6,-.8,0],[0,0,0],[0,0,0]],[0,1,2])
a(3,'rotation','LINEAR',[0,.33,0,-.33,0].map(q))
a(4,'rotation','STEP',[0,-.65,-1.1,-.65,0].map(q))
a(5,'rotation','LINEAR',[0,1.52,2.1,.73,0].map(q))
const b=clip('Wave')
b(2,'translation','LINEAR',[[0,0,0],[-.1,.1,0],[0,.2,0],[.1,.1,0],[0,0,0]])
b(3,'rotation','CUBICSPLINE',[0,-.45,.63,.32,0].flatMap(v=>[[0,0,-.2,0],q(v),[0,0,.2,0]]))
b(4,'rotation','LINEAR',[0,-2,-1.5,-2,0].map(q))
b(5,'rotation','LINEAR',[0,.24,.7,.3,0].map(q))
clip('Blink')(1,'weights','LINEAR',[0,0,1,0,0],[0,.84,1,1.16,2])
gltf.buffers=[{byteLength:offset,uri:'data:application/octet-stream;base64,'+Buffer.concat(chunks).toString('base64')}]
writeFileSync('examples/browser/rigs/puppet.gltf',JSON.stringify(gltf)+'\n')
