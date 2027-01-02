import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync,writeFileSync,readdirSync,mkdtempSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {chromium} from 'playwright'
import validator from 'gltf-validator'
import {buildRunner} from '../tools/runner.mjs'

import {exportScene} from '../tools/exports.mjs'
import {Box3,Mesh} from 'three'
import {OBJLoader} from 'three/addons/loaders/OBJLoader.js'
import {STLLoader} from 'three/addons/loaders/STLLoader.js'
import {PLYLoader} from 'three/addons/loaders/PLYLoader.js'
import {USDLoader} from 'three/addons/loaders/USDLoader.js'

mkdirSync('out',{recursive:true})
const out = mkdtempSync(resolve('out/exports-'))
const fixture = 'tests/fixtures/exports'
const binary = join(out,process.platform==='win32'?'read.exe':'read')
const read = file=>readFileSync(file,'utf8')
mkdirSync(join(out,'src'))
for (const name of readdirSync('src')) {
  if (name.endsWith('.blood') && !name.endsWith('_tests.blood') && !name.startsWith('browser_')) {
    writeFileSync(join(out,'src',name),read('src/'+name))
  }
}
writeFileSync(join(out,'src/main.blood'),read(fixture+'/model.blood'))
writeFileSync(join(out,'package.lock'),read('package.lock'))
writeFileSync(join(out,'package.blood'),read('package.blood').replace('caps: []','caps: [.Stdio]\n    entry: "blood3d.main"'))
execFileSync('blood',['build','--frozen','--release','-o',binary],{cwd:out,windowsHide:true})
const execute = (cmd,input)=>JSON.parse(execFileSync(cmd,[],{input,maxBuffer:32*1024*1024,windowsHide:true}))
const cameraFile=readFileSync('examples/browser/gltf/assets/camera.glb')
const puppetFile=readFileSync('examples/browser/rigs/puppet.gltf')
const camera=execute(binary,cameraFile)
const puppet=execute(binary,puppetFile)
const scene=execute(buildRunner(fixture,'archive'))
for (const [name,archive] of Object.entries({camera,puppet,scene})) writeFileSync(join(out,name+'.json'),JSON.stringify(archive))

function close(actual,expected,path='') {
  if (typeof expected==='number') {
    assert.ok(Math.abs(actual-expected)<2e-5,path+' '+actual+' != '+expected)
  } else if (expected && typeof expected==='object') {
    assert.deepEqual(Object.keys(actual),Object.keys(expected),path)
    for (const k of Object.keys(expected)) close(actual[k],expected[k],path+'/'+k)
  } else assert.equal(actual,expected,path)
}

const files=new Map([['/original/camera.glb',cameraFile],['/original/puppet.gltf',puppetFile]])
const exported={}
for (const [name,archive] of Object.entries({camera,puppet,scene})) {
  exported[name]=[]
  for (const format of ['glb','gltf','external']) {
    const result=exportScene(archive,format)
    const file=format==='glb'?'scene.glb':'scene.gltf'
    const dir='/'+name+'/'+format+'/'
    for (const [key,value] of Object.entries(result.files)) files.set(dir+key,value)
    const bytes=result.files[file]
    const {issues}=await validator.validateBytes(bytes,{uri:file,externalResourceFunction:async uri=>result.files[uri]})
    assert.equal(issues.numErrors+issues.numWarnings,0,JSON.stringify(issues.messages))
    if (format==='external') {
      const broken=await validator.validateBytes(bytes,{uri:file,externalResourceFunction:async()=>{throw Error('omitted')}})
      assert(broken.issues.numErrors>0)
    }
    exported[name].push(dir+file)
    if (format!=='glb') continue
    const back=execute(binary,bytes).model
    if (archive.model) {
      assert.deepEqual(back.nodes.map(n=>[n.id,n.mesh,n.children]),archive.model.nodes.map(n=>[n.id,n.mesh,n.children]))
      close(back.nodes.map(n=>n.world),archive.model.nodes.map(n=>n.world))
      assert.deepEqual(back.images.map(i=>i.data),archive.model.images.map(i=>i.data))
      assert.deepEqual(back.animations.map(a=>a.name),archive.model.animations.map(a=>a.name))
      assert.deepEqual(back.materials.map(m=>m.base_color_texture),archive.model.materials.map(m=>m.base_color_texture))
    } else {
      close(JSON.parse(back.extensions).KHR_lights_punctual.lights[0].intensity,scene.report.lighting.directional)
      assert.equal(back.nodes[0].mesh,back.nodes[1].mesh)
    }
  }
}

const edited=structuredClone(camera)
edited.model.nodes[2].local[12]=-.54
edited.model.materials[0].roughness=.23
edited.model.materials[0].base_color_texture.offset=[.1,.25]
const changed=execute(binary,exportScene(edited,'glb').files['scene.glb']).model
close(changed.nodes[2].local[12],-.54)
close(changed.materials[0].roughness,.23)
close(changed.materials[0].base_color_texture.offset,[.1,.25])

assert.throws(()=>exportScene({...scene,schema_version:999},'glb'),/version 1/)
assert.throws(()=>exportScene({...scene,meshes:[]},'glb'),/Missing box/)
for (const [key,pattern] of [['accessors',/animation/],['textures',/texture/],['materials',/material/],['images',/image/]]) {
  const bad={...camera,model:{...camera.model,[key]:[]}}
  assert.throws(()=>exportScene(bad,'glb'),pattern)
}
assert.throws(()=>exportScene({...camera,model:{...camera.model,extensions:'{"EXT_unknown":{}}'}},'glb'),/EXT_unknown/)
assert.throws(()=>exportScene(puppet,'obj',{geometryOnly:true}),/skin/)
const expectedBounds=[-3,0,-2,3,2.5,2]
const triangles=scene.report.objects.reduce((n,o)=>n+(scene.meshes.find(m=>m.shape===o.shape)?.indices.length??0)/3,0)
for (const format of ['obj','stl','ply','usdz']) {
  assert.throws(()=>exportScene(scene,format),/geometry-only/)
  const result=exportScene(scene,format,{geometryOnly:true})
  assert.match(result.warnings.join(' '),/omitted/)
  const bytes=result.files['scene.'+format]
  const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)
  const obj=format==='obj' ? new OBJLoader().parse(bytes.toString()) :
    format==='usdz' ? new USDLoader().parse(buffer) :
    new Mesh((format==='ply' ? new PLYLoader() : new STLLoader()).parse(buffer))
  const box=new Box3().setFromObject(obj,true)
  close([...box.min.toArray(),...box.max.toArray()],expectedBounds)
  let count=0
  obj.traverse(o=>{ if (o.geometry) count+=(o.geometry.index??o.geometry.attributes.position).count/3 })
  assert.equal(count,triangles)
}

const cli=(...args)=>JSON.parse(execFileSync(process.execPath,['tools/exports.mjs',...args],{windowsHide:true,stdio:'pipe'}))
const a=cli(fixture,join(out,'snapshot'),'archive')
const glb=cli(a.files[0],join(out,'portable'),'glb')
assert.deepEqual(readFileSync(glb.files[0]),files.get(exported.scene[0]))
assert.throws(()=>cli(fixture,join(out,'snapshot'),'archive'),/EEXIST/)

async function load(path) {
  const THREE=await import('three')
  const {GLTFLoader}=await import('/loaders/GLTFLoader.js')
  const {scene,parser,cameras,animations}=await new GLTFLoader().loadAsync(path)
  scene.updateMatrixWorld(true)
  const nodes=[],materials=[],lights=[]
  scene.traverse(o=>{
    const id=parser.associations.get(o)?.nodes
    if (id!==undefined) nodes[id]={name:o.userData.name,matrix:o.matrixWorld.elements}
    if (o.isDirectionalLight) lights.push(o.intensity)
    if (o.isMesh) {
      const m=o.material
      materials.push({name:m.name,rgb:m.color.toArray(),roughness:m.roughness,metalness:m.metalness,
        map:m.map && [m.map.image.width,m.map.image.height,m.map.channel],side:m.side})
    }
  })
  const box=new THREE.Box3().setFromObject(scene,true)
  return {nodes,materials,lights,bounds:[...box.min.toArray(),...box.max.toArray()],
    cameras:cameras.map(c=>[c.fov*Math.PI/180,c.near,c.far,c.aspect]),
    clips:animations.map(a=>({name:a.name,duration:a.duration,
      tracks:a.tracks.map(t=>[t.name,Array.from(t.times),Array.from(t.values)])}))}
}

const browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
try {
  const page=await browser.newPage()
  const modules=new Map(['three.module.js','three.core.js'].map(name=>['/'+name,'node_modules/three/build/'+name]))
  for (const name of ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js','utils/SkeletonUtils.js']) {
    modules.set('/'+name,'node_modules/three/examples/jsm/'+name)
  }
  await page.route('**/*',route=>{
    const {pathname}=new URL(route.request().url())
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>'})
    if (modules.has(pathname)) return route.fulfill({path:modules.get(pathname)})
    if (files.has(pathname)) return route.fulfill({body:files.get(pathname)})
    return route.abort()
  })
  await page.goto('http://localhost/')
  for (const [name,paths] of Object.entries(exported)) {
    const original=name==='scene' ? null : await page.evaluate(load,'/original/'+(name==='camera'?'camera.glb':'puppet.gltf'))
    for (const path of paths) {
      const result=await page.evaluate(load,path)
      if (original) close(result,original,path)
      else {
        close(result.bounds,expectedBounds)
        close(result.lights,[scene.report.lighting.directional])
        const c=scene.report.camera
        close(result.cameras,[[c.fov_y,c.near,c.far,c.aspect]])
        for (const [i,obj] of scene.report.objects.entries()) {
          assert.equal(result.nodes[i].name,obj.id)
          close(result.nodes[i].matrix,obj.world)
        }
      }
    }
  }
} finally { await browser.close() }
console.log('Blood archives, nine validated glTF exports, Three.js reads and four geometry formats passed.')
