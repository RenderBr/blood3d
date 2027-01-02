import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {buildRunner} from '../tools/runner.mjs'
import {serve} from '../tools/server.mjs'

const {server,url}=await serve(0,buildRunner(null,'geometry'))
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.route(url,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}))
  await page.goto(url)
  const results=await page.evaluate(async()=>{
    const {createControls}=await import('/controls.js')
    const {worldFromInstance,makeRenderer}=await import('/world.js')
    const T=await import('/three.module.js')
    const results=[]
    for (const ortho_height of [0,6]) {
      const canvas=document.body.appendChild(document.createElement('canvas'))
      canvas.width=400
      canvas.height=300
      canvas.style.touchAction='pan-x'
      const camera={eye:[0,1,5],target:[0,1,0],up:[0,1,0],fov_y:Math.PI/3,near:.1,far:100,aspect:4/3}
      const scene={camera,lighting:{toward_light:[0,0,1],ambient:1,directional:0,background:0},
        objects:[-1,1].map((z,i)=>({id:i?'front':'back',shape:'box',dimensions:[1,1,1],color:0x6699ee,
          world:new T.Matrix4().makeTranslation(0,1,z).elements,material:'unlit'}))}
      const {instance}=await WebAssembly.instantiateStreaming(fetch('/world.wasm'))
      const world=worldFromInstance(instance,scene)
      const renderer=makeRenderer(canvas,{...world,fast:false})
      const {gl,draws}=renderer
      const pixel=new Uint8Array(4), hits=[], log=[]
      // Compare the frontmost GPU ID to an independent Three.js ray.
      const view=ortho_height ? new T.OrthographicCamera(-4,4,3,-3,.1,100) : new T.PerspectiveCamera(60,4/3,.1,100)
      const boxes=draws.map(()=>new T.Mesh(new T.BoxGeometry()))
      const controls=createControls(canvas,instance,{camera,ortho_height,bindings:{forward:90},
        pick(u,v,frame) {
          renderer.draw(frame,true,true)
          gl.readPixels(Math.floor(400*u),299-Math.floor(300*v),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
          const index=draws.findIndex(d=>d.code===pixel[0]*65536+pixel[1]*256+pixel[2])
          view.position.fromArray(frame.eye)
          view.up.fromArray(frame.up)
          view.lookAt(...frame.target)
          view.zoom=frame.zoom
          view.updateProjectionMatrix()
          view.updateMatrixWorld()
          boxes.forEach((box,i)=>box.matrixWorld.fromArray(draws[i].matrix))
          const ray=new T.Raycaster()
          ray.setFromCamera(new T.Vector2(2*u-1,1-2*v),view)
          const order=ray.intersectObjects(boxes).map(h=>boxes.indexOf(h.object))
          hits.push({index,order:[...new Set(order)]})
          return index<0 ? null : {index,matrix:draws[index].matrix}
        },
        change(index,matrix) { draws[index].matrix.set(matrix) },
        draw(frame) { renderer.draw(frame,false,true) },
        onInput(e) { log.push(e) }
      })
      function pointer(name,x,y=150,id=3,type='mouse') {
        const r=canvas.getBoundingClientRect()
        canvas.dispatchEvent(new PointerEvent('pointer'+name,{pointerType:type,pointerId:id,
          clientX:r.left+x,clientY:r.top+y,button:0,buttons:name==='up'?0:1}))
      }
      const start=JSON.stringify(controls.frame)
      for (const [name,x,id] of [['down',160,1],['down',240,2],['move',140,1],['move',260,2],['up',140,1],['up',260,2]]) {
        pointer(name,x,150,id,'touch')
      }
      pointer('down',207,153)
      pointer('up',207,153)
      const frame=JSON.stringify(controls.frame), picked=controls.selected
      const records=structuredClone(log)
      const hit=hits.at(-1)
      controls.reset()
      for (const record of records) controls.input(record)
      const replay=JSON.stringify(controls.frame)===frame && controls.selected===picked && frame!==start
      controls.setMode('drag')
      pointer('down',207,153)
      pointer('move',220,153)
      pointer('up',220,153)
      const drag=draws[1].matrix[12]>0 && draws[0].matrix[12]===0
      controls.setMode('transform')
      controls.setTransform('scale')
      pointer('down',220,153)
      pointer('move',220,130)
      pointer('up',220,130)
      const scale=draws[1].matrix[0]>1 && draws[0].matrix[0]===1
      controls.setMode('first-person')
      const z=controls.frame.eye[2]
      controls.input({kind:10,code:90})
      controls.input({kind:0,dt:.5})
      controls.input({kind:11,code:90})
      const walk=Math.abs(controls.frame.eye[2]-z+1.5)<1e-5
      controls.dispose()
      controls.dispose()
      const before=log.length
      pointer('down',100)
      canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:20}))
      const teardown=controls.disposed && canvas.style.touchAction==='pan-x' &&
        !canvas.hasAttribute('tabindex') && log.length===before
      results.push({picked,hit,replay,drag,scale,walk,teardown})
      renderer.dispose()
      world.dispose()
      canvas.remove()
    }
    // A trusted click is required. Pointer capture on the same press as
    // requestPointerLock can invalidate a successful browser grant.
    const canvas=document.body.appendChild(document.createElement('canvas'))
    const {instance}=await WebAssembly.instantiateStreaming(fetch('/world.wasm'))
    instance.exports.__wasm_call_ctors?.()
    window.lockControls=createControls(canvas,instance,{mode:'pointer-lock',
      camera:{eye:[0,1,5],target:[0,1,0],up:[0,1,0],fov_y:Math.PI/3,near:.1,far:100}})
    return results
  })
  await page.mouse.click(100,80)
  await page.waitForFunction(()=>!!document.pointerLockElement,null,{timeout:3000})
  await page.mouse.move(150,80,{steps:5})
  await page.waitForFunction(()=>window.lockControls.frame.target[0]>0,null,{timeout:3000})
  await page.evaluate(()=>window.lockControls.dispose())
  await page.waitForFunction(()=>!document.pointerLockElement,null,{timeout:3000})
  assert.deepEqual(errors,[])
  for (const result of results) {
    assert.deepEqual(result,{picked:1,hit:{index:1,order:[1,0]},replay:true,drag:true,scale:true,
      walk:true,teardown:true})
  }
  console.log('Controls passed in perspective and orthographic views. Touch replay, WebGL IDs vs Three.js, object edits, navigation and cleanup.')
} finally {
  await browser?.close()
  server.close()
}
