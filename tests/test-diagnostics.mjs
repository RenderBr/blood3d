import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import Ajv from 'ajv'
import { chromium } from 'playwright'
import { capture, openScene, renderOptions } from '../tools/render.mjs'

const folder='tests/fixtures/timeline'
const validate=new Ajv().compile(JSON.parse(readFileSync('docs/schemas/report-v1.json')))
function cli(status,...args) {
  const proc=spawnSync(process.execPath,['tools/cli.mjs',...args,'--json'],{encoding:'utf8'})
  assert.equal(proc.status,status,proc.stderr+proc.stdout)
  const report=JSON.parse(proc.stdout)
  assert(validate(report),JSON.stringify(validate.errors))
  return report
}
const probe=['--id','panel','--time','0.6','--size','320x240']
const inspected=cli(0,'inspect',folder,...probe,'--visibility')
const rendered=cli(0,'render',folder,...probe,'--out','out/diagnostics/base')
assert.deepEqual(inspected.visibility,rendered.visibility)
assert.equal(inspected.objects[0].visibility,'partial')
assert.equal(inspected.visibility.visible_fraction,.5)
assert.equal(inspected.visibility.camera_distance_m,5)
assert.equal(inspected.visibility.timeline,'scene_at')
assert.equal(cli(1,'inspect',folder,'--id','missing','--visibility').diagnostics[0].code,'node.not_found')
cli(2,'inspect',folder,'--visibility')
for (const flags of [['--time','NaN'],['--time','-1'],['--passes','motion','--previous-time','2'],
    ['--previous-pose','front'],['--passes','normal,normal']]) assert.equal(renderOptions(flags),null)

const browser=await chromium.launch()
try {
  const session=await openScene(browser,folder)
  try {
    const run=async (...args)=>(await capture(session,{
      ...renderOptions(args),out:null
    })).manifest
    for (const size of ['240x320','320x240']) {
      const check=async(id,time)=> (await run('--size',size,'--id',id,'--time',String(time))).visibility
      const hidden=await check('panel',0)
      const partial=await check('panel',.6)
      const clear=await check('panel',2)
      assert.equal(hidden.status,'occluded')
      assert.equal(hidden.visible_fraction,0)
      assert.deepEqual(hidden.blockers,[{id:'shutter',pixels:hidden.projected_pixels}])
      assert.equal(partial.status,'partial')
      assert.deepEqual(partial.blockers,[{id:'shutter',pixels:hidden.projected_pixels-partial.visible_pixels}])
      assert.equal(partial.visible_fraction,.5)
      assert.equal(partial.viewport_coverage,partial.visible_pixels/(240*320))
      assert.equal(clear.status,'visible')
      assert.equal(clear.visible_fraction,1)
      assert.deepEqual(clear.blockers,[])
      assert.deepEqual(clear.screen_bounds_px,hidden.screen_bounds_px)
      const {left,right,top,bottom}=clear.screen_bounds_px
      assert.equal((right-left)*(bottom-top),clear.visible_pixels)
      const far=await check('far',0)
      assert.equal(far.status,'offscreen')
      assert.equal(far.visible_fraction,null)
      assert.equal(far.screen_bounds_px,null)
      assert.equal(far.projected_pixels,0)
      const edge=await check('edge',0)
      assert.equal(edge.status,'clipped')
      assert.equal(edge.screen_bounds_px.top,0)
    }
    const args=['--time','0.6','--size','320x240']
    const before=await run(...args)
    const result=await session.page.evaluate(async opts=>{
      const {images,metadata}=await window.captureFrame(opts)
      const samples={}
      for (const [name,url] of Object.entries(images)) {
        const image=new Image()
        image.src=url
        await image.decode()
        const ctx=new OffscreenCanvas(320,240).getContext('2d')
        ctx.drawImage(image,0,0)
        samples[name]=[149,170,0].map(x=>Array.from(ctx.getImageData(x,120,1,1).data.slice(0,3)))
      }
      return {samples,metadata}
    },renderOptions([...probe,'--previous-time','0','--passes','color,id,depth,normal,material,shadow,motion']))
    const {samples,metadata}=result
    const code=([r,g,b])=>(r<<16)|(g<<8)|b
    assert.deepEqual(samples.normal[0],[128,128,255])
    assert.equal(code(samples.depth[2]),0)
    const {near,far}=metadata.camera
    assert(Math.abs(near+(code(samples.depth[0])-1)*(far-near)/16777214-4.5)<.0001)
    assert.deepEqual(samples.shadow[0],[255,255,255])
    assert.deepEqual(samples.shadow[1],[0,0,0])
    assert.notEqual(code(samples.material[0]),code(samples.material[1]))
    assert.equal(metadata.materials.find(m=>parseInt(m.code.slice(1),16)===code(samples.material[0])).color,'#ff5623')
    assert.equal(code(samples.motion[0]),0x800800)
    assert((code(samples.motion[1])>>12)>2048)
    assert.equal(code(samples.motion[2]),0)
    assert.equal(metadata.motion.previous_time_s,0)
    assert.equal(metadata.motion.time_s,.6)
    const debug=await run(...probe,'--passes','color,id,normal,depth,material,shadow,motion','--previous-pose','quarter')
    assert.deepEqual(debug.images.color,before.images.color)
    assert.deepEqual(debug.images.id,before.images.id)
    assert.deepEqual((await run(...args)).images,before.images)
    assert.equal(debug.motion.previous_pose,'quarter')
    assert.equal(before.motion,undefined)
    const unsupported=await session.page.evaluate(async()=>{
      const {examine}=await import('./diagnostics.js')
      const meta={diagnostics:[]}
      examine(document.createElement('canvas'),{scene:{objects:[{id:'glass',shape:'box',material:'transparent'}]}},
        [],null,null,{width:32,height:32,passes:['depth']},{},meta)
      return meta.diagnostics
    })
    assert.equal(unsupported[0].code,'visibility.unsupported')
    console.log('Visibility, blockers, clipping, timed motion, debug encodings and unchanged color/IDs passed')
  } finally { await session.close() }
} finally { await browser.close() }
