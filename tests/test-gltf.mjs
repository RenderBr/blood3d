import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { gltfPage } from '../tools/gltf-page.mjs'
import { uvMatrix } from '../web/mapping.js'

const out = resolve('out/gltf-comparison')
const path = file => resolve(out,file)
const assets = 'examples/browser/gltf/assets/'
const read = file => readFileSync(file,'utf8')
const source = JSON.parse(read(assets+'camera.gltf'))
const filenames=['camera.glb','camera.gltf','inline.gltf']
mkdirSync(path('gallery/assets'),{recursive:true})

// Load each container independently through the real r188 loader. Preserve
// original glTF indices, even for nodes whose multi-primitive meshes are
// represented by an extra Group or whose mesh is cloned for another node.
async function reference(file) {
  const T = await import('three')
  const {GLTFLoader} = await import('/loaders/GLTFLoader.js')
  const {parser,scene,cameras,animations} = await new GLTFLoader().loadAsync('/'+file)
  scene.updateMatrixWorld(true)
  const id = o=>parser.associations.get(o) ?? {}
  const nodes=[], meshes=[], materials=[]
  function flatten(attr) {
    const data=[]
    for(let i=0;i<attr.count;i++) {
      for(let j=0;j<attr.itemSize;j++) data.push(attr.getComponent(i,j))
    }
    return data
  }
  if(file==='rig.gltf') {
    const rig=scene.getObjectByName('Panel')
    return {
      joints:rig.skeleton.bones.map(b=>id(b).nodes),
      inverse:rig.skeleton.boneInverses.flatMap(m=>m.elements),
      indices:flatten(rig.geometry.attributes.skinIndex),
      weights:flatten(rig.geometry.attributes.skinWeight)
    }
  }
  scene.traverse(o=>{
    const {nodes:n,meshes:m,primitives:p} = id(o)
    if(n!==undefined) {
      const children=o.children.map(c=>id(c).nodes).filter(i=>i!==undefined)
      nodes[n]={name:o.userData.name,children,mesh:m??null,local:o.matrix.elements,world:o.matrixWorld.elements}
    }
    if(!o.isMesh) return
    const g=o.geometry, mat=o.material, texture=mat.map
    const k=id(mat).materials
    if(texture.matrixAutoUpdate) texture.updateMatrix()
    materials[k]={matrix:texture.matrix.elements,name:mat.name,roughness:mat.roughness,metallic:mat.metalness,
      baseColor:[...mat.color.toArray(),mat.opacity],doubleSided:mat.side===T.DoubleSide,
      texture:id(texture).textures,channel:texture.channel,width:texture.image.width,height:texture.image.height}
    meshes[m]??=[]
    meshes[m][p]={material:k,indices:flatten(g.index),position:flatten(g.attributes.position),
      normal:flatten(g.attributes.normal),uv:flatten(g.attributes.uv)}
  })
  const box=new T.Box3().setFromObject(scene,true)
  const bounds=[...box.min.toArray(),...box.max.toArray()]
  const camera=new T.PerspectiveCamera(.68*180/Math.PI,4/3,.1,100)
  camera.position.set(2.6,1.8,5.2)
  camera.lookAt(0,0,0)
  const renderer=new T.WebGLRenderer({antialias:true})
  renderer.setSize(720,540)
  renderer.setClearColor(0x111625)
  scene.add(new T.AmbientLight(0xffffff,1.45))
  const key=new T.DirectionalLight(0xffffff,2.7)
  key.position.set(-1,2,3)
  scene.add(key)
  renderer.render(scene,camera)
  const png=renderer.domElement.toDataURL().split(',')[1]
  renderer.dispose()
  return {revision:T.REVISION,nodes,meshes,materials,bounds,png,
    fov:cameras[0].fov*Math.PI/180,duration:animations[0].duration,
    keyframes:Array.from(animations[0].tracks[0].values)}
}

async function referenceFiles() {
  const browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  try {
    const page=await browser.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const files=new Map()
    for(const name of ['three.module.js','three.core.js']) files.set('/'+name,'node_modules/three/build/'+name)
    for(const name of ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js','utils/SkeletonUtils.js']) {
      files.set('/'+name,'node_modules/three/examples/jsm/'+name)
    }
    for(const name of ['camera.glb','camera.gltf','camera.bin','atlas.png']) files.set('/'+name,assets+name)
    for(const name of ['inline.gltf','rig.gltf']) files.set('/'+name,path('gallery/assets/'+name))
    await page.route('**/*',route=>{
      const {pathname} = new URL(route.request().url())
      if(pathname==='/') return route.fulfill({contentType:'text/html',
        body:'<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>'})
      if(!files.has(pathname)) return route.abort()
      return route.fulfill({path:files.get(pathname)})
    })
    await page.goto('http://localhost/')
    const refs=[]
    for(const name of filenames) {
      const {png,...data}=await page.evaluate(reference,name)
      writeFileSync(path(name+'.png'),Buffer.from(png,'base64'))
      refs.push(data)
    }
    const rig=await page.evaluate(reference,'rig.gltf')
    assert.deepEqual(errors,[])
    assert.deepEqual(refs[0],refs[1])
    assert.equal(refs[0].revision,'188')
    // Both file layouts must produce the same pixels in a standalone page.
    // The r188 PBR image is illustrative. Compare imported data independently.
    const offline=await browser.newPage({offline:true,viewport:{width:720,height:540}})
    const previews=[]
    for (const name of ['camera.glb','camera.gltf']) {
      await offline.goto(pathToFileURL(path('gallery/'+name+'.html')).href)
      await offline.waitForSelector('body[data-frame]',{timeout:10000})
      assert.equal(await offline.getAttribute('body','data-frame'),'ready',await offline.innerText('output'))
      previews.push(await offline.screenshot({style:'nav { display:none !important }'}))
    }
    assert(previews[0].equals(previews[1]),'GLB and glTF previews differ')
    writeFileSync(path('blood.png'),previews[0])
    return {refs,rig}
  } finally { await browser.close() }
}

// A two-joint skinned triangle exercises normalized weights, a translated
// bind pose and the original joint IDs without relying on a skinning shader.
function rigFile() {
  const inverse=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  const bytes=Buffer.alloc(188)
  const floats=(offset,values)=>values.forEach((x,i)=>bytes.writeFloatLE(x,offset+4*i))
  floats(0,[-1,0,0,1,0,0,0,1,0])
  bytes.set([0,1,0,0,0,1,0,0,1,0,0,0],36)
  bytes.set([255,0,0,0,128,127,0,0,255,0,0,0],48)
  floats(60,inverse)
  inverse[13]=-1
  floats(124,inverse)
  return {
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1]}],
    nodes:[{name:'Panel',mesh:0,skin:0},{name:'Root',children:[2]},{name:'Hinge',translation:[0,1,0]}],
    skins:[{name:'Fold',inverseBindMatrices:3,skeleton:1,joints:[1,2]}],
    meshes:[{primitives:[{attributes:{POSITION:0,JOINTS_0:1,WEIGHTS_0:2}}]}],
    buffers:[{byteLength:bytes.length,uri:'data:application/octet-stream;base64,'+bytes.toString('base64')}],
    bufferViews:[[0,36],[36,12],[48,12],[60,128]].map(([byteOffset,byteLength])=>({buffer:0,byteOffset,byteLength})),
    accessors:[
      {bufferView:0,type:'VEC3',componentType:5126,count:3,min:[-1,0,0],max:[1,1,0]},
      {bufferView:1,type:'VEC4',componentType:5121,count:3},
      {bufferView:2,type:'VEC4',componentType:5121,count:3,normalized:true},
      {bufferView:3,type:'MAT4',componentType:5126,count:2}
    ]
  }
}

// Build the probe as a consumer of the checkout, outside the package. Do
// not modify the source fixtures to exercise errors or inline data URIs.
const atlas = readFileSync(assets+'atlas.png')
function runProbe() {
  cpSync('src',path('blood3d/src'),{recursive:true})
  cpSync('package.lock',path('package.lock'))
  cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
  cpSync('tools/import_probe.blood',path('gallery/main.blood'))
  const manifest = read('package.blood')
  const pin = manifest.match(/toolchain: "[^"]+"/)[0]
  writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
  writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
  cpSync(assets,path('gallery/assets'),{recursive:true})
  writeFileSync(path('gallery/assets/rig.gltf'),JSON.stringify(rigFile()))
  const glb=readFileSync(assets+'camera.glb')
  writeFileSync(path('gallery/assets/truncated.glb'),glb.subarray(0,glb.length-1))
  const variant=(name,edit)=>{
    const json=structuredClone(source)
    edit(json)
    writeFileSync(path('gallery/assets/'+name+'.gltf'),JSON.stringify(json))
  }
  variant('inline',json=>{
    json.buffers[0].uri='data:application/octet-stream;base64,'+readFileSync(assets+'camera.bin').toString('base64')
    json.images[0].uri='data:image/png;base64,'+atlas.toString('base64')
    json.extensionsUsed=['KHR_texture_transform']
    json.extensionsRequired=['KHR_texture_transform']
    json.materials[0].pbrMetallicRoughness.baseColorTexture.extensions={
      KHR_texture_transform:{offset:[.25,.125],rotation:.125,scale:[.5,.75]}
    }
  })
  variant('range',json=>{json.accessors[0].byteOffset=json.bufferViews[0].byteLength})
  variant('sparse',json=>{json.accessors.find(a=>a.sparse).sparse.indices.byteOffset=1})
  variant('required',json=>{json.extensionsRequired=json.extensionsUsed=['VENDOR_unknown']})
  variant('missing',()=>{})
  execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
    cwd:path('gallery'),windowsHide:true,stdio:'inherit'
  })
}

function stream(geometry,name) {
  const attr=geometry.attributes.find(a=>a.name===name)
  assert(attr,'Missing '+name)
  const data=geometry.buffers[attr.buffer].data
  const values=[]
  for(let i=attr.offset;i<data.length;i+=attr.stride||attr.size) {
    for(let j=0;j<attr.size;j++) values.push(data[i+j])
  }
  return values
}

function compare(file,ref) {
  const model = JSON.parse(read(path('gallery/'+file+'.json')))
  assert.equal(model.code,undefined,JSON.stringify([model.code,model.object,model.hint]))
  assert.equal(model.path,'assets/'+file)
  const errors={}
  function close(label,a,b) {
    assert.equal(a.length,b.length,label)
    let max=0
    for(let i=0;i<a.length;i++) max=Math.max(max,Math.abs(a[i]-b[i]))
    assert(max<1e-5,label+' max absolute error '+max)
    errors[label]=Math.max(max,errors[label]??0)
  }
  assert.equal(model.scene,0)
  assert.deepEqual(model.scenes[0].nodes,[0])
  assert.equal(model.nodes.length,ref.nodes.length)
  const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
  for(const [i,n] of model.nodes.entries()) {
    const r=ref.nodes[i]
    assert.equal(n.id,'node-'+i)
    assert.equal(n.name,r.name)
    assert.equal(n.mesh,r.mesh)
    assert.deepEqual(n.children,r.children)
    assert.equal(n.active,true)
    close('local',n.local,r.local)
    close('world',n.world,r.world)
    if(n.mesh===null) continue
    // Compute exact world bounds from Blood's decoded vertices, including
    // both instances of the same dial, and compare to precise THREE.Box3.
    const m=n.world
    for(const p of model.meshes[n.mesh].primitives) {
      const xyz=stream(p.geometry,'position')
      for(let j=0;j<xyz.length;j+=3) for(let k=0;k<3;k++) {
        const v=m[k]*xyz[j]+m[k+4]*xyz[j+1]+m[k+8]*xyz[j+2]+m[k+12]
        bounds[k]=Math.min(bounds[k],v)
        bounds[k+3]=Math.max(bounds[k+3],v)
      }
    }
  }
  close('bounds',bounds,ref.bounds)
  assert.deepEqual(JSON.parse(model.nodes[1].extras),source.nodes[1].extras)
  assert.equal(model.meshes.length,ref.meshes.length)
  let vertices=0,triangles=0
  for(const [m,mesh] of model.meshes.entries()) {
    assert.equal(mesh.name,source.meshes[m].name)
    assert.equal(mesh.primitives.length,ref.meshes[m].length)
    for(const [p,primitive] of mesh.primitives.entries()) {
      const r=ref.meshes[m][p]
      assert.equal(primitive.material,r.material)
      assert.deepEqual(primitive.geometry.indices,r.indices)
      for(const attr of ['position','normal','uv']) close(attr,stream(primitive.geometry,attr),r[attr])
      vertices+=r.position.length/3
      triangles+=r.indices.length/3
    }
  }
  assert.equal(model.materials.length,ref.materials.length)
  for(const [i,mat] of model.materials.entries()) {
    const r=ref.materials[i]
    assert.equal(mat.name,r.name)
    assert.equal(mat.double_sided,r.doubleSided)
    close('material',[...mat.base_color,mat.roughness,mat.metallic],[...r.baseColor,r.roughness,r.metallic])
    const map=mat.base_color_texture
    assert.equal(map.texture,r.texture)
    assert.equal(map.tex_coord,r.channel)
    const texture=model.textures[map.texture]
    const sampler=model.samplers[texture.sampler]
    assert.deepEqual([sampler.wrap_s,sampler.wrap_t,sampler.mag,sampler.min],[33071,33071,9729,9987])
    const image=Buffer.from(model.images[texture.source].data)
    assert(image.equals(atlas),'Atlas bytes differ')
    assert.deepEqual([image.readUInt32BE(16),image.readUInt32BE(20)],[r.width,r.height])
    const transformed=file==='inline.gltf' && i===0
    close('map',[...map.offset,map.rotation,...map.scale],transformed?[.25,.125,.125,.5,.75]:[0,0,0,1,1])
  }
  if(file==='inline.gltf') {
    const binding=JSON.parse(read(path('gallery/binding.json')))
    close('transform',uvMatrix(binding),ref.materials[0].matrix)
    assert.deepEqual(binding.texture.images,[model.images[0].id])
    assert.equal(binding.texture.flip_y,false)
    assert.equal(binding.texture.color_space,'srgb')
  }
  const camera=JSON.parse(model.cameras[model.nodes[6].camera].json)
  close('camera',[camera.perspective.yfov],[ref.fov])
  const clip=JSON.parse(model.animations[0].json)
  assert.deepEqual(clip,source.animations[0])
  close('animation',model.accessors[clip.samplers[0].input].data,[0,ref.duration])
  close('animation',model.accessors[clip.samplers[0].output].data,ref.keyframes)
  return {file,nodes:model.nodes.length,vertices,triangles,...errors}
}

runProbe()
const {refs,rig}=await referenceFiles()
const panel=JSON.parse(read(path('gallery/rig.gltf.json')))
const skin=JSON.parse(panel.skins[panel.nodes[0].skin].json)
const geometry=panel.meshes[0].primitives[0].geometry
assert.deepEqual(skin.joints,rig.joints)
assert.deepEqual(panel.accessors[skin.inverseBindMatrices].data,rig.inverse)
assert.deepEqual(stream(geometry,'JOINTS_0'),rig.indices)
const weights=stream(geometry,'WEIGHTS_0')
assert.equal(weights.length,rig.weights.length)
assert(weights.every((x,i)=>Math.abs(x-rig.weights[i])<1e-6),'Normalized skin weights differ')
const ref=refs[0]
writeFileSync(path('reference.json'),JSON.stringify(ref))
const rows=filenames.map((file,i)=>compare(file,refs[i]))
const edited=JSON.parse(read(path('gallery/edited.json')))
for (const [i,n] of edited.entries()) {
  assert.equal(n.id,'node-'+i)
  assert(Math.abs(n.world[12]-ref.nodes[i].world[12]-2)<1e-5,'Parent edit failed for '+n.name)
}
const failures={
  'truncated.glb':'header','range.gltf':'accessors/0','sparse.gltf':'sparse',
  'required.gltf':'extensionsRequired','missing.gltf':'buffers/0'
}
for(const [file,location] of Object.entries(failures)) {
  const err=JSON.parse(read(path('gallery/'+file+'.json')))
  assert(err.code?.startsWith('gltf.') && err.hint && err.object.includes('assets/'+file) &&
    err.object.includes(location),file+' expected '+location+', got '+err.object+' '+err.hint)
}
writeFileSync(path('results.json'),JSON.stringify({revision:ref.revision,rows,failures},null,2)+'\n')
writeFileSync(path('index.html'),gltfPage(rows))
console.table(rows.map(({file,nodes,vertices,triangles,...errors})=>({
  file,nodes,vertices,triangles,maxError:Math.max(...Object.values(errors)).toExponential(2)
})))
console.log('Three.js r'+ref.revision+' hierarchy, geometry, precise bounds, skin data and materials matched. Parent edits and five malformed inputs passed.')
