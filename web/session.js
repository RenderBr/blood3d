import { worldFromInstance, makeRenderer, readPixels, countIDs, backend } from './world.js'

// Each session has one import-free module. Reuse its memory across edits.
function sampler(e) {
  const encoder = new TextEncoder(), decoder = new TextDecoder()
  let ptr=0, capacity=0
  function reserve(n) {
    if(n<=capacity) return
    const next=e.blood_alloc(n,16)>>>0
    if(!next) throw Error('Cannot allocate edit report')
    if(ptr) e.blood_free(ptr,capacity)
    ptr=next
    capacity=n
  }
  return {
    resolve(edits,time) {
      const bytes=encoder.encode(JSON.stringify(edits))
      const input=e.blood_alloc(bytes.length,16)>>>0
      if(!input) throw Error('Cannot allocate edit input')
      try {
        new Uint8Array(e.memory.buffer,input,bytes.length).set(bytes)
        reserve(16384)
        let length=e.session_report(input,bytes.length,ptr,capacity,time)>>>0
        if(length>capacity) {
          reserve(length)
          length=e.session_report(input,bytes.length,ptr,capacity,time)>>>0
          if(length>capacity) throw Error('Non-deterministic scene sample')
        }
        return JSON.parse(decoder.decode(new Uint8Array(e.memory.buffer,ptr,length)))
      } finally { e.blood_free(input,bytes.length) }
    },
    dispose(){ if(ptr) e.blood_free(ptr,capacity); ptr=capacity=0 }
  }
}

async function open() {
  const canvas=document.querySelector('canvas')
  const el=id=>document.getElementById(id)
  const {instance}=await WebAssembly.instantiateStreaming(fetch('./world.wasm'))
  const {__wasm_call_ctors,...exports}=instance.exports
  __wasm_call_ctors?.()
  const sample=sampler(exports)
  let active, ids=false, disposed=false
  const view={time:0,pose:[0,0,1],selected:null}
  function label() {
    el('selected').textContent=view.selected??'No selection'
    el('time').textContent=view.time.toFixed(3)+' s'
    el('status').textContent='Blood3D  /  '+(active?.renderer.state==='lost'?'Context lost':'Revision '+active?.revision)
  }
  const draw=(item,pose,id)=>{
    const frame=item.world.camera(canvas.width/canvas.height,pose)
    if(!item.renderer.draw(frame,id,true)) throw Error('WebGL context lost')
    return frame
  }
  function redraw() {
    if(active?.renderer.state==='ready') draw(active,view.pose,ids)
    label()
  }
  const release=item=>{ item?.renderer.dispose(); item?.world.dispose() }
  // No constraints, parent transform or descendants can depend on these
  // positions. Translation occupies the last column even with mesh scaling.
  // Stage the whole set before publishing any matrix. Resolve fresh bounds
  // and frustum labels in Blood only when an inspection actually needs them.
  function translate(edits,moveIDs,revision) {
    const updates=new Map(edits.filter(e=>e.field==='position').map(e=>[e.id,e.values]))
    const changes=[]
    const {renderer,roots}=active
    for(const id of new Set(moveIDs)) {
      const index=roots.get(id),values=updates.get(id)
      if(index===undefined || !values || values.some(n=>Math.abs(n)>1e6)) return
      const previous=renderer.draws[index].matrix.slice()
      const next=previous.slice()
      next.set(values,12)
      if(next[12]!==previous[12] || next[13]!==previous[13] || next[14]!==previous[14])
        changes.push({index,previous,next})
    }
    try {
      for(const c of changes) renderer.setMatrix(c.index,c.next)
      draw(active,view.pose,ids)
      if(renderer.gl.getError()!==renderer.gl.NO_ERROR) throw Error('WebGL draw failed')
    } catch(error) {
      for(const c of changes) renderer.setMatrix(c.index,c.previous)
      redraw()
      throw error
    }
    active.pending=edits
    active.revision=revision
    label()
    return {path:'tracked',direct:true,changed:changes.length,view}
  }
  function apply({edits,revision,nextView={},rebuild=false,moveIDs}) {
    if(disposed) throw Error('Session closed')
    if(active && active.renderer.state!=='ready') throw Error('WebGL unavailable')
    const next={...view,...nextView}
    if(active?.roots && moveIDs) {
      const result=translate(edits,moveIDs,revision)
      if(result) return result
    }
    const {report,direct}=sample.resolve(edits,next.time)
    if(!report.camera || report.diagnostics.length) return {diagnostics:report.diagnostics}
    const objects=report.objects
    if(next.selected!==null && !objects.some(o=>o.id===next.selected)) {
      if(rebuild) next.selected=null
      else throw Error('Selection does not exist')
    }
    const old=active?.report
    const reuse=old && JSON.stringify(old.lighting)===JSON.stringify(report.lighting) &&
      JSON.stringify(old.camera)===JSON.stringify(report.camera) &&
      old.objects.length===objects.length && objects.every((o,i)=>{
        const a=old.objects[i]
        return o.id===a.id && o.shape===a.shape && o.material===a.material && o.color===a.color
      })
    let item, changed
    try {
      if(reuse) {
        item={...active,report,revision}
        changed=item.renderer.updateTransforms(report)
      } else {
        const world=worldFromInstance({exports},report)
        item={world,report,revision}
        item.renderer=makeRenderer(canvas,{...world,dynamic:true,trackedTransforms:true})
        changed=item.renderer.draws.length
      }
      draw(item,next.pose,ids)
      if(item.renderer.gl.getError()!==item.renderer.gl.NO_ERROR) throw Error('WebGL draw failed')
    } catch(error) {
      if(reuse) active.renderer.updateTransforms(old)
      else { item?.renderer?.dispose(); item?.world.dispose() }
      redraw()
      throw error
    }
    if(!reuse) release(active)
    item.pending=null
    item.roots=null
    if(direct) {
      item.roots=new Map()
      let index=0
      for(const o of objects) if(o.shape!=='group') {
        if(!o.parent) item.roots.set(o.id,index)
        index++
      }
    }
    active=item
    Object.assign(view,next)
    label()
    return {path:reuse?'tracked':'resources',changed,view}
  }
  function feedback(full=false) {
    if(full && active.pending) {
      const fresh=sample.resolve(active.pending,view.time).report
      if(fresh.diagnostics.length) throw Error('Inspection failed after movement')
      active.report=fresh
      active.pending=null
    }
    const {renderer,report}=active
    const {width,height}=canvas
    const frame=draw(active,view.pose,true)
    try {
      const buffer=readPixels(renderer.gl)
      if(!full) {
        const visible=new Set()
        const selected=view.selected && renderer.draws.find(d=>d.id===view.selected)?.code
        let count=0
        for(let i=0;i<buffer.length;i+=4) {
          const code=buffer[i]<<16|buffer[i+1]<<8|buffer[i+2]
          if(code) visible.add(code)
          if(code===selected) count++
        }
        return {visible:visible.size,selected_pixels:selected?count:null}
      }
      const pixels=countIDs(buffer,renderer.draws)
      const camera={...report.camera,aspect:width/height,eye:[...frame.eye],
        view:[...frame.view],projection:[...frame.projection]}
      return {report,time:view.time,pixels,view:{pose:'session',width,height,camera}}
    } finally { if(!ids) draw(active,view.pose,false) }
  }
  function resize() {
    canvas.width=Math.max(1,innerWidth)
    canvas.height=Math.max(1,innerHeight)
    redraw()
  }
  resize()
  window.addEventListener('resize',resize)
  canvas.addEventListener('webglcontextlost',()=>queueMicrotask(label))
  canvas.addEventListener('webglcontextrestored',()=>queueMicrotask(redraw))
  let drag
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    drag={x:e.clientX,y:e.clientY,pose:view.pose}
  }
  canvas.onpointermove=e=>{
    if(!drag || !active) return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y
    if(Math.hypot(dx,dy)>3) drag.moved=true
    if(drag.moved) {
      view.pose=[drag.pose[0]-dx*.008,Math.max(-1.5,Math.min(1.5,drag.pose[1]+dy*.008)),view.pose[2]]
      redraw()
    }
  }
  canvas.onpointercancel=()=>{drag=null}
  canvas.onpointerup=e=>{
    if(drag && !drag.moved && active?.renderer.state==='ready') {
      const {gl,draws}=active.renderer
      draw(active,view.pose,true)
      const p=new Uint8Array(4)
      gl.readPixels(e.clientX,canvas.height-1-Math.floor(e.clientY),1,1,gl.RGBA,gl.UNSIGNED_BYTE,p)
      view.selected=draws.find(d=>d.code===(p[0]<<16|p[1]<<8|p[2]))?.id??null
      redraw()
    }
    drag=null
  }
  canvas.onwheel=e=>{
    e.preventDefault()
    view.pose[2]=Math.max(.05,Math.min(50,view.pose[2]*Math.exp(e.deltaY*.001)))
    redraw()
  }
  el('reset').onclick=()=>{view.pose=[0,0,1];redraw()}
  el('ids').onclick=()=>{ids=!ids;el('ids').setAttribute('aria-pressed',String(ids));redraw()}
  window.session={
    apply,feedback,
    status:()=>({view,backend:backend(active.renderer.gl),state:active.renderer.state,
      ids:active.report.objects.map(o=>o.id)}),
    view:()=>view,
    revision(n){active.revision=n;label()},
    dispose(){
      disposed=true
      window.removeEventListener('resize',resize)
      release(active)
      sample.dispose()
      const counts=active?.renderer.resources
      active=null
      return counts
    }
  }
}
open().then(()=>{document.body.dataset.ready='true'}).catch(error=>{
  document.getElementById('status').textContent=error.message
  document.body.dataset.ready='error'
})
