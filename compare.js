import { compileDraws } from './batches.js'
import { REVISION } from './three.module.js'
import { loadWorld, drawsFor, rgb, makeRenderer, backend, readPixels } from './world.js'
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
    draws.push({ ...(ball ? sphere : box), matrix, idColor:rgb(Math.imul(draws.length+1,0x9e3779)&0xffffff), color: palette[(x + z) % palette.length].color })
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

// LOD changes the image by design. Report the error separately from the
// strict renderer-to-renderer parity gate at each quality level.
export function imageError(a,b) {
  let sum=0, squared=0, over10=0
  for(let i=0; i<a.length; i+=4) {
    let worst=0
    for(let j=i;j<i+3;j++) {
      const delta=Math.abs(a[j]-b[j])
      sum+=delta
      squared+=delta*delta
      worst=Math.max(worst,delta)
    }
    if(worst>10) over10++
  }
  const pixels=a.length/4, mse=squared/(3*pixels)
  return {mae:sum/(3*pixels),psnr:mse ? 10*Math.log10(255*255/mse) : null,over10:over10/pixels}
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

export const pathNames = ['blood', 'three', 'bloodUnbatched', 'threeUnbatched']
// Primitive scenes add blood-web3d without its fast path, and Three.js with the
// draw list sorted by shape and single-sided solids. The second is the strongest
// equivalent an application could write by hand.
const extraPaths = ['bloodExact', 'threeTuned']

// Both renderers consume the same compiled data. CLI benchmarks also keep the
// original one-draw-per-object paths alive to measure all four on the same frames.
export function renderPaths(world, draws, width, height, baselines = true, wrap = x => x, optimize) {
  const start = performance.now()
  const plan = compileDraws(world, draws)
  const optimized = optimize ? optimize(plan,world,draws) : plan
  const compileMs = performance.now() - start
  const triangles = draws.reduce((n,d) => n + world.geometry.get(d.shape).indices.length / 3, 0)
  if (plan.batch.triangles !== triangles) throw Error('Compilation changed the triangle count')
  const canvases = [], engines = []
  const primitives = baselines && !optimize && !world.surface
  const info = { ...plan.batch, compileMs, paths:[...pathNames.slice(0,baselines ? 4 : 2), ...(primitives ? extraPaths : [])] }
  const inputs = { bloodUnbatched:world, threeUnbatched:world }
  if (primitives) {
    const sorted = draws.toSorted((a,b) => a.shape < b.shape ? -1 : a.shape > b.shape ? 1 : 0)
    inputs.bloodUnbatched = { ...world, fast:false }
    inputs.bloodExact = { ...plan, fast:false }
    inputs.threeTuned = { ...compileDraws(world, sorted), singleSided:true }
    info.tunedDraws = inputs.threeTuned.batch.draws
  }
  if (optimize) {
    info.strategy = 'adaptive'
    info.paths = ['blood','three','bloodFull','threeFull'].slice(0, baselines ? 4 : 2)
    info.extraIndexBytes = optimized.extraIndexBytes
  }
  for (const [i,name] of info.paths.entries()) {
    const canvas = Object.assign(document.createElement('canvas'), {width,height})
    const create = i % 2 ? reference : makeRenderer
    const engine = wrap(create(canvas, i < 2 ? optimized : optimize ? plan : inputs[name], draws))
    if (i === 0) info.backend = backend(engine.gl)
    if (backend(engine.gl) !== info.backend) throw Error('Backend mismatch for ' + name)
    canvases.push(canvas)
    engines.push(engine)
  }
  // The fast path draws less geometry, so compare its image with the batched
  // reference instead of its triangle count. IDs always use exact geometry.
  const expected = name => name.endsWith('Unbatched') ? info.sourceDraws :
    inputs[name]?.batch?.draws ?? plan.batch.draws
  function check(frame, ids = false) {
    let pixels, original, quality
    const checks = {}
    for (const [i,engine] of engines.entries()) {
      // Only the tuned scene changes draw order, which can decide depth ties.
      if (ids && info.paths[i] === 'threeTuned') continue
      engine.draw(frame, ids)
      const selection = engine.fullVisibility || (optimize && i < 2) ? engine.stats.selection : null
      if (engine.fullVisibility) {
        // A renderer may skip offscreen geometry at full detail. Verify the
        // index spans independently, then compare against the uncropped image.
        let end = 0, submitted = 0
        for (const {first,count} of selection.ranges) {
          if (first < end || first%3 || count%3 || count<=0 || first+count>triangles*3)
            throw Error('Invalid full-detail index range')
          end = first+count
          submitted += count
        }
        if (submitted !== 3*selection.triangles) throw Error('Full-detail triangle count mismatch')
      }
      const calls = selection ? selection.ranges.length : optimize ? plan.batch.draws : expected(info.paths[i])
      if (engine.stats.path === 'fast') {
        info.fast = { draws:engine.stats.calls, triangles:engine.stats.triangles }
        if (!(engine.stats.triangles > 0 && engine.stats.triangles <= triangles)) throw Error('Unexpected fast workload')
      } else if (engine.stats.calls !== calls || engine.stats.triangles !== (selection?.triangles ?? triangles) ||
          (selection && (selection.triangles <= 0 || selection.triangles > triangles ||
            (i === 1 && selection.triangles !== engines[0].stats.triangles))))
        throw Error('Workload mismatch on ' + info.paths[i] + ': ' + JSON.stringify(engine.stats))
      const image = readPixels(engine.gl)
      if (!i) {
        pixels = image
        continue
      }
      if (optimize && i === 2) {
        original = image
        quality = imageError(pixels,original)
        continue
      }
      const diff = compare(original ?? pixels, image, world.scene.lighting.background)
      if (ids && diff.max !== 0) throw Error('Batching changed an object ID')
      checks[info.paths[i]] = diff
    }
    return {pixels, checks, quality}
  }
  return {engines, canvases, info, check}
}

// Rotate the first path at each sample, including warmups. Time rendering only.
export async function measure(engines, frames, warmups, round, progress = () => {}) {
  const timers = engines.map(timer)
  for (let i = -warmups; i < frames.length; i++) {
    const frame = frames[(i + frames.length) % frames.length]
    for (let j = 0; j < timers.length; j++) {
      timers[(i + warmups + round + j) % timers.length].sample(frame, i >= 0)
    }
    if (i % 4 === 0) {
      progress((i + warmups + 1) / (frames.length + warmups))
      await sleep(0)
    }
  }
  return Promise.all(timers.map(t => t.finish()))
}

export async function benchmark(round = 0, {quick=false,progress=()=>{}}={}) {
  const world = await loadWorld('/blood3d/world.wasm')
  try {
    return await benchmarkWorld(world,round,quick,progress)
  } finally { world.dispose() }
}

async function benchmarkWorld(world,round,quick,progress) {
  const width = 640, height = 480, samples = quick?12:120, warmups = quick?4:40
  const report = { threeRevision: REVISION, width, height, samples, warmups,
    isolated: crossOriginIsolated, results: [] }
  const frames = Array.from({ length: samples }, (_, i) => world.camera(width/height, [0.5 * Math.sin(i*.13), 0, 1]))
  for (const n of [0, 8, 16, 64]) {
    const draws = n ? grid(world, n) : drawsFor(world.scene)
    const {engines, info, check} = renderPaths(world, draws, width, height)
    try {
      report.backend = info.backend
      const comparisons = []
      for (const i of (quick?[0,4,8]:[0,12,36])) {
        const {checks} = check(frames[i])
        const ids = check(frames[i], true).checks
        comparisons.push({ ...checks.three, checks, ids })
      }
      if (!info.fast) throw Error('The benchmark never used the fast path')
      const results = await measure(engines, frames, warmups, round, fraction=>progress((report.results.length+fraction)/4))
      report.results.push({ name: n ? n + 'x' + n + ' grid' : 'still-life', ...info, comparisons,
        ...Object.fromEntries(info.paths.map((key,i) => [key,results[i]])) })
    } finally {
      for (const engine of engines) {
        engine.dispose()
        if(quick) engine.gl.getExtension('WEBGL_lose_context')?.loseContext()
      }
    }
  }
  return report
}
