import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { productPage } from '../tools/product-page.mjs'

const out = resolve('out/product-comparison')
const fixture = 'examples/browser/gltf/assets/camera.glb'
mkdirSync(out,{recursive:true})
const work = mkdtempSync(resolve(out,'consumer-'))
const path = name => resolve(work,name)
const file = name => resolve(out,name)
const manifest = readFileSync('package.blood','utf8')
const pin = manifest.match(/toolchain: "[^"]+"/)[0]
cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
cpSync(fixture,path('gallery/camera.glb'))

// Only the test harness uses Node. Hide all node/npm installations (including
// version managers and bundled copies) from the Blood consumer process.
const env = {...process.env}
const key = Object.keys(env).find(k=>k.toLowerCase()==='path')
const tools = ['node','node.exe','npm','npm.exe','npm.cmd','npm.ps1','npm.bat']
env[key] = env[key].split(delimiter).filter(dir=>dir && !tools.some(name=>existsSync(resolve(dir,name)))).join(delimiter)
function compile(name,source) {
  cpSync(source,path('gallery/main.blood'))
  execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
    cwd:path('gallery'),windowsHide:true,stdio:'inherit',env
  })
  cpSync(path('gallery/scene.html'),file(name+'.html'))
}
compile('product','examples/browser/product/main.blood')
compile('starter','examples/browser/main.blood')

// Three independently loads the fixture, builds a perspective camera and
// raycasts interior pixels. Each draw in a multi-primitive node has one ID.
async function reference({camera,pass,product,samples}) {
  const T = await import('three')
  const {GLTFLoader} = await import('/loaders/GLTFLoader.js')
  const {scene:model,parser} = await new GLTFLoader().loadAsync('/camera.glb')
  const scene = new T.Scene()
  scene.add(model)
  const renderer = new T.WebGLRenderer({antialias:false})
  renderer.setSize(innerWidth,innerHeight)
  renderer.setClearColor(pass.background)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const cam = new T.PerspectiveCamera(camera.fov_y*180/Math.PI,innerWidth/innerHeight,camera.near,camera.far)
  cam.position.fromArray(camera.eye)
  cam.up.fromArray(camera.up)
  cam.lookAt(...camera.target)
  cam.updateMatrixWorld()
  for (const l of pass.rig.lights) {
    const key = new T.DirectionalLight(new T.Color(...l.color),l.intensity)
    key.position.fromArray(l.position)
    key.target.position.fromArray(l.target)
    if (l.shadow) {
      const {span,near,far,size,bias,normal_bias} = l.shadow
      key.castShadow = true
      key.shadow.mapSize.set(size,size)
      key.shadow.bias = -bias
      key.shadow.normalBias = normal_bias
      const side = span/2
      Object.assign(key.shadow.camera,{near,far,left:-side,right:side,top:side,bottom:-side})
      key.shadow.camera.updateProjectionMatrix()
    }
    scene.add(key,key.target)
  }
  const {width,height,data} = pass.rig.environment
  // Three's file cube convention reflects X. These studio faces are uniform.
  const faces = [1,0,2,3,4,5].map(i=>{
    const bytes = new Uint8Array(width*height*4)
    for(let p=0;p<width*height;p++) {
      const k = 3*(p+i*width*height)
      bytes.set([data[k],data[k+1],data[k+2],255],p*4)
    }
    return new T.DataTexture(bytes,width,height)
  })
  scene.environment = new T.CubeTexture(faces)
  scene.environment.needsUpdate = true
  scene.environmentIntensity = pass.rig.environment_intensity
  function nodeID(obj) {
    while (obj) {
      const index = parser.associations.get(obj)?.nodes
      if (index!==undefined) return 'node-'+index
      obj=obj.parent
    }
  }
  const meshes = []
  scene.traverse(o=>{
    if (!o.isMesh) return
    o.castShadow = o.receiveShadow = true
    meshes.push(o)
  })
  function capture() {
    renderer.render(scene,cam)
    return renderer.domElement.toDataURL().split(',')[1]
  }
  const original = capture()
  scene.environmentIntensity = 0
  if (capture()===original) throw Error('Environment did not contribute to the Three.js reference')
  scene.environmentIntensity = pass.rig.environment_intensity
  const hits = samples.map(([x,y])=>{
    const ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2(2*(x+.5)/innerWidth-1,1-2*(y+.5)/innerHeight),cam)
    return nodeID(ray.intersectObjects(meshes,false)[0]?.object)
  })
  const source = meshes.map(o=>({id:nodeID(o),metal:o.material.metalness,rough:o.material.roughness}))
  const f = product.finishes[0]
  for (const o of meshes) if (nodeID(o)===product.selected) {
    const m = f.material
    o.material = new T.MeshPhysicalMaterial({color:new T.Color(...f.color),metalness:m.metalness,
      roughness:m.roughness,clearcoat:m.clearcoat,clearcoatRoughness:m.clearcoat_roughness,side:o.material.side})
  }
  const changed = capture()
  renderer.dispose()
  return {original,changed,hits,source,revision:T.REVISION,projection:cam.projectionMatrix.elements,view:cam.matrixWorldInverse.elements}
}

const viewport = {width:800,height:600}
const samples = [[212,315],[397,270],[327,350],[254,159],[554,173],[482,178]]
const browser = await chromium.launch()
try {
  const page = await browser.newPage({offline:true,viewport,hasTouch:true})
  page.setDefaultTimeout(15000)
  const requests = [], errors = []
  page.on('pageerror',err=>errors.push(err.message))
  page.on('request',req=>{ if (/^https?:/.test(req.url())) requests.push(req.url()) })
  async function open(name) {
    await page.goto(pathToFileURL(file(name+'.html')).href)
    await page.waitForSelector('body[data-frame]')
    assert.equal(await page.getAttribute('body','data-frame'),'ready',await page.innerText('output'))
  }
  async function capture(name) {
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    const image = await page.screenshot({style:'header,nav{display:none !important} canvas{outline:none !important}'})
    if (name) writeFileSync(file(name+'.png'),image)
    return image
  }
  await open('starter')
  const starter = await capture()
  await page.click('#plus')
  assert(!(await capture()).equals(starter))
  await page.click('#reset')
  assert((await capture()).equals(starter))

  await open('product')
  const state = () => page.evaluate(()=>{
    const p = window.blood3dProduct
    return {id:p.selected,finish:p.finish,eye:[...p.frame.eye],target:[...p.frame.target]}
  })
  const home = await state()
  const original = await capture('blood')
  const info = await page.evaluate(()=>{
    const [{camera},{product,passes:[pass]}] = JSON.parse(document.querySelector('#scene').textContent)
    const {view,projection} = window.blood3dProduct.frame
    return {camera,pass,product,view:[...view],projection:[...projection]}
  })
  const ref = await browser.newPage({viewport})
  ref.on('pageerror',err=>errors.push(err.message))
  ref.on('console',msg=>{ if (msg.type()==='error') errors.push(msg.text()) })
  const files = new Map([['/camera.glb',fixture]])
  for(const f of ['three.module.js','three.core.js']) files.set('/'+f,'node_modules/three/build/'+f)
  for(const f of ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js','utils/SkeletonUtils.js']) {
    files.set('/'+f,'node_modules/three/examples/jsm/'+f)
  }
  await ref.route('**/*',route=>{
    const {pathname} = new URL(route.request().url())
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>'})
    return files.has(pathname) ? route.fulfill({path:files.get(pathname)}) : route.abort()
  })
  await ref.goto('http://localhost/')
  const three = await ref.evaluate(reference,{...info,samples})
  assert.equal(three.revision,'188')
  writeFileSync(file('three.png'),Buffer.from(three.original,'base64'))
  writeFileSync(file('three-lagoon.png'),Buffer.from(three.changed,'base64'))
  assert.notEqual(three.original,three.changed)
  const cameraError = Math.max(...['view','projection'].flatMap(k=>three[k].map((n,i)=>Math.abs(n-info[k][i]))))
  assert(cameraError<1e-5)
  const {parts} = info.product
  assert.equal(parts.length,6)
  assert.deepEqual(three.hits,parts.map(p=>p.id))
  assert.equal(info.pass.draws.length,three.source.length)
  for (const {id,metal,rough} of three.source) {
    const code = parts.find(p=>p.id===id).code
    assert(info.pass.draws.some(d=>d.code===code && d.cast_shadow && d.receive_shadow &&
      Math.abs(d.material.roughness-rough)<1e-6 && Math.abs(d.material.metalness-metal)<1e-6))
  }
  const hits = []
  for (const [i,[x,y]] of samples.entries()) {
    if (i%2) await page.touchscreen.tap(x,y)
    else await page.mouse.click(x,y)
    hits.push((await state()).id)
  }
  assert.deepEqual(hits,three.hits)
  await page.selectOption('#part',home.id)
  await page.selectOption('#finish','Lagoon')
  assert(!(await capture('blood-lagoon')).equals(original))
  await page.selectOption('#finish','Original')
  assert((await capture()).equals(original))
  await page.selectOption('#part','node-4')
  await page.selectOption('#finish','Champagne')
  await page.selectOption('#part','node-5')
  assert.equal((await state()).finish,'','Shared mesh must not share replacement materials')
  await page.selectOption('#part','node-4')
  assert.equal((await state()).finish,'Champagne')
  await page.click('#focus')
  const focused = await state()
  const dial = parts.find(p=>p.id==='node-4')
  assert(focused.target.every((v,i)=>Math.abs(v-(dial.min[i]+dial.max[i])/2)<1e-5))
  await page.selectOption('#finish','Original')
  await page.click('#reset')
  assert.deepEqual(await state(),home)
  assert((await capture()).equals(original))

  await page.mouse.move(400,300)
  await page.mouse.down()
  await page.mouse.move(470,320,{steps:3})
  await page.mouse.up()
  const orbit = await state()
  assert.notDeepEqual(orbit.eye,home.eye)
  assert.equal(orbit.id,home.id)
  await page.mouse.wheel(0,210)
  await page.waitForFunction(eye=>window.blood3dProduct.frame.eye.some((n,i)=>n!==eye[i]),orbit.eye)
  await page.click('#reset')
  const cdp = await page.context().newCDPSession(page)
  const touch = (type,...xs) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:xs.map((x,id)=>({x,y:300,id}))})
  await touch('touchStart',300,500)
  await touch('touchMove',240,560)
  await touch('touchEnd')
  const pinch = await state()
  const distance = s => Math.hypot(...s.eye.map((v,i)=>v-s.target[i]))
  assert(distance(pinch)<distance(home)*.9)
  await page.click('#reset')
  assert((await capture()).equals(original))
  assert.deepEqual(requests,[])
  assert.deepEqual(errors,[])
  // Compare only covered pixels so empty background cannot hide shading differences.
  const differences = await ref.evaluate(async ({blood,three,background})=>{
    const c = document.createElement('canvas')
    c.width = innerWidth
    c.height = innerHeight
    const ctx = c.getContext('2d',{willReadFrequently:true})
    async function pixels(data) {
      const bitmap = new Image()
      bitmap.src='data:image/png;base64,'+data
      await bitmap.decode()
      ctx.drawImage(bitmap,0,0)
      return ctx.getImageData(0,0,c.width,c.height).data
    }
    const a = await pixels(blood), b = await pixels(three)
    let mismatch=0,covered=0,delta=0
    for(let i=0;i<a.length;i+=4) {
      const visible = p=>(p[i]<<16|p[i+1]<<8|p[i+2])!==background
      if (!visible(a) && !visible(b)) continue
      if (visible(a)!==visible(b)) mismatch++
      covered++
      for(let j=i;j<i+3;j++) delta+=Math.abs(a[j]-b[j])
    }
    return {coverageMismatch:mismatch/covered,meanAbsoluteChannelError:delta/(covered*3)}
  },{blood:original.toString('base64'),three:three.original,background:info.pass.background})
  assert(differences.coverageMismatch<.01,JSON.stringify(differences))
  assert(differences.meanAbsoluteChannelError<12,JSON.stringify(differences))
  const results = {revision:three.revision,cameraError,samples,blood:hits,three:three.hits,externalRequests:requests.length,...differences}
  writeFileSync(file('results.json'),JSON.stringify(results,null,2)+'\n')
  writeFileSync(file('index.html'),productPage(results))
  console.log('Product viewer',results)
} finally { await browser.close() }
