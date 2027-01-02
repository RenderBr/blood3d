import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {serve} from '../tools/server.mjs'

async function checkPassBudgets() {
  const T=await import('/three.module.js')
  const {optimizePassViews}=await import('/pass-budget.js')
  const {resourceCounts}=await import('/resources.js')
  const canvas=document.createElement('canvas')
  const plane=new T.PlaneGeometry(4,4)
  const mesh={
    attributes:[{name:'position',size:3,buffer:0},{name:'normal',size:3,buffer:1},{name:'uv',size:2,buffer:2}],
    buffers:['position','normal','uv'].map(name=>({data:plane.attributes[name].array})),indices:plane.index.array
  }
  const texels=Uint8Array.from({length:16*16*4},(_,i)=>i%256)
  const texture={width:16,height:16,target:'2d',format:'rgba8',images:[],data:texels}
  const shadow={size:64,span:6,near:.1,far:12,filter:'hard'}
  const rig={lights:[{type:'ambient',intensity:.8},{position:[2,1,4],intensity:2,shadow}]}
  const receiver={geometry:0,code:1,receive_shadow:true,maps:{occlusion:{texture},output:'linear'}}
  const caster={geometry:0,code:2,cast_shadow:true,model:new T.Matrix4().makeScale(.25,.25,.25).setPosition(0,0,.8).elements}
  const plan={geometry:[mesh],passes:[{rig,draws:[receiver,caster]}]}
  const camera=new T.OrthographicCamera(-2,2,2,-2,.1,20)
  const views=[0,.2].map(time=>{
    camera.position.set(time,0,4)
    camera.updateMatrixWorld()
    return {time,width:96,height:96,camera:{view:camera.matrixWorldInverse.elements.slice(),projection:camera.projectionMatrix.elements}}
  })
  const run=await optimizePassViews(canvas,plan,{samples:3,buffer_bytes:16800},views)
  const impossible=await optimizePassViews(canvas,plan,{samples:3,buffer_bytes:1},views.slice(0,1))
  return {report:run.report,format:run.plan.passes[0].draws[0].maps.occlusion.texture.format,
    reversible:run.original===plan && shadow.size===64 && texture.format==='rgba8' && texture.data===texels,
    kept:impossible.plan===plan && !impossible.report.choice.met,resources:resourceCounts(canvas.getContext('webgl2'))}
}
const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const {report,format,reversible,kept,resources}=await page.evaluate(checkPassBudgets)
  console.table(report.candidates.map(c=>({path:c.path,status:c.status,...c.summary})))
  const [original,packed,shadow,both]=report.candidates
  assert.equal(original.summary.buffer_bytes,17408)
  assert.equal(packed.summary.buffer_bytes,16640)
  assert.equal(packed.status,'eligible')
  assert.equal(shadow.rows[0].shadow_bytes,4096)
  assert.equal(both.summary.buffer_bytes,4352)
  assert(shadow.summary.max_error>0 && shadow.status==='rejected')
  assert.equal(report.choice.path,'texture_compression')
  assert(report.choice.met && format==='r8' && reversible && kept)
  assert(report.candidates.every(c=>c.rows.length===2 && !c.summary.id_pixels))
  assert(Object.values(resources).every(n=>n===0))
} finally {await browser?.close();server.close()}
