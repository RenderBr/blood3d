import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { buildRunner, loadWasm } from '../tools/runner.mjs'
import { comparisonPage } from '../tools/procedural-page.mjs'
import { serve } from '../tools/server.mjs'

const output = 'out/procedural-comparison'
mkdirSync(output,{recursive:true})
const wasm = loadWasm(buildRunner(null,'procedural_probe'))
const length = wasm.procedural_probe(0,0) >>> 0
const ptr = wasm.blood_alloc(length,16) >>> 0
assert(ptr && length && wasm.procedural_probe(ptr,length)===length)
const input = JSON.parse(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer,ptr,length)))
wasm.blood_free(ptr,length)
assert(input.meshes,JSON.stringify(input))

// Generate the comparison independently with r188. The two renderers receive
// different buffers but identical camera, irradiance, background and viewport.
async function compare({meshes,curve}) {
  const T = await import('/three.module.js')
  const {makeGeometryRenderer} = await import('/geometry.js')
  const {backend,readPixels} = await import('/world.js')
  const shape = new T.Shape()
  shape.moveTo(-1,-1).lineTo(1,-1).lineTo(1,1).lineTo(-1,1).closePath()
  const hole = new T.Path()
  hole.moveTo(-.45,-.45).lineTo(-.45,.45).lineTo(.45,.45).lineTo(.45,-.45).closePath()
  shape.holes.push(hole)
  const reference = {
    plane:new T.PlaneGeometry(2,1,3,2),
    box:new T.BoxGeometry(2,1.5,1,2,3,1),
    ring:new T.RingGeometry(.5,1,16),
    circle:new T.CircleGeometry(1,16),
    torus:new T.TorusGeometry(1,.25,12,32),
    sphere:new T.SphereGeometry(1,16,8),
    cylinder:new T.CylinderGeometry(.5,1,2,16,3,false),
    cone:new T.ConeGeometry(1,2,16,3,false),
    hole:new T.ShapeGeometry(shape)
  }
  const spline = new T.CubicBezierCurve3(new T.Vector3(-1,0,0),new T.Vector3(-.4,1,0),
    new T.Vector3(.4,-1,0),new T.Vector3(1,0,0))
  const expected = spline.getPoints(32).flatMap(v=>v.toArray())
  function delta(a,b) {
    if (a.length !== b.length) throw Error('Different component counts')
    return Math.max(...a.map((v,i)=>Math.abs(v-b[i])))
  }
  const size = 240
  const canvas = () => Object.assign(document.createElement('canvas'),{width:size,height:size})
  const three = new T.WebGLRenderer({canvas:canvas(),antialias:false,alpha:false})
  three.setClearColor(0,1)
  three.getContext().disable(three.getContext().DITHER)
  const target = canvas(), ctx = canvas().getContext('2d')
  const camera = new T.PerspectiveCamera(44,1,.1,100)
  camera.position.set(1.4,1.1,4)
  camera.lookAt(0,0,0)
  camera.updateMatrixWorld()
  const view = {view:camera.matrixWorldInverse.elements,projection:camera.projectionMatrix.elements}
  const lighting = {ambient:.24,directional:.74,toward_light:new T.Vector3(1,1,2).normalize().toArray(),background:0}
  const material = new T.ShaderMaterial({
    side:T.DoubleSide,
    vertexShader:`
      varying vec3 n;
      void main() {
        n = normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 n;
      void main() {
        float light = .24 + .74 * max(0., dot(normalize(n), normalize(vec3(1.,1.,2.))));
        gl_FragColor = vec4(vec3(pow(light,1./2.2)),1.);
      }`
  })
  const images = {}, rows = []
  function capture(name,pixels) {
    const data = ctx.createImageData(size,size)
    for (let y=0;y<size;y++) {
      data.data.set(pixels.subarray(4*y*size,4*(y+1)*size),4*(size-y-1)*size)
    }
    ctx.putImageData(data,0,0)
    images[name+'.png'] = ctx.canvas.toDataURL().split(',')[1]
  }
  for (const {name,mesh,bounds} of meshes) {
    const ref = reference[name]
    ref.computeBoundingBox()
    const actual = mesh.buffers[0].data
    const vertices = actual.length/8
    const verticesThree = ref.attributes.position.count
    const errors = {}
    // Shape triangulation can pick a different first vertex or diagonal.
    function attributes(index) {
      const row = []
      for (const key of ['position','normal','uv']) {
        const a = ref.attributes[key]
        for (let i=0;i<a.itemSize;i++) row.push(a.getComponent(index,i))
      }
      return row
    }
    const rowsThree = Array.from({length:verticesThree},(_,i)=>attributes(i))
    if (vertices===verticesThree) {
      let error = 0
      for (let i=0; i<vertices; i++) {
        const point = actual.slice(8*i,8*i+8)
        error = Math.max(error,name==='hole' ? Math.min(...rowsThree.map(row=>delta(point,row))) : delta(point,rowsThree[i]))
      }
      errors.attribute = error
    }
    errors.bounds = Math.max(delta(bounds.min,ref.boundingBox.min.toArray()),delta(bounds.max,ref.boundingBox.max.toArray()))
    const scene = new T.Scene()
    scene.add(new T.Mesh(ref,material))
    three.render(scene,camera)
    const b = readPixels(three.getContext())
    const renderer = makeGeometryRenderer(target,mesh,{lighting})
    renderer.draw(view)
    const a = readPixels(renderer.gl)
    if (renderer.gl.getError() || three.getContext().getError()) throw Error('GL error for '+name)
    renderer.dispose()
    const map = new Uint8Array(a.length)
    let different=0, covered=0, sum=0
    for (let i=0;i<a.length;i+=4) {
      const e = Math.max(...[0,1,2].map(j=>Math.abs(a[i+j]-b[i+j])))
      if (e>1) different++
      if (b[i]) covered++
      sum+=e
      map[i]=Math.min(255,e*16)
      map[i+3]=255
    }
    capture(name+'-blood',a)
    capture(name+'-three',b)
    capture(name+'-error',map)
    rows.push({name,vertices,verticesThree,triangles:mesh.indices.length/3,trianglesThree:ref.index.count/3,
      bounds,errors,covered,different,mean:sum/(size*size)})
    ref.dispose()
  }
  material.dispose()
  three.dispose()
  return {images,revision:T.REVISION,backend:backend(target.getContext('webgl2')),
    size,curveError:delta(curve,expected),rows,expectedNames:Object.keys(reference)}
}

const {server,url} = await serve()
let browser
try {
  browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page = await browser.newPage()
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const {images,...summary} = await page.evaluate(compare,input)
  for (const [name,data] of Object.entries(images)) writeFileSync(output+'/'+name,Buffer.from(data,'base64'))
  writeFileSync(output+'/results.json',JSON.stringify(summary,null,2)+'\n')
  writeFileSync(output+'/index.html',comparisonPage(summary))
  console.table(summary.rows.map(({name,vertices,triangles,different,errors})=>({name,vertices,triangles,different,...errors})))
  assert.equal(summary.revision,'188')
  assert(summary.curveError <= 1e-5)
  assert.deepEqual(summary.rows.map(row=>row.name),summary.expectedNames)
  for (const r of summary.rows) {
    assert.equal(r.vertices,r.verticesThree,r.name+' vertices')
    assert.equal(r.triangles,r.trianglesThree,r.name+' triangles')
    assert(r.errors.attribute<=1e-5 && r.errors.bounds<=1e-5,r.name+' geometry')
    assert(r.covered>1000 && r.different<=4 && r.mean<=.03,r.name+' pixel mismatch')
  }
} finally { await browser?.close(); server.close() }
