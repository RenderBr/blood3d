import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {serve} from '../tools/server.mjs'
import {buildInstanceExample} from './instance-example.mjs'

async function verify() {
  const {makeInstanceRenderer}=await import('/instances.js')
  const {readPixels,backend}=await import('/world.js')
  const {resourceCounts}=await import('/resources.js')
  const {imageError}=await import('/compare.js')
  const T=await import('/three.module.js')
  const canvas=Object.assign(document.createElement('canvas'),{width:144,height:108})
  const camera=new T.PerspectiveCamera(60,4/3,.1,10)
  const frame={view:camera.matrixWorldInverse.elements,projection:camera.projectionMatrix.elements}
  const matrix=(x,y,z)=>new T.Matrix4().makeTranslation(x,y,z).elements
  const check=(condition,label)=>{if(!condition)throw Error(label)}
  const rejects=(fn,pattern)=>{
    try { fn() } catch(e) { if(pattern.test(e.message)) return; throw e }
    throw Error('Expected '+pattern)
  }
  const mesh={buffers:[{type:'i16',data:[-32767,-32767,0,7,32767,-32767,0,7,32767,32767,0,7,-32767,32767,0,7]}],
    attributes:[{name:'position',buffer:0,size:3,normalized:true,stride:4}],indices:[0,1,2,0,2,3]}
  const full={draws:[{geometry:0}]}
  const reduced={distance:3,draws:[{geometry:1}]}
  const item=(code,x,y,z,color=[1,1,1])=>({code,color,model:matrix(x,y,z)})
  const plan={geometry:[mesh,{...mesh,indices:[0,1,2]}],
    families:[{levels:[full,reduced]}],hysteresis:.2,instances:[
      item(0x123456,0,0,-2),item(7,7,0,-2),item(10,0,8,-3),item(11,0,0,1),item(12,0,0,-13)]}
  const make=opts=>makeInstanceRenderer(canvas,{...plan,...opts})
  rejects(()=>make({instances:[plan.instances[0],plan.instances[0]]}),/unique/)
  rejects(()=>make({families:[{levels:[full,full]}]}),/increasing/)
  rejects(()=>make({hysteresis:1}),/hysteresis/)
  const renderer=make(), oracle=make({cull:false})
  const gl=renderer.gl
  const pixels=(r,ids=false)=>{check(r.draw(frame,ids),'draw failed'); return readPixels(gl)}
  const equal=(a,b)=>a.every((n,i)=>n===b[i])
  check(renderer.pick(frame,72,54)?.code===0x123456,'center pick')
  const compact=make({instances:[item(1,0,0,-4),item(2,0,0,-2)]})
  pixels(compact)
  compact.update(1,{visible:false})
  compact.update(2,{color:[1,0,0]})
  const edited=pixels(compact)
  compact.update(1,{visible:true})
  const center=(54*144+72)*4
  check(equal(edited.slice(center,center+3),pixels(compact).slice(center,center+3)),'edit in compacted slot')
  compact.dispose()
  check(renderer.stats.culled===4 && renderer.stats.visible===1,'frustum culling')
  check(renderer.pick(frame,-1,3)===null,'offscreen pick')
  renderer.draw(frame)
  check(renderer.stats.uploadBytes===0,'static frame uploaded instance data')
  renderer.update(0x123456,{color:[.2,.6,1]})
  renderer.draw(frame)
  check(renderer.stats.uploadBytes===88,'partial record upload')
  check(renderer.stats.bytes===5*88*2+2*32+18,'buffer accounting')
  rejects(()=>renderer.update(7,{code:9}),/unsupported/)
  rejects(()=>renderer.update(7,{model:new Array(16).fill(0)}),/affine/)
  rejects(()=>renderer.update(7,{visible:false,color:[-1,0,0]}),/RGB/)
  check(renderer.get(7).visible,'failed edit must be atomic')
  renderer.update(0x123456,{visible:false})
  check(renderer.pick(frame,72,54)===null,'hidden pick')
  renderer.update(0x123456,{visible:true,color:[1,1,1]})
  // Traverse every plane, including the camera crossing. Include a reflected,
  // nonuniform, tilted model so that both front-face states can coexist.
  let checked=0
  for(const axis of [0,1,2]) for(const side of [-1,1]) for(const offset of [-1,-.05,-.001,0,.001,.05,1]) {
    const m=new T.Matrix4().makeRotationY(.47).scale(new T.Vector3(-.24,.21,.25))
    m.elements[14]=-2
    m.elements[12+axis]=axis===2 ? (side<0?-10:-.1)+offset : side*(2*Math.tan(Math.PI/6)*(axis?1:4/3)+.21)+offset
    for(const r of [renderer,oracle]) r.update(0x123456,{model:m.elements})
    for (const ids of [false,true]) {
      check(equal(pixels(renderer,ids),pixels(oracle,ids)),'frustum oracle '+[axis,side,offset,ids])
      checked++
    }
  }
  renderer.adaptive=true
  for(const [distance,level] of [[2.99,0],[3,1],[2.8,1],[2.41,1],[2.39,0],[3.3,1]]) {
    renderer.update(0x123456,{model:matrix(0,0,-distance)})
    pixels(renderer)
    check(renderer.get(0x123456).level===level,'hysteresis at '+distance)
    check(renderer.stats.triangles===2-level,'detail triangles')
  }
  const low=pixels(renderer)
  renderer.adaptive=false
  const quality=imageError(low,pixels(renderer))
  check(quality.over10>0,'adaptive detail was not measured')
  const blend={blend:'alpha',opacity:.5,depth_write:false}
  const family=()=>({levels:[{draws:[{geometry:0,state:blend}]}]})
  const layered=make({families:[family(),family()],instances:[
    item(1,0,0,-4,[1,0,0]),{...item(2,0,0,-3,[0,1,0]),family:1},item(3,0,0,-2,[0,0,1])]})
  const sample=pixels(layered).slice((54*144+72)*4,(54*144+72)*4+3)
  check(sample[2]>sample[1] && sample[1]>sample[0] && layered.stats.draws===3,'transparent split and sort '+sample)
  check(layered.pick(frame,72,54)?.code===3,'front transparent pick')
  layered.update(2,{model:matrix(0,0,-1.8)})
  check(layered.pick(frame,72,54)?.code===2 && layered.stats.draws===2,'transparent reordering')
  layered.dispose()
  oracle.dispose()
  renderer.dispose()
  check(Object.values(resourceCounts(gl)).every(n=>n===0),'leaked resources')
  return {backend:backend(gl),checked,quality}
}

const html=buildInstanceExample()
const {server,url}=await serve(0,null,true)
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const checks=await page.evaluate(verify)
  await page.goto(pathToFileURL(html).href)
  await page.locator('body[data-frame]').waitFor()
  assert.equal(await page.locator('body').getAttribute('data-frame'),'ready',await page.locator('output').textContent())
  await page.locator('#spin').click()
  await page.locator('#adaptive').click()
  await page.waitForFunction(()=>window.blood3dInstances.stats().reduced>0)
  await page.locator('#adaptive').click()
  await page.waitForFunction(()=>window.blood3dInstances.stats().reduced===0)
  const stats=await page.evaluate(()=>window.blood3dInstances.stats())
  assert(stats.draws<stats.visible)
  await page.locator('canvas').click({position:{x:640,y:296}})
  assert.match(await page.locator('output').innerText(),/Instance 1 · Level 0/)
  assert.deepEqual(errors,[])
  console.log('Instance edits, culling, LOD, blending, picking and offline glTF passed',checks,stats)
} finally {await browser?.close();server.close()}
