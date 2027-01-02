import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { buildRunner, loadWasm } from '../tools/runner.mjs'
import { serve } from '../tools/server.mjs'

const chrome = process.argv.includes('--chrome')
const output = chrome ? 'out/conformance-chrome' : 'out/conformance'
mkdirSync(output, {recursive:true})
const config = { width:240, height:320, seed:188, time:0, colorSpace:'srgb-linear',
  numericTolerance:1e-5, idTolerance:0, shadeTolerance:1 }
const results = { replay:chrome ? 'node tests/test-conformance.mjs --chrome' : 'npm run test:conformance', config, passed:false }
const save = (file, data) => writeFileSync(output + '/' + file, data)
const json = data => JSON.stringify(data, null, 2) + '\n'

function probe() {
  const wasm = loadWasm(buildRunner(null, 'graph_probe'))
  const length = wasm.graph_probe(0, 0) >>> 0
  const ptr = wasm.blood_alloc(length, 16) >>> 0
  assert(ptr && length && wasm.graph_probe(ptr, length) === length)
  const frames = JSON.parse(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, ptr, length)))
  wasm.blood_free(ptr, length)
  assert(Array.isArray(frames), json(frames))
  assert.deepEqual(frames.map(f => f.name), ['occluded','revealed'])
  return frames
}

// Runs in the browser. The reference uses its own hierarchy, camera, ID
// assignment, lighting and transfer function. Only the mesh bytes are shared.
async function compare({frames, config}) {
  const T = await import('/three.module.js')
  const { worldFromInstance, makeRenderer, drawsFor, context, readPixels, backend } = await import('/world.js')
  const { width, height } = config
  T.MathUtils.seededRandom(config.seed)
  const canvas = () => Object.assign(document.createElement('canvas'), {width,height})
  const { instance } = await WebAssembly.instantiateStreaming(fetch('/world.wasm'))
  const world = worldFromInstance(instance, frames[0].retained)
  const gl = context(canvas())
  let uploads = 0
  const upload = gl.bufferData.bind(gl)
  gl.bufferData = (...args) => { uploads++; return upload(...args) }
  const draws = drawsFor(world.scene)
  const blood = makeRenderer(gl.canvas, {...world,fast:false}, draws)
  const initialUploads = uploads
  const three = new T.WebGLRenderer({canvas:canvas(), alpha:false, antialias:false})
  three.outputColorSpace = T.LinearSRGBColorSpace
  const ref = three.getContext()
  ref.disable(ref.DITHER)
  const camera = new T.PerspectiveCamera(60, width/height, .1, 100)
  camera.position.z = 6
  camera.updateMatrixWorld()
  const vp = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const frustum = new T.Frustum().setFromProjectionMatrix(vp)
  const scene = new T.Scene()
  const rig = new T.Group(), joint = new T.Group()
  rig.position.set(-1,1.1,0)
  rig.scale.set(1.4,.8,1)
  joint.rotation.set(.25,.4,.3,'ZYX')
  scene.add(rig)
  rig.add(joint)
  const data = world.geometry.get('box')
  const mesh = new T.BufferGeometry()
  const buffer = new T.InterleavedBuffer(data.vertices, 6)
  mesh.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0))
  mesh.setAttribute('normal', new T.InterleavedBufferAttribute(buffer, 3, 3))
  mesh.setIndex(new T.BufferAttribute(data.indices, 1))
  const color = code => new T.Color().setHex(code, T.LinearSRGBColorSpace)
  const objects = {rig, joint}
  const surfaces = []
  function box(name, position, size, tint, parent = scene) {
    const node = new T.Group()
    node.position.fromArray(position)
    objects[name] = node
    parent.add(node)
    const code = ((surfaces.length+1) * 0x9e3779) % 0x1000000
    const material = new T.ShaderMaterial({
      side:T.DoubleSide,
      uniforms:{ paint:{value:color(tint)}, light:{value:new T.Vector3(-.6,1,.5).normalize()},
        ids:{value:false}, gamma:{value:2.2} },
      vertexShader:`
        varying vec3 n;
        void main() {
          n = normalMatrix * normal;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position,1.);
        }`,
      fragmentShader:`
        varying vec3 n;
        uniform vec3 paint, light;
        uniform bool ids;
        uniform float gamma;
        void main() {
          float irradiance = .26 + .86 * max(dot(normalize(n),light),0.);
          gl_FragColor = vec4(ids ? paint : paint * pow(irradiance,1./gamma),1.);
        }`
    })
    const object = new T.Mesh(mesh, material)
    object.scale.fromArray(size)
    node.add(object)
    surfaces.push({name, code, tint, material})
    return node
  }
  box('amber',[-.1,.3,0],[1,1,1],0xe58a3d,joint)
  box('edge',[2.5,-1.5,0],[1,1,1],0x69ce84)
  const front = box('front',[0,0,1],[1.25,1.25,.5],0x49a5d2)
  box('outside',[8,0,0],[1,1,1],0xffffff)
  box('rear',[0,0,-1],[.9,.9,.9],0xbc4783)

  function reference(ids, fault = '') {
    for (const {name,code,tint,material} of surfaces) {
      const uniforms = material.uniforms
      uniforms.ids.value = ids
      uniforms.paint.value = color(ids ? (fault === 'id' && name === 'front' ? 42 : code) : tint)
      uniforms.gamma.value = fault === 'color' ? 1 : 2.2
    }
    three.setClearColor(color(ids ? 0 : 0x151728),1)
    three.render(scene,camera)
    return readPixels(ref)
  }
  function queries(report) {
    scene.updateMatrixWorld(true)
    let maxError = 0
    const failures = []
    function numeric(label, actual, expected) {
      if (actual?.length !== expected.length) { failures.push(label); return }
      const error = Math.max(...expected.map((v,i) => Math.abs(actual[i]-v)))
      if (!(error <= config.numericTolerance)) failures.push(label)
      maxError = Math.max(maxError,error)
    }
    numeric('view',report.camera.view,camera.matrixWorldInverse.elements)
    numeric('projection',report.camera.projection,camera.projectionMatrix.elements)
    for (const [name,node] of Object.entries(objects)) {
      const o = report.objects.find(x => x.id === name)
      if (!o) { failures.push(name); continue }
      numeric(name+'.world',o.world,node.matrixWorld.elements)
      const bounds = new T.Box3().setFromObject(node)
      numeric(name+'.min',o.bounds?.min,bounds.min.toArray())
      numeric(name+'.max',o.bounds?.max,bounds.max.toArray())
      const inside = frustum.planes.every(p => p.distanceToPoint(new T.Vector3(
        ...['x','y','z'].map(k => (p.normal[k] < 0 ? bounds.max : bounds.min)[k]))) >= 0)
      const relation = !frustum.intersectsBox(bounds) ? 'outside' : inside ? 'inside' : 'crossing'
      if (o.frustum !== relation) failures.push(name+'.frustum')
    }
    if (report.objects.length !== Object.keys(objects).length) failures.push('count')
    return {maxError, failures}
  }

  const images = {}
  const ctx = canvas().getContext('2d')
  function png(key,pixels) {
    const data = ctx.createImageData(width,height)
    for (let y=0;y<height;y++) {
      data.data.set(pixels.subarray(y*width*4,(y+1)*width*4),(height-1-y)*width*4)
    }
    ctx.putImageData(data,0,0)
    images[key+'.png'] = ctx.canvas.toDataURL().split(',')[1]
  }
  function diff(key,a,b,tolerance) {
    const map = new Uint8Array(a.length)
    let maxError = 0, failedPixels = 0
    for (let i=0;i<a.length;i+=4) {
      let e=0
      for (let j=i;j<i+4;j++) e = Math.max(e,Math.abs(a[j]-b[j]))
      if (e>tolerance) failedPixels++
      maxError = Math.max(maxError,e)
      map[i] = Math.min(255,e*16)
      map[i+3] = 255
    }
    png(key+'-blood',a)
    png(key+'-three',b)
    png(key+'-error',map)
    return {maxError,failedPixels}
  }
  const cases = [], controls = {}
  for (const {name,retained} of frames) {
    if (name === 'revealed') {
      rig.position.set(1,1.2,0)
      rig.rotation.z = -.4
      rig.scale.set(.9,1.4,1)
      joint.add(front)
      const wrong = structuredClone(retained)
      wrong.objects.find(o => o.id === 'rear').id = 'unknown'
      let rejected = false
      try { blood.updateTransforms(wrong) } catch { rejected = true }
      if (!rejected || blood.updateTransforms(frames[0].retained) !== 0) {
        throw Error('Invalid edit was accepted or partially applied')
      }
      if (blood.updateTransforms(retained) !== 2) throw Error('Expected just amber and front to move')
    }
    const metrics = queries(retained)
    const shot = ids => { blood.draw(retained.camera,ids,true); return readPixels(gl) }
    const ids = shot(true), shaded = shot(false)
    const rear = surfaces.find(x => x.name === 'rear').code
    let rearPixels = 0
    for (let i=0;i<ids.length;i+=4) {
      if (ids[i]*65536+ids[i+1]*256+ids[i+2] === rear) rearPixels++
    }
    cases.push({name, metrics, rearPixels,
      ids:diff(name+'-ids',ids,reference(true),config.idTolerance),
      shaded:diff(name+'-shaded',shaded,reference(false),config.shadeTolerance)})
    if (name === 'occluded') {
      rig.position.x += .1
      controls.transform = queries(retained)
      rig.position.x = -1
      controls.id = diff('broken-id',ids,reference(true,'id'),config.idTolerance)
      controls.color = diff('broken-color',shaded,reference(false,'color'),config.shadeTolerance)
    }
  }
  const summary = {three:T.REVISION, colorSpace:three.outputColorSpace, backend:backend(gl),
    initialUploads, extraUploads:uploads-initialUploads, errors:[gl.getError(),ref.getError()], cases, controls}
  // Keep the final, verified shaded frame live until Node accepts all checks.
  window.timeRevealed = async () => {
    const { measure } = await import('/compare.js')
    const warmups = 12, samples = 60
    const engines = [
      { gl, draw:c => blood.draw(c,false,true) },
      { gl:ref, draw:() => three.render(scene,camera) }
    ]
    const [blood3d,threejs] = await measure(engines,Array(samples).fill(frames[1].retained.camera),warmups,0)
    if (!(blood3d.synchronized_ms.median > 0 && threejs.synchronized_ms.median > 0)) {
      throw Error('Timing resolution insufficient for the revealed frame')
    }
    return {warmups,samples,blood3d,threejs}
  }
  window.disposeFixture = () => {
    blood.dispose()
    world.dispose()
    surfaces.forEach(s => s.material.dispose())
    mesh.dispose()
    three.dispose()
  }
  return {summary,images}
}

let server, browser
try {
  const frames = probe()
  save('frames.json',json(frames))
  const site = await serve(0,buildRunner(null,'geometry'),true)
  server = site.server
  browser = await chromium.launch(chrome ? {channel:'chrome'} : {})
  results.browser = browser.version()
  const page = await browser.newPage()
  // Freeze the scene clock without quantizing the browser's performance timer.
  await page.addInitScript(time => {
    const RealDate = Date
    window.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [time])) }
      static now() { return time }
    }
  }, config.time)
  await page.route(site.url,route => route.fulfill({
    contentType:'text/html',body:'<!doctype html>',
    headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}
  }))
  await page.goto(site.url)
  const {summary,images} = await page.evaluate(compare,{frames,config})
  Object.assign(results,summary,{images:Object.keys(images)})
  for (const [key,data] of Object.entries(images)) save(key,Buffer.from(data,'base64'))
  assert.equal(summary.three,'188')
  assert.equal(summary.colorSpace,config.colorSpace)
  assert.deepEqual(summary.errors,[0,0])
  for (const frame of frames) {
    assert.deepEqual(frame.full.diagnostics,[])
    assert.deepEqual(frame.retained,frame.full,frame.name+' differs from a full resolve')
  }
  for (const c of summary.cases) {
    assert.deepEqual(c.metrics.failures,[],c.name+' transforms and bounds')
    assert.equal(c.ids.failedPixels,0,c.name+' ID mismatch')
    assert.equal(c.shaded.failedPixels,0,c.name+' shade mismatch')
  }
  assert.equal(summary.cases[0].rearPixels,0)
  assert(summary.cases[1].rearPixels > 0)
  assert(summary.initialUploads > 0 && summary.extraUploads === 0)
  assert(summary.controls.transform.failures.includes('amber.world'))
  assert(summary.controls.id.failedPixels > 0 && summary.controls.color.failedPixels > 0)
  results.passed = true
  console.log('Retained graph and Three.js r188 conformance passed. See '+output+'/results.json')
  save('results.json',json(results))
  if (process.argv.includes('--timing')) {
    const timings = await page.evaluate(() => window.timeRevealed())
    save('timing.json',json({replay:chrome ? 'node tests/test-conformance.mjs --timing --chrome' : 'npm run benchmark:conformance', fixture:'revealed',
      backend:summary.backend, browser:results.browser, config, ...timings}))
    console.log('Revealed frame timings saved to '+output+'/timing.json')
  }
  await page.evaluate(() => window.disposeFixture())
} catch (error) {
  if (!results.passed) results.error = error.stack
  throw error
} finally {
  if (!results.passed) save('results.json',json(results))
  await browser?.close()
  server?.close()
}
