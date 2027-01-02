// Input and fitting run through the same Blood Wasm exports as standalone
// controls and framed scenes. The browser owns the ID readback and toolbar.
export function makeProductViewer(canvas,instance,{scene,payload,fail,pickIndex,draw,replace}) {
  const {parts,finishes,title,selected,sensitivity,margin} = payload.product
  const nav = document.querySelector('nav')
  document.title = title
  canvas.setAttribute('aria-label',title+'. Tap a part to select. Drag to orbit, scroll or pinch to zoom.')
  const header = document.createElement('header')
  header.style.cssText='position:fixed;left:5%;top:5%;pointer-events:none;text-shadow:0 1px 4px #0007'
  const heading = document.createElement('strong')
  heading.style.cssText='display:block;font-size:clamp(20px,3vw,32px);letter-spacing:-.035em;margin-bottom:4px'
  heading.textContent = title
  header.append(heading,'Tap a part · Drag to orbit · Pinch or scroll to zoom')
  document.body.append(header)
  const part = document.createElement('select'), finish = document.createElement('select')
  part.id='part'
  finish.id='finish'
  part.setAttribute('aria-label','Selected part')
  finish.setAttribute('aria-label','Material finish')
  const focus = document.createElement('button')
  focus.id='focus'
  focus.textContent='Focus'
  focus.title='Frame the selected part'
  nav.prepend(part,finish,focus)
  part.add(new Option('Select part',''))
  for (const p of parts) part.add(new Option(p.name||p.id,p.id))
  finish.add(new Option('Original',''))
  for (const f of finishes) finish.add(new Option(f.name,f.name))
  finish.hidden = !finishes.length

  const changes = new Map()
  let current, controls, tap
  function select(id) {
    current = parts.find(p=>p.id===id)
    part.value = current?.id ?? ''
    finish.disabled = focus.disabled = !current
    finish.value = changes.get(current?.code)?.name ?? ''
  }
  function apply() {
    const next = new Map(changes)
    const choice = finishes.find(item=>item.name===finish.value)
    if (choice) next.set(current.code,choice)
    else next.delete(current.code)
    // Always start with the imported draws. Shared geometry and the original
    // maps survive switching either of two instances back to Original.
    const pass = payload.passes[0]
    const draws = pass.draws.map(d=>{
      const f = next.get(d.code)
      if (!f) return d
      return {...d,unlit:false,material:f.material,maps:undefined,
        state:{...d.state,base_color:f.color,opacity:1,ignore_alpha:true,alpha_test:0,blend:'none',depth_write:true}}
    })
    try {
      replace({...payload,passes:[{...pass,draws}]})
      changes.clear()
      for (const [code,f] of next) changes.set(code,f)
    } catch (error) {
      select(current.id)
      fail(error)
    }
  }
  function onInput(e) {
    if (e.kind===2 || e.kind===6) {
      tap = !tap && !e.code ? e : undefined
    } else if (tap) {
      if (e.pointerId!==tap.pointerId || Math.hypot((e.x-tap.x)*canvas.clientWidth,(e.y-tap.y)*canvas.clientHeight)>5) {
        tap = undefined
      } else if (e.kind===4 || e.kind===8) {
        select(parts[tap.picked]?.id)
        tap = undefined
      } else if (e.kind!==3 && e.kind!==7) tap = undefined
    }
  }
  function start(camera) {
    tap = undefined
    controls?.dispose()
    controls = createControls(canvas,instance,{
      camera,sensitivity,fail,draw,onInput,
      pick(u,v,frame) { return {index:pickIndex(u,v,frame)} }
    })
  }
  function framePart() {
    const {min,max} = current
    const target = min.map((x,i)=>(x+max[i])/2)
    const frame = controls.frame
    const eye = target.map((x,i)=>x+frame.eye[i]-frame.target[i])
    const camera = {...scene.camera,eye,target,up:frame.up,fit:{min,max,margin}}
    const world = worldFromInstance(instance,{...scene,camera})
    try {
      const fitted = world.camera(canvas.width/canvas.height)
      start({...camera,eye:fitted.eye})
    } catch (error) { fail(error) }
    finally { world.dispose() }
  }
  function reset() {
    start(scene.camera)
    // Preserve horizontal framing in narrow portrait viewports.
    const aspect = canvas.width/canvas.height
    if (aspect<scene.camera.aspect) controls.dolly(scene.camera.aspect/aspect)
    select(selected)
  }
  part.onchange = () => select(part.value)
  finish.onchange = apply
  focus.onclick = framePart
  reset()
  return {
    reset,dispose:()=>controls.dispose(),dolly:factor=>controls.dolly(factor),
    input:event=>controls.input(event),
    get frame() { return controls.frame },
    get selected() { return part.value },
    get finish() { return finish.value }
  }
}
