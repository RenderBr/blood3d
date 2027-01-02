// Fixed-step host for an optional, import-free Blood application. The renderer
// owns the canvas and GPU resources. An optional state window drives the camera.
export function createPlayer(canvas, instance, hooks) {
  const app = instance?.exports
  const view = canvas.ownerDocument.defaultView
  const count = hooks.count
  const rate = 60, stride = 17, inputLength = 11
  if (!(app?.memory instanceof WebAssembly.Memory)) throw Error('Expected Blood application memory')
  for (const name of ['blood_alloc','blood_free','app_state_size','app_step']) {
    if (typeof app[name] !== 'function') throw Error('Missing Blood application export '+name)
  }
  if (!Number.isSafeInteger(count) || count < 0 || count > 0xffffff) throw Error('Invalid draw count')
  app.__wasm_call_ctors?.()
  const stateLength = app.app_state_size() >>> 0
  const cameraOffset = app.app_camera_offset ? app.app_camera_offset() >>> 0 : null
  if (cameraOffset!==null && (cameraOffset+10>stateLength || typeof hooks.camera!=='function')) {
    throw Error('An animated camera requires ten state floats and a camera hook')
  }
  const outputLength = count * stride
  const bytes = (stateLength + inputLength + outputLength)*4
  if (bytes > 0xffffffff) throw Error('Application state exceeds the Wasm address space')
  const ptr = app.blood_alloc(bytes,16) >>> 0
  if (!ptr || ptr%4 || ptr + bytes > app.memory.buffer.byteLength) {
    throw Error('Unable to allocate Blood application buffers')
  }
  const input = ptr + stateLength*4, output = input + inputLength*4
  let tick = 0, width, height, fraction = 0, last, pending, recording
  let paused = true, disposed = false, dirty = false
  const listeners = new AbortController()
  const captured = new Set()
  let observer

  function live() {
    if (disposed) throw Error('Blood player has been disposed')
  }
  function state() {
    live()
    return Array.from(new Float32Array(app.memory.buffer,ptr,stateLength))
  }
  let fields, records, lens
  const empty = {}
  function send(kind, event = empty) {
    const {x=0,y=0,picked=-1,pointerId=0,code=0,buttons=0} = event
    if (fields?.buffer !== app.memory.buffer) fields = new Float32Array(app.memory.buffer,input,inputLength)
    fields[0]=kind; fields[1]=tick/rate; fields[2]=kind===0 ? 1/rate : 0
    fields[3]=x; fields[4]=y; fields[5]=width; fields[6]=height
    fields[7]=picked; fields[8]=pointerId; fields[9]=code; fields[10]=buttons
    const changed = app.app_step(ptr,stateLength,input,inputLength,output,outputLength) >>> 0
    if (changed > count) throw Error('Blood app_step returned too many changed matrices')
    if (kind === 13 || (!changed && cameraOffset===null)) return
    // Memory growth in app_step can invalidate every previous typed array.
    if (records?.buffer !== app.memory.buffer) records = new Float32Array(app.memory.buffer,output,outputLength)
    const data = records, end = changed*stride
    for (let i=0;i<end;i+=stride) {
      if (!Number.isInteger(data[i]) || data[i] < 0 || data[i] >= count) {
        throw Error('Blood app_step returned an invalid draw index')
      }
      // A sum of 16 finite float32 values cannot overflow a JS double.
      // Any infinity or NaN makes it non-finite. Validate the entire batch
      // before publishing any edits, with one check per matrix.
      const sum = (data[i+1] + data[i+2] + data[i+3] + data[i+4]) +
                  (data[i+5] + data[i+6] + data[i+7] + data[i+8]) +
                  (data[i+9] + data[i+10] + data[i+11] + data[i+12]) +
                  (data[i+13] + data[i+14] + data[i+15] + data[i+16])
      if (!Number.isFinite(sum)) throw Error('Blood app_step returned a non-finite matrix')
    }
    if (cameraOffset!==null) {
      if (lens?.buffer!==app.memory.buffer) lens = new Float32Array(app.memory.buffer,ptr+cameraOffset*4,10)
      if (!lens.every(Number.isFinite) || lens[9]<=0 || lens[9]>=Math.PI) {
        throw Error('Invalid animated camera state')
      }
      hooks.camera(lens)
    }
    if (hooks.updateFrom) {
      for (let i=0;i<end;i+=stride) hooks.updateFrom(data[i],data,i+1)
    } else {
      for (let i=0;i<end;i+=stride) hooks.update(data[i],data.subarray(i+1,i+stride))
    }
    dirty = true
  }
  function paint(now) {
    if (!dirty) return
    dirty = false
    if (now!==undefined && hooks.drawFrame) hooks.drawFrame(now)
    else hooks.draw()
  }
  function dispatch(event) {
    const {kind} = event
    if (kind === 1) {
      width = event.width
      height = event.height
      dirty = true
    }
    if (recording) recording.events.push({tick,...event})
    send(kind,event)
  }
  function reset(w,h) {
    last = undefined
    tick = fraction = 0
    width = w
    height = h
    hooks.reset?.()
    new Float32Array(app.memory.buffer,ptr,stateLength).fill(0)
    send(12)
    send(1)
    dirty = true
    paint()
  }

  // Accumulate fractional ticks between display frames. Playback and manual
  // stepping use the same clock as live animation, without its tab-stall cap.
  function advanceFrame(ms, target = Infinity, afterTick, now) {
    const total = fraction + ms*rate/1000
    const steps = Math.floor(total + 1e-9)
    if (!Number.isSafeInteger(tick + steps)) throw Error('Invalid simulation duration')
    fraction = total - steps
    for (let i=0;i<steps && tick<target;i++) {
      tick++
      send(0)
      afterTick?.()
    }
    paint(now)
  }
  function frame(now) {
    if (paused || disposed) return
    // Queue simulation before any orbit redraw requested while painting.
    // A live tick can then cancel that redundant redraw on the next frame.
    pending = view.requestAnimationFrame(onFrame)
    const previous = last
    last = now
    if (previous !== undefined) advanceFrame(Math.max(0,Math.min(now-previous,250)),Infinity,undefined,now)
  }
  function stopFrames() {
    paused = true
    if (pending !== undefined) view.cancelAnimationFrame(pending)
    pending = last = undefined
  }
  function pause() {
    if (paused) return
    stopFrames()
    hooks.status?.(true,false)
  }
  function resume() {
    live()
    if (!paused) return
    resize() // Playback may have ended at a different recorded viewport.
    paused = false
    pending = view.requestAnimationFrame(onFrame)
    hooks.status?.(false,false)
  }
  function dispose() {
    if (disposed) return
    stopFrames()
    disposed = true
    listeners.abort()
    observer?.disconnect()
    for (const id of captured) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    }
    captured.clear()
    recording = undefined
    try { send(13) }
    finally {
      app.blood_free(ptr,bytes)
      hooks.status?.(true,true)
    }
  }
  function guarded(fn) {
    return event => {
      if (disposed) return
      try { fn(event) }
      catch (error) {
        try { dispose() } catch { /* report the original failure */ }
        if (hooks.fail) hooks.fail(error)
        else throw error
      }
    }
  }
  const onFrame = guarded(frame)

  function size() {
    return [Math.max(1,canvas.clientWidth), Math.max(1,canvas.clientHeight)]
  }
  function resize() {
    const [w,h] = size()
    if (w !== width || h !== height) {
      dispatch({kind:1,width:w,height:h})
      paint()
    }
  }
  function pointer(e,kind) {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const x = (e.clientX-rect.left)/rect.width, y = (e.clientY-rect.top)/rect.height
    if (e.pointerType === 'touch') kind += 4
    let picked = -1
    if (kind === 2 || kind === 6) {
      canvas.focus({preventScroll:true})
      if (e.isTrusted && canvas.setPointerCapture) {
        canvas.setPointerCapture(e.pointerId)
        captured.add(e.pointerId)
      }
      picked = hooks.pick(x,y)
      dirty = true // Restore color after the renderer's ID pass.
    }
    if ([4,5,8,9].includes(kind)) captured.delete(e.pointerId)
    dispatch({kind,x,y,picked,pointerId:e.pointerId,code:e.button,buttons:e.buttons})
    paint()
  }
  function listen(target,name,handler) {
    target.addEventListener(name,guarded(handler),{signal:listeners.signal})
  }

  function record() {
    live()
    if (recording) throw Error('A recording is already in progress')
    const [width,height] = size()
    reset(width,height)
    recording = {width,height,events:[]}
  }
  function stopRecording() {
    live()
    if (!recording) throw Error('Start a recording first')
    const result = {...recording,ticks:tick}
    recording = undefined
    return result
  }
  function replay(log, frameDeltasMs = 1000/rate) {
    live()
    if (recording) throw Error('Stop recording before replay')
    const {events,ticks,width:w,height:h} = log
    const positive = n => Number.isFinite(n) && n > 0
    const interval = n => positive(n) && n*rate/1000 > Number.EPSILON
    if (!Array.isArray(events) || !Number.isSafeInteger(ticks) || ticks < 0 || !positive(w) || !positive(h)) {
      throw Error('Invalid recording')
    }
    let previous = 0
    for (const event of events) {
      if (!Number.isSafeInteger(event.tick) || event.tick < previous || event.tick > ticks ||
          !Number.isInteger(event.kind) || event.kind < 1 || event.kind > 11 ||
          (event.kind === 1 && (!positive(event.width) || !positive(event.height))) ||
          [event.x,event.y,event.code,event.buttons,event.pointerId,event.picked]
            .some(value => value !== undefined && !Number.isFinite(value)) ||
          (event.picked !== undefined && (!Number.isInteger(event.picked) || event.picked < -1 || event.picked >= count))) {
        throw Error('Invalid event in Blood recording')
      }
      previous = event.tick
    }
    const fixed = typeof frameDeltasMs === 'number'
    if (fixed && !interval(frameDeltasMs)) throw Error('Expected a positive frame interval in milliseconds')
    const frames = fixed ? null : frameDeltasMs[Symbol.iterator]()
    pause()
    reset(w,h)
    let index = 0
    function inputs() {
      while (index < events.length && events[index].tick === tick) dispatch(events[index++])
    }
    inputs()
    while (tick < ticks) {
      const ms = fixed ? frameDeltasMs : frames.next().value
      if (!interval(ms)) throw Error('Replay needs enough positive frame intervals to cover the recording')
      advanceFrame(ms,ticks,inputs)
    }
    fraction = 0
    paint()
    return state()
  }

  try {
    reset(...size())
    for (const [i,name] of ['pointerdown','pointermove','pointerup','pointercancel'].entries()) {
      listen(canvas,name,event => pointer(event,i+2))
    }
    for (const [i,name] of ['keydown','keyup'].entries()) {
      listen(canvas,name,e => { dispatch({kind:10+i,code:e.keyCode}); paint() })
    }
    listen(view,'resize',resize)
    if (view.ResizeObserver) {
      observer = new view.ResizeObserver(guarded(resize))
      observer.observe(canvas)
    }
    resume()
  } catch (error) {
    try { dispose() } catch { /* keep the initialization error */ }
    throw error
  }
  return {
    pause,resume,dispose,state,record,stopRecording,replay,
    get paused() { return paused },
    get disposed() { return disposed },
    get tick() { return tick },
    advance(ms) {
      live()
      if (!paused || !Number.isFinite(ms) || ms < 0) throw Error('Pause and supply nonnegative milliseconds to advance')
      advanceFrame(ms)
      return state()
    }
  }
}
