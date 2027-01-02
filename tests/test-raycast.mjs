import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { buildRunner, loadWasm } from '../tools/runner.mjs'
import { serve } from '../tools/server.mjs'

function probe() {
  const wasm = loadWasm(buildRunner(null, 'raycast_probe'))
  const n = wasm.raycast_probe(0, 0) >>> 0
  const ptr = wasm.blood_alloc(n, 16) >>> 0
  assert(ptr && n && wasm.raycast_probe(ptr, n) === n)
  const data = JSON.parse(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, ptr, n)))
  wasm.blood_free(ptr, n)
  assert.equal(data.samples?.length, 8, JSON.stringify(data))
  assert.deepEqual(data.report.diagnostics, [])
  return data
}

async function reference({report, samples}) {
  const T = await import('/three.module.js')
  const { worldFromInstance, makeRenderer, drawsFor, context } = await import('/world.js')
  const { instance } = await WebAssembly.instantiateStreaming(fetch('/world.wasm'))
  const world = worldFromInstance(instance, report)
  const draws = drawsFor(report)
  const width = 320, height = 240
  const gl = context(Object.assign(document.createElement('canvas'), {width, height}))
  const renderer = makeRenderer(gl.canvas, {...world, fast:false}, draws)
  // Use the same indexed triangles for box face IDs. Three builds its own
  // camera, object transforms, instanced plane geometry and ray intersections.
  const {vertices, indices} = world.geometry.get('box')
  const buffer = new T.InterleavedBuffer(vertices, 6)
  const box = new T.BufferGeometry()
  box.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0))
  box.setAttribute('normal', new T.InterleavedBufferAttribute(buffer, 3, 3))
  box.setAttribute('uv', new T.Float32BufferAttribute(Array(6).fill([0,0,1,0,1,1,0,1]).flat(), 2))
  box.setIndex(new T.BufferAttribute(indices, 1))
  const material = new T.MeshBasicMaterial({side:T.DoubleSide})
  const front = new T.Mesh(box, material), rear = new T.Mesh(box, material)
  front.name = 'front'
  front.position.z = .7
  front.rotation.set(.1, .25, 0, 'ZYX')
  front.scale.set(1.25, 1.2, .6)
  rear.name = 'rear'
  rear.position.z = -.8
  rear.scale.set(3, 2, .5)
  const panels = new T.InstancedMesh(new T.PlaneGeometry(2, 2, 2, 2), material, 2)
  panels.name = 'panels'
  panels.rotation.y = .27
  panels.scale.set(1.5, .7, .9)
  panels.setMatrixAt(0, new T.Matrix4().makeTranslation(.1, 0, -.6))
  panels.setMatrixAt(1, new T.Matrix4().makeTranslation(-.25, 0, 1))
  for (const obj of [front, rear, panels]) obj.updateMatrixWorld(true)

  const info = hit => ({
    id:hit.object.name, instance:hit.instanceId ?? null, face:hit.faceIndex, distance:hit.distance,
    position:hit.point.toArray(), uv:hit.uv.toArray(),
    normal:hit.normal.applyNormalMatrix(new T.Matrix3().getNormalMatrix(hit.object.matrixWorld)).toArray()
  })
  const cases = samples.map(({ortho, x, y, view, projection}) => {
    const camera = ortho ? new T.OrthographicCamera(-4,4,3,-3,.2,20) : new T.PerspectiveCamera(60,width/height,.2,20)
    camera.position.z = 5
    camera.updateMatrixWorld(true)
    const ray = new T.Raycaster()
    ray.setFromCamera(new T.Vector2(2*x/width-1,1-2*y/height), camera)
    renderer.draw({view, projection, eye:[0,0,5]}, true, true)
    const px = new Uint8Array(4)
    gl.readPixels(Math.floor(x), height-1-Math.floor(y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
    const code = (px[0] << 16) + (px[1] << 8) + px[2]
    const picked = code ? draws.find(d => d.code === code)?.id ?? 'unknown' : null
    return {picked, hits:ray.intersectObjects([front, rear]).map(info), panels:ray.intersectObject(panels).map(info)}
  })
  renderer.dispose()
  world.dispose()
  return {cases, revision:T.REVISION, error:gl.getError()}
}

const data = probe()
const {server, url} = await serve(0, buildRunner(null, 'geometry'), true)
let browser
try {
  browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page = await browser.newPage()
  await page.route(url, route => route.fulfill({contentType:'text/html', body:'<!doctype html>'}))
  await page.goto(url)
  const {cases, revision, error} = await page.evaluate(reference, data)
  assert.equal(revision, '188')
  assert.equal(error, 0)
  let total = 0, maxError = 0
  for (const [i, sample] of data.samples.entries()) {
    const label = (sample.ortho ? 'orthographic' : 'perspective') + ' x=' + sample.x
    const expected = cases[i]
    assert.equal(expected.picked, ['front','rear','rear',null][i%4], label)
    assert.equal(sample.hits[0]?.id ?? null, expected.picked, label + ' visible ID')
    for (const key of ['hits','panels']) {
      assert.equal(sample[key].length, expected[key].length, label + ' ' + key)
      for (const [j, hit] of sample[key].entries()) {
        const ref = expected[key][j]
        for (const field of ['id','instance','face']) {
          assert.equal(hit[field], ref[field], label + ' ' + key + '[' + j + '].' + field)
        }
        for (const field of ['distance','position','normal','uv']) {
          const a = [hit[field]].flat(), b = [ref[field]].flat()
          assert.equal(a.length, b.length)
          const delta = Math.max(...a.map((v,k) => Math.abs(v - b[k])))
          assert(delta <= 1e-5, label + ' ' + key + '[' + j + '].' + field + ' ' + a + ' vs ' + b)
          maxError = Math.max(maxError, delta)
        }
        total++
      }
    }
  }
  console.log('Raycasting matched Three.js r188 for ' + total + ' hits and WebGL for 8 visible IDs. Max error ' + maxError.toExponential(2))
} finally {
  await browser?.close()
  server.close()
}
