import { REVISION } from './three.module.js'
import { loadWorld, drawsFor, makeRenderer, backend, readPixels } from './world.js'
import { reference } from './three-view.js'

// Reuse the example's three primitive buffers for deterministic larger scenes.
function grid(world, n) {
  const palette = drawsFor(world.scene)
  const box = palette.find(m => m.shape === 'box')
  const sphere = palette.find(m => m.shape === 'sphere')
  const draws = []
  const spacing = 7 / n
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const ball = (x + 3 * z) % 8 === 0
    const w = spacing * (ball ? .42 : .82)
    const h = ball ? w : .35 + ((x * 11 + z * 7) % 13) * .16
    const matrix = new Float32Array([
      w,0,0,0, 0,h,0,0, 0,0,w,0,
      (x + .5 - n/2) * spacing, ball ? h : h/2, (z + .5 - n/2) * spacing, 1
    ])
    draws.push({ ...(ball ? sphere : box), matrix, color: palette[(x + z) % palette.length].color })
  }
  return draws
}

export function compare(a, b, background) {
  let max = 0, aboveTolerance = 0, total = 0, foreground = 0
  for (let i = 0; i < a.length; i += 4) {
    const delta = Math.max(Math.abs(a[i]-b[i]), Math.abs(a[i+1]-b[i+1]), Math.abs(a[i+2]-b[i+2]))
    if (delta > 2) aboveTolerance++
    if (((a[i]<<16) | (a[i+1]<<8) | a[i+2]) !== background) foreground++
    max = Math.max(max, delta)
    total += delta
  }
  const diff = { max, mean: total / (a.length/4), aboveTolerance, foreground }
  if (foreground < 100 || aboveTolerance > a.length/4 * .001 || diff.mean > .1) {
    throw new Error('Image comparison failed ' + JSON.stringify(diff))
  }
  return diff
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function stats(data) {
  const sorted = data.toSorted((a,b) => a-b)
  return { median: sorted[Math.floor(data.length/2)], p95: sorted[Math.ceil(.95 * data.length)-1], samples: data }
}

export function timer(engine) {
  const gl = engine.gl
  const pixel = new Uint8Array(4)
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  const pending = [], submitted = [], completed = [], gpu = []
  const sync = () => gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  function sample(c, record) {
    const q = record && ext ? gl.createQuery() : null
    if (q) gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
    const start = performance.now()
    engine.draw(c)
    const sent = performance.now()
    if (q) gl.endQuery(ext.TIME_ELAPSED_EXT)
    sync()
    const end = performance.now()
    if (record) {
      submitted.push(sent - start)
      completed.push(end - start)
      if (q) pending.push(q)
    }
  }
  async function finish() {
    const deadline = performance.now() + 3000
    while (pending.length && !gl.getQueryParameter(pending.at(-1), gl.QUERY_RESULT_AVAILABLE) &&
           performance.now() < deadline) await sleep(10)
    const disjoint = ext && gl.getParameter(ext.GPU_DISJOINT_EXT)
    for (const q of pending) {
      if (!disjoint && gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
        gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6)
      }
      gl.deleteQuery(q)
    }
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('Invalid benchmark frame')
    return { submission_ms: stats(submitted), synchronized_ms: stats(completed),
      gpu_ms: gpu.length === submitted.length && gpu.every(x => x > 0) ? stats(gpu) : null,
      timerExtension: !!ext, disjoint: !!disjoint }
  }
  return { sample, finish }
}

export async function benchmark() {
  const world = await loadWorld('/blood-web3d/world.wasm')
  const width = 640, height = 480, samples = 120, warmups = 40
  const report = { threeRevision: REVISION, width, height, samples, warmups,
    isolated: crossOriginIsolated, results: [] }
  const frames = Array.from({ length: samples }, (_, i) => world.camera(width/height, [0.5 * Math.sin(i*.13), 0, 1]))
  const canvas = () => Object.assign(document.createElement('canvas'), { width, height })
  for (const n of [0, 8, 16]) {
    const draws = n ? grid(world, n) : drawsFor(world.scene)
    const a = makeRenderer(canvas(), world, draws)
    const b = reference(canvas(), world, draws)
    try {
      report.backend = backend(a.gl)
      if (report.backend !== backend(b.gl)) throw new Error('Backend mismatch')
      const triangles = draws.reduce((t, d) => t + world.geometry.get(d.shape).indices.length / 3, 0)
      const comparisons = []
      for (const i of [0, 12, 36]) {
        a.draw(frames[i])
        b.draw(frames[i])
        if (b.stats.calls !== draws.length || b.stats.triangles !== triangles) throw new Error('Draw count mismatch')
        comparisons.push(compare(readPixels(a.gl), readPixels(b.gl), world.scene.lighting.background))
      }
      const left = timer(a), right = timer(b)
      for (let i = -warmups; i < samples; i++) {
        const c = frames[(i + samples) % samples]
        if (i % 2 === 0) left.sample(c, i >= 0)
        right.sample(c, i >= 0)
        if (i % 2 !== 0) left.sample(c, i >= 0)
        if (i % 10 === 9) await sleep(0)
      }
      report.results.push({ name: n ? n + 'x' + n + ' grid' : 'still-life', draws: draws.length,
        triangles, comparisons, blood: await left.finish(), three: await right.finish() })
    } finally {
      a.dispose()
      b.dispose()
    }
  }
  world.dispose()
  return report
}
