import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'

const out=resolve('out/rigs-test')
const path=file=>resolve(out,file)
const read=file=>readFileSync(file,'utf8')
const source='examples/browser/rigs/'
const dir=path('gallery')
mkdirSync(dir,{recursive:true})
function build() {
  cpSync('src',path('blood3d/src'),{recursive:true})
  cpSync('package.lock',path('package.lock'))
  writeFileSync(path('gallery/package.blood'),read('examples/browser/interactive/gallery/package.blood')
    .replace('gallery.main','gallery.probe.main'))
  cpSync('tests/fixtures/rigs/probe.blood',path('gallery/probe.blood'))
  const manifest=read('package.blood')
  const pin=manifest.match(/toolchain: "[^"]+"/)[0]
  writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
  writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
  cpSync(source,dir,{recursive:true})
  execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
    cwd:dir,windowsHide:true,stdio:'inherit'
  })
}
build()

async function reference(samples) {
  const T=await import('three')
  const {GLTFLoader}=await import('/loaders/GLTFLoader.js')
  const {scene,animations}=await new GLTFLoader().loadAsync('/puppet.gltf')
  const mixer=new T.AnimationMixer(scene)
  for(const [i,clip] of animations.entries()) mixer.clipAction(clip).setEffectiveWeight([.65,.35,1][i]).play()
  const objects=[]
  scene.traverse(o=>{if(o.isMesh) objects.push(o)})
  let joints=0,vertices=0,bounds=0
  const compare=(a,b)=>{
    if(a.length!==b.length) throw Error('different sample lengths')
    return a.reduce((e,v,i)=>Math.max(e,Math.abs(v-b[i])),0)
  }
  const fixed=[]
  for(const row of samples) {
    mixer.setTime(row.time)
    scene.updateMatrixWorld(true)
    const positions=[]
    for(const [i,o] of objects.entries()) {
      if(o.skeleton) {
        o.skeleton.update()
        joints=Math.max(joints,compare(o.skeleton.boneMatrices,row.joints.flat()))
      }
      const data=[],box=new T.Box3()
      for(let j=0;j<o.geometry.attributes.position.count;j++) {
        const p=o.getVertexPosition(j,new T.Vector3()).applyMatrix4(o.matrixWorld)
        data.push(...p.toArray())
        box.expandByPoint(p)
      }
      vertices=Math.max(vertices,compare(data,row.positions[i]))
      bounds=Math.max(bounds,compare([...box.min.toArray(),...box.max.toArray()],row.bounds[i]))
      positions.push(data)
    }
    if([0,.5,1].includes(row.time)) fixed.push({time:row.time,positions})
  }
  return {revision:T.REVISION,joints,vertices,bounds,fixed}
}

async function captures(fixed) {
  const T=await import('three')
  const {makePassRenderer}=await import('/passes.js')
  const {readPixels,rgb}=await import('/world.js')
  const {resourceCounts}=await import('/resources.js')
  const html=await (await fetch('/demo')).text()
  const [scene,plan]=JSON.parse(new DOMParser().parseFromString(html,'text/html').getElementById('scene').textContent)
  const canvas=Object.assign(document.createElement('canvas'),{width:320,height:240})
  const camera=new T.PerspectiveCamera(43,4/3,.1,100)
  camera.position.set(1.8,2.6,4.9)
  camera.lookAt(.25,1.32,0)
  camera.updateMatrixWorld()
  const frame={projection:camera.projectionMatrix.elements,view:camera.matrixWorldInverse.elements}
  const renderer=makePassRenderer(canvas,plan,{lighting:scene.lighting})
  const {gl}=renderer
  const images=[],rows=[]
  let previous,initial
  const draw=(r,ids)=>{
    r.draw(frame,ids)
    return readPixels(gl)
  }
  const stage=rgb(plan.passes[0].draws.at(-1).code).map(c=>Math.round(c*255))
  for(const {time,positions} of fixed) {
    renderer.time=time
    const ids=draw(renderer,true)
    initial??=ids
    const color=draw(renderer,false)
    images.push({time,png:canvas.toDataURL().split(',')[1]})
    // Reference positions come from Three's CPU deformation. Submit them
    // with a fresh render pass to isolate stale pose/depth/shadow buffers.
    const oracle={passes:plan.passes,geometry:structuredClone(plan.geometry)}
    for(const [i,d] of plan.passes[0].draws.entries()) {
      const mesh=oracle.geometry[d.geometry]
      const pos=mesh.attributes.find(a=>a.name==='position')
      mesh.buffers[pos.buffer].data=positions[i]
    }
    const fresh=makePassRenderer(canvas,oracle,{lighting:scene.lighting})
    const refIds=draw(fresh,true),ref=draw(fresh,false)
    for(const d of fresh.passes[0].list.draws) d.cast_shadow=false
    fresh.passes[0].list.updateShadows()
    const clear=draw(fresh,false)
    fresh.dispose()
    let idErrors=0,shadowErrors=0,shaded=0,changed=0,shadowChanges=0
    const shadow=new Uint8Array(ids.length/4)
    for(let i=0;i<ids.length;i+=4) {
      if(previous && ids[i]!==previous.ids[i]) changed++
      if(ids[i]!==refIds[i] || ids[i+1]!==refIds[i+1] || ids[i+2]!==refIds[i+2]) {idErrors++; continue}
      if(ids[i]!==stage[0] || ids[i+1]!==stage[1] || ids[i+2]!==stage[2]) continue
      const a=clear[i]-color[i]>9,b=clear[i]-ref[i]>9
      if(a!==b) shadowErrors++
      if(a) { shaded++;shadow[i/4]=1 }
      if(previous && previous.ids[i]===ids[i] && previous.shadow[i/4]!==shadow[i/4]) shadowChanges++
    }
    rows.push({time,idErrors,shadowErrors,shaded,changed,shadowChanges})
    previous={ids,shadow}
  }
  renderer.time=0
  const replay=draw(renderer,true)
  renderer.dispose()
  if(!replay.every((x,i)=>x===initial[i])) throw Error('ID replay drift after a reverse seek')
  return {images,rows,counts:resourceCounts(gl)}
}

const samples=JSON.parse(read(path('gallery/samples.json')))
assert.equal(samples.length,11)
assert.deepEqual(samples.map(s=>s.hit),['node-0','node-0','','','','','','','','node-0','node-0'])
assert.deepEqual(samples.map(s=>s.head),samples.map(s=>s.hit?'crossing':'outside'))
const {serve}=await import('../tools/server.mjs')
const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(url,r=>r.fulfill({contentType:'text/html',
    body:'<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>'}))
  for(const name of ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js','utils/SkeletonUtils.js']) {
    await page.route(url+name,r=>r.fulfill({path:'node_modules/three/examples/jsm/'+name}))
  }
  await page.route(url+'puppet.gltf',r=>r.fulfill({path:source+'puppet.gltf'}))
  await page.route(url+'demo',r=>r.fulfill({path:path('gallery/scene.html')}))
  await page.goto(url)
  const {fixed,...stats}=await page.evaluate(reference,samples)
  console.log(stats)
  assert.equal(stats.revision,'188')
  for(const e of [stats.vertices,stats.bounds,stats.joints]) assert(e<.00002)
  const {images,rows,counts}=await page.evaluate(captures,fixed)
  console.table(rows)
  for(const {time,png} of images) writeFileSync(path('pose-'+time+'.png'),Buffer.from(png,'base64'))
  for(const r of rows) {
    assert(r.idErrors<=4 && r.shadowErrors<=8 && r.shaded>100)
    if(r.time>0) assert(r.changed>1000 && r.shadowChanges>100)
  }
  assert(Object.values(counts).every(v=>v===0))
  await page.goto(pathToFileURL(path('gallery/scene.html')).href)
  await page.locator('body[data-frame=ready]').waitFor()
  await page.locator('#pause').evaluate(b=>b.click())
  assert.equal(await page.locator('#pause').textContent(),'Resume')
  assert.deepEqual(errors,[])
  writeFileSync(path('results.json'),JSON.stringify({...stats,rows},null,2)+'\n')
} finally {await browser?.close(); server.close()}
