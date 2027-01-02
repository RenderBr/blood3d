import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import Ajv from 'ajv'
import {chromium} from 'playwright'
import {pathToFileURL} from 'node:url'
import {render,renderOptions} from '../tools/render.mjs'
import {reconstruct} from '../tools/reconstruct.mjs'
import {fitLayout} from '../tools/reference-fit.mjs'
import {Matrix4,Vector3} from 'three'

mkdirSync('out',{recursive:true})
const root=mkdtempSync(resolve('out/reconstruct-'))
const fixture='tests/fixtures/reconstruct'
const at=(...p)=>join(root,...p)
const read=p=>readFileSync(p,'utf8')
const validate=new Ajv().compile(JSON.parse(read('docs/schemas/report-v1.json')))
const cli=(exit,...args)=>{
  const r=spawnSync(process.execPath,['tools/cli.mjs','reconstruct',...args,'--json'],{windowsHide:true,encoding:'utf8'})
  assert.equal(r.status,exit,r.stderr+r.stdout.slice(0,450))
  const report=JSON.parse(r.stdout)
  assert(validate(report),JSON.stringify(validate.errors))
  return report.reconstruction??report.diagnostics[0]
}
console.log('Reconstruction checks in',root)
const {manifest}=await render(join(fixture,'synthetic'),renderOptions(['--size','360x240','--out',at('truth')]))
const image=at('truth','color.png')
const vp=new Matrix4().fromArray(manifest.camera.projection).multiply(new Matrix4().fromArray(manifest.camera.view))
const landmarks=[[-1,0,1],[1,0,-1],[1,1,1],[-1,1,-1],[0,1.5,0],[0,0,.5]].map(world=>{
  const v=new Vector3(...world).applyMatrix4(vp)
  return {world,pixel:[180*(1+v.x),120*(1-v.y)]}
})
const hints={landmarks}
writeFileSync(at('landmarks.json'),JSON.stringify(hints))
const auto=cli(0,image,'--out',at('automatic'),'--hints',at('landmarks.json'))
console.log('Synthetic',auto.fit,auto.objects.map(o=>[o.shape,o.silhouette_iou,o.center_m]))
assert.equal(auto.objects.length,2)
const prior=fitLayout(360,240,auto.objects.map(({id,bbox,shape})=>({id,bbox,kind:shape})),{})
assert(prior.solids.every(o=>o.edge_rms_px<1))
assert.equal(prior.camera.world_landmarks,0)
assert.equal(auto.parallax.verified.length,2)
assert(auto.landmarks.every(m=>m.error_px<.01))
assert(Math.abs(auto.fit.distance_m-5.2)<.001)
assert(Math.abs(auto.fit.fov_deg-.84*180/Math.PI)<.001)
const ball=auto.objects.find(o=>o.shape==='sphere'),tower=auto.objects.find(o=>o.shape==='box')
assert(ball.silhouette_iou>.95 && tower.silhouette_iou>.90)
assert(Math.abs(ball.center_m[2]-.55)<.10 && Math.abs(tower.center_m[2]+.50)<.15)
assert(auto.objects.every(o=>o.color_mae<25))
assert.equal(cli(2,image,'--out',at('automatic')).code,'reconstruction.invalid')

// The orange ball is also a binary mask in the red channel of the reference.
const mask={camera:{height_m:1.6,distance_m:5.2,fov_deg:.84*180/Math.PI,pitch_deg:Math.atan2(.95,5.2)*180/Math.PI},
  objects:[{id:'ball',kind:'sphere',mask:'truth/color.png'}]}
writeFileSync(at('mask.json'),JSON.stringify(mask))
const masked=cli(0,image,'--out',at('masked'),'--hints',at('mask.json'))
assert(masked.objects[0].reference==='mask' && masked.objects[0].silhouette_iou>.95)
const bad=at('bad.json')
writeFileSync(bad,JSON.stringify({objects:[{...mask.objects[0],id:'a" injected'}]}))
assert.equal(cli(2,image,'--out',at('invalid'),'--hints',bad).code,'reconstruction.invalid')
assert.throws(()=>fitLayout(360,240,[],{camera:{pitch_deg:90}}),/camera/)
assert.equal(cli(2,at('mask.json'),'--out',at('invalid')).code,'reconstruction.invalid')

const photo=join(fixture,'billiards.jpg'),config=join(fixture,'billiards.json')
const original=cli(0,photo,'--out',at('photo'),'--hints',config)
const source=read(at('photo','scene.blood'))
assert(!source.includes('jpg')&&!source.includes('base64')&&source.includes('place_on('))
assert(original.objects.every(o=>o.silhouette_iou>.95&&o.depth_shift_px>20&&o.color_mae<50))
assert(original.objects[0].color_mae<18)
assert(original.landmarks.every(m=>m.error_px<18))
assert.deepEqual(original.image,{width:960,height:720})
const browser=await chromium.launch()
try {
  const page=await browser.newPage({offline:true,viewport:{width:390,height:844}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(pathToFileURL(at('photo','review.html')).href)
  assert.equal(await page.locator('#measurements tr').count(),2)
  assert(await page.evaluate(()=>document.querySelector('#original').naturalWidth===960&&document.body.scrollWidth<=innerWidth))
  await page.locator('#slider').press('ArrowRight')
  assert.equal(await page.locator('#divider').evaluate(el=>el.style.left),'51%')
  await page.getByText('Second view',{exact:true}).first().click()
  assert.equal(await page.locator('#render').getAttribute('src'),'quarter/color.png')
  assert.deepEqual(errors,[])
} finally {await browser.close()}
const edit=at('edit')
mkdirSync(edit)
const altered=source.replace(/(id: "orange".*?position: math.Vec3.new\()[-.0-9]+/,(_,prefix)=>prefix+'0.020')
writeFileSync(join(edit,'scene.blood'),altered)
const after=cli(0,photo,'--hints',config,'--review',edit,'--out',at('review'))
const [moved,stable]=after.objects
assert(moved.silhouette_iou<original.objects[0].silhouette_iou-.15)
assert.deepEqual(stable,original.objects[1])
assert.equal(read(at('photo','scene.blood')),source)
assert.equal(read(join(edit,'scene.blood')),altered)
console.log('Billiards',original.objects.map(o=>[o.id,o.silhouette_iou,o.color_mae]),'Changed orange IoU',moved.silhouette_iou,'Stripe unchanged')
// A larger edit should reduce the unchanged sphere's visible area via occlusion.
writeFileSync(join(edit,'scene.blood'),altered.replace('position: math.Vec3.new(0.020,','position: math.Vec3.new(0.014,'))
const occluded=cli(0,photo,'--hints',config,'--review',edit,'--out',at('occluded'))
assert.deepEqual(occluded.objects[1].center_m,stable.center_m)
assert(occluded.objects[1].rendered_pixels<stable.rendered_pixels-500)
writeFileSync(join(edit,'scene.blood'),source.replace(/shape: .Sphere, radius: [0-9.]+/g,'shape: .Box, size: math.Vec3.new(0.05,0.05,0.0001)'))
await assert.rejects(()=>reconstruct(photo,{out:at('flat'),hints:config,review:edit}),/thickness/)
console.log('Fitted camera, automatic components, masks, parallax, isolated edit and flat rejection passed')
