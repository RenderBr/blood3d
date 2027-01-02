import { loadWorld, drawsFor, makeRenderer, readPixels, countIDs, poses, backend, hex } from './world.js'
import { compileDraws } from './batches.js'
import { bindEngines } from './engines.js'

const el = id => document.getElementById(id)
const canvas = document.querySelector('canvas')
const headless = new URLSearchParams(location.search).has('capture')

function fail(error) {
  document.body.dataset.frame = 'error'
  el('status').textContent = error.message
  el('status').style.color = '#ff8276'
}

async function start() {
  const picker = el('example')
  const query = new URLSearchParams(location.search)
  const browsing = location.pathname.replace(/\/$/,'').endsWith('/viewer')
  const scene = browsing && [...picker.options].some(o=>o.value===query.get('scene')) ? query.get('scene') : ''
  picker.hidden = !browsing
  picker.value = scene
  picker.onchange = () => {
    const dest = new URL(location.href)
    if (picker.value) dest.searchParams.set('scene',picker.value)
    else dest.searchParams.delete('scene')
    location.assign(dest)
  }
  const world = await loadWorld(scene ? './showcase/'+scene+'.wasm' : './world.wasm')
  const draws = drawsFor(world.scene)
  const plan = compileDraws(world, draws)
  let renderer = makeRenderer(canvas, plan, draws)
  const { gl } = renderer
  // Orbiting may take the fast path. Settled frames and captures are exact.
  const draw = (camera, ids, moving = false) => renderer.draw(camera, ids, !moving)
  const camera = world.scene.camera
  let pose = [...poses.home], ids = false, pending = 0, settle = 0
  const rows = draws.map(d => {
    const row = document.createElement('div')
    row.className = 'row'
    const swatch = document.createElement('i')
    const name = document.createElement('span')
    name.textContent = d.id
    const pixels = document.createElement('code')
    row.append(swatch, name, pixels)
    el('objects').append(row)
    return { swatch, pixels, color: hex(world.scene.objects.find(o => o.id === d.id).color) }
  })
  el('count').textContent = draws.length
  el('mesh').textContent = renderer.meshCount + ' meshes'
  const format = new Intl.NumberFormat('en-US')
  function resize(w, h) {
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) throw new Error('Viewport is too large')
    el('size').textContent = w + ' × ' + h
  }
  function render(measure = true) {
    if (renderer.state === 'lost') return
    const frame = world.camera(canvas.width / canvas.height, pose)
    if (measure) {
      draw(frame, true)
      const map = countIDs(readPixels(gl), draws)
      map.forEach((entry, i) => {
        rows[i].swatch.style.background = ids ? entry.color : rows[i].color
        rows[i].pixels.textContent = format.format(entry.pixels)
      })
    }
    if (!measure || !ids) draw(frame, ids, !measure)
    el('status').textContent = measure ? 'Ready' : 'Orbiting'
    document.body.dataset.frame = measure ? 'ready' : 'moving'
    return frame
  }
  let scratch
  async function capture(options) {
    const { width, height, pose: name, passes, time = 0, id } = options
    const debug = id !== undefined || options.targets !== undefined || passes.some(p => p !== 'id' && p !== 'color')
    const diagnostics = debug ? await import('./diagnostics.js') : null
    resize(width, height)
    const active = world.sample?.(time) ?? world
    let current
    try {
      const list = active === world ? draws : drawsFor(active.scene)
      const frame = active.camera(width / height, poses[name])
      const plan=options.optimization
      current = plan ? (await import('./optimizer.js')).checkedRenderer(canvas,active,frame,plan.path,plan.max_error)
        : active === world ? renderer : makeRenderer(canvas, compileDraws(active,list), list)
      const images = {}
      // Read pixels and encode PNGs before the browser composites this frame.
      current.draw(frame, true, true)
      const pixels = readPixels(gl)
      const map = countIDs(pixels, list)
      if (passes.includes('id')) images.id = canvas.toDataURL()
      if (passes.includes('color')) {
        current.draw(frame, false, plan?.path!=='adaptive')
        images.color = canvas.toDataURL()
      }
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('Capture failed')
      const metadata = {
        ...(plan && {optimization:plan}),
        viewport: { width, height }, pose: name, passes, time_s: time, seed: 0,
        timeline: world.sample ? 'scene_at' : 'static',
        camera: { ...active.scene.camera, aspect: width / height, eye: [...frame.eye],
          projection: [...frame.projection], view: [...frame.view] },
        lighting: active.scene.lighting, renderer: backend(gl), webgl: gl.getParameter(gl.VERSION),
        depthBits: gl.getParameter(gl.DEPTH_BITS), meshes: current.meshCount,
        diagnostics: [...active.scene.diagnostics]
      }
      if (debug) {
        scratch ??= document.createElement('canvas')
        const start = metadata.diagnostics.length
        diagnostics.examine(scratch, active, list, frame, pixels, options, images, metadata)
        if (metadata.diagnostics.length > start) metadata.capture_errors = metadata.diagnostics.slice(start)
      }
      return { images, map, metadata }
    } finally {
      if (current && current !== renderer) current.dispose()
      if (active !== world) active.dispose()
    }
  }
  function orbit() {
    if (!pending) pending = requestAnimationFrame(() => { pending = 0; render(false) })
    clearTimeout(settle)
    settle = setTimeout(() => {
      cancelAnimationFrame(pending)
      pending = 0
      render()
    }, 120)
  }
  const observer = new ResizeObserver(() => {
    const dpr = Math.min(devicePixelRatio, 2)
    resize(Math.max(1, Math.round(canvas.clientWidth*dpr)), Math.max(1, Math.round(canvas.clientHeight*dpr)))
    render()
  })
  function dispose() {
    observer.disconnect()
    clearTimeout(settle)
    cancelAnimationFrame(pending)
    renderer.dispose()
    world.dispose()
  }
  window.addEventListener('pagehide', event => { if (!event.persisted) dispose() }, { once: true })
  canvas.addEventListener('webglcontextlost', () => {
    document.body.dataset.frame = 'lost'
    el('status').textContent = 'WebGL context lost. Waiting for restoration.'
  })
  canvas.addEventListener('webglcontextrestored', () => {
    // Renderer selection can change the order of context listeners.
    requestAnimationFrame(() => {
      try { render() } catch (error) { fail(error) }
    })
  })
  if (headless) {
    window.captureFrame = capture
    window.optimizeScene = async ({budget,views}) =>
      (await import('./optimizer.js')).optimizeViews(canvas,world,budget,views)
    // The profiler times the same exact color path as capture, excluding PNG
    // encoding and page transport. A single pixel forces completion each frame.
    window.profileFrame = ({width,height,pose,time,samples}) => {
      resize(width,height)
      const active = world.sample?.(time) ?? world
      let current
      try {
        const list = active === world ? draws : drawsFor(active.scene)
        current = active === world ? renderer : makeRenderer(canvas,compileDraws(active,list),list)
        const frame = active.camera(width / height,poses[pose])
        const pixel = new Uint8Array(4), submit = [], sync = []
        for (let i=-3;i<samples;i++) {
          const start = performance.now()
          current.draw(frame,false,true)
          const drawn = performance.now()
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
          const end = performance.now()
          if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('Profile failed')
          if (i>=0) { submit.push(drawn-start); sync.push(end-start) }
        }
        function summary(values) {
          values.sort((a,b)=>a-b)
          return {median:values[Math.ceil(samples*.5)-1],p95:values[Math.ceil(samples*.95)-1]}
        }
        return {samples,warmup:3,viewport:{width,height},pose,time,objects:list.length,
          meshes:current.meshCount,renderer:backend(gl),cpu_submit_ms:summary(submit),
          synchronized_ms:summary(sync),gpu_ms:null}
      } finally {
        if (current && current !== renderer) current.dispose()
        if (active !== world) active.dispose()
      }
    }
    if (query.has('defer')) {
      document.body.dataset.frame = 'ready'
      return
    }
    resize(320, 240)
    render()
    return
  }
  bindEngines(three => {
    renderer.dispose()
    renderer = three ? three.reference(canvas, plan, draws) : makeRenderer(canvas, plan, draws)
    render()
  }, fail)
  observer.observe(canvas)
  for (const key of ['color', 'id']) el(key).onclick = () => {
    ids = key === 'id'
    el('id').setAttribute('aria-pressed', String(ids))
    el('color').setAttribute('aria-pressed', String(!ids))
    render()
  }
  el('home').onclick = () => { pose = [...poses.home]; render() }
  el('save').onclick = () => {
    render()
    const a = document.createElement('a')
    a.download = ids ? 'id.png' : 'color.png'
    a.href = canvas.toDataURL()
    a.click()
  }
  let prev
  canvas.onpointerdown = event => {
    canvas.setPointerCapture(event.pointerId)
    prev = [event.clientX, event.clientY]
  }
  canvas.onpointermove = event => {
    if (!canvas.hasPointerCapture(event.pointerId)) return
    pose[0] -= (event.clientX - prev[0]) * .009
    pose[1] = Math.max(-3, Math.min(3, pose[1] + (event.clientY - prev[1]) * .009))
    prev = [event.clientX, event.clientY]
    orbit()
  }
  canvas.onwheel = event => {
    event.preventDefault()
    pose[2] = Math.max(.2, Math.min(5, pose[2] * Math.exp(event.deltaY * .001)))
    orbit()
  }
  canvas.onkeydown = event => {
    if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return
    event.preventDefault()
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') pose[0] += event.key === 'ArrowLeft' ? -.1 : .1
    else pose[1] += event.key === 'ArrowUp' ? .1 : -.1
    orbit()
  }
}
start().catch(fail)
