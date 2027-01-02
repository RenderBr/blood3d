// The host only collects input and manages browser resources. Camera,
// projection, touch gestures and model edits are computed in Blood.
export const controlModes = ['orbit','pan','dolly','map','drag','transform','first-person','fly','trackball','arcball','pointer-lock']
const controlTransforms = ['rotate','translate','scale']
const controlKeys = {forward:87,back:83,left:65,right:68,rise:32,fall:16,roll_left:81,roll_right:69}
const controlIdentity = [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]

export function createControls(canvas,instance,options={}) {
  const {camera,bindings={},pick,change,draw,fail,onInput} = options
  const e = instance.exports, doc = canvas.ownerDocument, win = doc.defaultView
  if (!e?.control_step) throw Error('Use a blood3d Wasm module with control_step')
  function choice(name,values) {
    const i = values.indexOf(name)
    if (i<0) throw Error('Unknown control binding: '+name)
    return i
  }
  const keys = Object.keys(controlKeys).map(key=>bindings[key]??controlKeys[key])
  if (new Set(keys).size!==keys.length || keys.some(k=>!Number.isInteger(k)||k<1||k>65535)) {
    throw Error('Use distinct keyboard codes from 1 to 65535')
  }
  const settings = [
    choice(options.mode??'orbit',controlModes),choice(options.middle??'dolly',controlModes),
    choice(options.secondary??'pan',controlModes),choice(options.transform??'rotate',controlTransforms),
    options.speed??3,options.sensitivity??Math.PI,...keys
  ]
  const height = options.orthoHeight ?? options.ortho_height ?? 0
  const initial = [...camera.eye,...camera.target,...camera.up,camera.fov_y,camera.near,camera.far,1,height,1,-1,...controlIdentity]
  if (initial.length!==32 || height<0 || settings[4]<=0 || settings[5]<=0 ||
      ![...initial,...settings].every(x=>Number.isFinite(x)&&Number.isFinite(Math.fround(x)))) {
    throw Error('Invalid control camera or settings')
  }

  const bytes = 107*4
  const ptr = e.blood_alloc(bytes,16)>>>0
  if (!ptr) throw Error('Unable to allocate controls')
  const memory = () => new Float32Array(e.memory.buffer,ptr,107)
  const events = new AbortController(), captured = new Set()
  const oldTouch = canvas.style.touchAction, oldTabIndex = canvas.getAttribute('tabindex')
  if (canvas.tabIndex<0) canvas.tabIndex=0
  canvas.style.touchAction = 'none'
  let frame, selected = -1, disposed = false, observer, pending, last
  let width=0,heightPx=0

  function live() {
    if (disposed) throw Error('Controls have been disposed')
  }
  function dimensions() {
    return {width:Math.max(1,canvas.clientWidth),height:Math.max(1,canvas.clientHeight)}
  }
  // Event records match the player's Input ABI. The extra host commands
  // represent wheel, raw relative motion and cancellation, respectively.
  function input(event) {
    live()
    const {kind,x=0,y=0,pointerId=0,code=0,buttons=0,picked=-1,dt=0,time=0} = event
    if (kind===13) { dispose(); return false }
    const w=event.width??width, h=event.height??heightPx
    const args=[kind,time,dt,x,y,w,h,picked,pointerId,code,buttons]
    if (!Number.isInteger(kind)||kind<0||kind>16||!args.every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v)))||
        w<=0||h<=0||dt<0||!Number.isInteger(picked)||picked< -1||picked>0xffffff) throw Error('Invalid control event')
    if (kind===2||kind===6) {
      const model=event.matrix??controlIdentity
      if (model.length!==16||!Array.from(model).every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v)))) {
        throw Error('Pick must supply a finite model matrix')
      }
      if (memory()[32]<0) memory().set(model,16)
    }
    if (kind===1) { width=w; heightPx=h }
    memory().set(args,96)
    const flags=e.control_step(ptr,107)
    if (flags&4) throw Error('Invalid camera, gesture or model in control_step')
    const s=memory()
    if (flags&1) {
      selected=s[15]
      frame={view:s.slice(64,80),projection:s.slice(80,96),eye:s.slice(0,3),
        target:s.slice(3,6),up:s.slice(6,9),zoom:s[14]}
      if (flags&2) change?.(selected,s.slice(16,32))
      draw?.(frame,selected)
    }
    onInput?.(event)
    return !!(flags&1)
  }
  function stop() {
    if (pending!==undefined) win.cancelAnimationFrame(pending)
    pending=last=undefined
    for (const id of captured) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    captured.clear()
  }
  function cancel() { stop(); input({kind:16}) }
  function unlock() {
    if (doc.pointerLockElement===canvas) doc.exitPointerLock()
  }
  function dispose() {
    if (disposed) return
    disposed=true
    events.abort()
    observer?.disconnect()
    stop()
    unlock()
    canvas.style.touchAction=oldTouch
    if (oldTabIndex===null) canvas.removeAttribute('tabindex')
    else canvas.setAttribute('tabindex',oldTabIndex)
    e.blood_free(ptr,bytes)
  }
  function reset() {
    live()
    stop()
    unlock()
    const s=memory()
    s.fill(0)
    s.set(initial)
    s.set(settings,40)
    s[32]=s[35]=-1
    input({kind:1,...dimensions()})
  }
  function setMode(mode) {
    live()
    const value=choice(mode,controlModes)
    cancel()
    unlock()
    settings[0]=value
    memory()[40]=value
  }
  function setTransform(transform) {
    live()
    settings[3]=choice(transform,controlTransforms)
    memory()[43]=settings[3]
  }
  function dolly(factor) {
    if (!(factor>0)) throw Error('Expected a positive dolly factor')
    input({kind:14,x:factor})
  }
  function resize() {
    const size=dimensions()
    if (size.width!==width||size.height!==heightPx) input({kind:1,...size})
  }
  function error(err) {
    dispose()
    if (fail) fail(err)
    else throw err
  }
  function guarded(fn) {
    return event=>{
      if (disposed) return
      try { fn(event) } catch (err) { error(err) }
    }
  }
  function listen(target,name,fn,options={}) {
    target.addEventListener(name,guarded(fn),{...options,signal:events.signal})
  }
  function lockFailure(err) {
    if (!disposed) options.lockError?.(err)
  }
  function pointer(event,k) {
    const touch=event.pointerType==='touch', kind=k+(touch?4:0)
    if (doc.pointerLockElement===canvas && !touch) return
    const rect=canvas.getBoundingClientRect()
    if (!rect.width||!rect.height) return
    const x=(event.clientX-rect.left)/rect.width, y=(event.clientY-rect.top)/rect.height
    const pointerId=event.pointerId
    const record={kind,x,y,pointerId,code:event.button,buttons:event.buttons}
    if (k===2) {
      canvas.focus({preventScroll:true})
      if (!touch&&controlModes[settings[0]]==='pointer-lock'&&event.button===0) {
        if (!canvas.requestPointerLock) lockFailure(Error('Pointer lock unavailable'))
        else {
          try {
            canvas.requestPointerLock()?.then(()=>{
              if (disposed || controlModes[settings[0]]!=='pointer-lock') unlock()
            },lockFailure)
          } catch (err) { lockFailure(err) }
        }
      } else if (event.isTrusted&&canvas.setPointerCapture) {
        canvas.setPointerCapture(pointerId)
        captured.add(pointerId)
      }
      if (memory()[32]<0) {
        const hit=pick?.(x,y,frame)
        if (hit) {
          record.picked=hit.index
          if (hit.matrix) record.matrix=Array.from(hit.matrix)
        }
      }
    } else if (k>=4) captured.delete(pointerId)
    input(record)
  }
  const animate=guarded(now=>{
    pending=undefined
    if (last!==undefined) input({kind:0,dt:Math.min(.1,(now-last)*.001)})
    last=now
    if (!disposed && memory()[39]) pending=win.requestAnimationFrame(animate)
    else last=undefined
  })
  function keyboard(event,kind) {
    const code=event.keyCode
    if (!keys.includes(code) && !(code>=37&&code<=40)) return
    if (keys.includes(code)&&![6,7,10].includes(settings[0])) return
    event.preventDefault()
    input({kind,code})
    if (memory()[39]&&pending===undefined) pending=win.requestAnimationFrame(animate)
  }
  try {
    reset()
    for (const [i,name] of ['pointerdown','pointermove','pointerup','pointercancel'].entries()) {
      listen(canvas,name,event=>pointer(event,i+2))
    }
    listen(canvas,'lostpointercapture',e=>{if (captured.delete(e.pointerId)) input({kind:5,pointerId:e.pointerId})})
    listen(canvas,'contextmenu',e=>e.preventDefault())
    listen(canvas,'wheel',e=>{
      e.preventDefault()
      const unit=e.deltaMode===1?16:e.deltaMode===2?heightPx:1
      dolly(Math.exp(Math.max(-4,Math.min(4,e.deltaY*unit*.001))))
    },{passive:false})
    listen(canvas,'keydown',e=>keyboard(e,10))
    listen(canvas,'keyup',e=>keyboard(e,11))
    listen(canvas,'blur',cancel)
    listen(win,'blur',cancel)
    listen(doc,'mousemove',event=>{
      if (doc.pointerLockElement===canvas) input({kind:15,x:event.movementX/width,y:event.movementY/heightPx})
    })
    listen(doc,'pointerlockchange',cancel)
    listen(doc,'pointerlockerror',()=>lockFailure(Error('Pointer lock denied')))
    listen(win,'resize',resize)
    if (win.ResizeObserver) {
      observer=new win.ResizeObserver(guarded(resize))
      observer.observe(canvas)
    }
  } catch (err) { dispose(); throw err }
  return {input,setMode,setTransform,dolly,reset,dispose,
    get selected() { return selected },
    get frame() { return frame },
    get disposed() { return disposed },
    get mode() { return controlModes[settings[0]] }}
}
