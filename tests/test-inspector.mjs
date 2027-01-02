import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import Ajv from 'ajv'
import {chromium} from 'playwright'
import {pathToFileURL} from 'node:url'
import {inspectFrame} from '../web/inspector.js'
import {PNG} from 'pngjs'

mkdirSync('out',{recursive:true})
const root=mkdtempSync(resolve('out/inspector-'))
const path=name=>resolve(root,name)
const read=name=>readFileSync(name,'utf8')
const schema=new Ajv().compile(JSON.parse(read('docs/schemas/report-v1.json')))
const dir=path('gallery')
mkdirSync(dir)
cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
cpSync('examples/browser/rigs/puppet.gltf',path('gallery/puppet.gltf'))
cpSync('examples/browser/gltf/assets/camera.glb',path('gallery/camera.glb'))
const manifest=read('package.blood'),pin=manifest.match(/toolchain: "[^"]+"/)[0]
writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
function build(name,transform=s=>s) {
  writeFileSync(path('gallery/main.blood'),transform(read('examples/browser/'+name+'/main.blood')))
  execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{cwd:dir,windowsHide:true,stdio:'inherit'})
}
function cli(exit,out,...args) {
  const r=spawnSync(process.execPath,['tools/cli.mjs','inspect-runtime',path('gallery/scene.html'),'--json',
    '--out',path(out),'--size','400x300','--samples','2','--time','0.5',...args,
    ...process.argv.includes('--chrome')?['--chrome']:[]],{encoding:'utf8',windowsHide:true})
  assert.equal(r.status,exit,r.stderr+r.stdout.slice(0,700))
  const body=JSON.parse(r.stdout)
  assert(schema(body),JSON.stringify(schema.errors))
  if(exit!==2) assert.deepEqual(body,JSON.parse(read(path(out+'/report.json'))))
  return exit?body.diagnostics[0]:body.runtime
}
const pixel=file=>PNG.sync.read(readFileSync(path(file))).data
console.log(root)
build('lighting',s=>s.replace('[0.96,0.34,0.13]','[0.0,0.0,0.0]'))
const id='pass-0/draw-3',a=cli(0,'before','--id',id)
assert.equal(a.time,.5)
assert(a.stats.calls>=6&&a.stats.triangles>100&&a.stats.pipelines.every(p=>p.linked))
assert(a.resources.live.owners>0)
assert.deepEqual(a.resources.before,a.resources.after)
assert.equal(a.timing.submission_ms.samples.length,2)
assert(a.timing.gpu_ms===null||a.timing.gpu_ms.samples.length===2)
assert(a.draws[3].visible_pixels>0)
assert(a.shadows.length>0)
const depth=pixel('before/shadow-0.png')
assert(depth.some((x,i)=>i%4===0&&x<255))
assert(!pixel('before/helpers.png').equals(pixel('before/color.png')))
assert(pixel('before/isolated.png').filter((v,i)=>i%4===3&&v>0).length===a.draws[3].visible_pixels)
const b=cli(0,'clean','--helpers','none')
assert.deepEqual(a.stats,b.stats)
assert.deepEqual(a.camera,b.camera)
assert.deepEqual(a.draws,b.draws)
assert.deepEqual(b.files,['color.png','id.png'])
for(const f of b.files) assert(pixel('before/'+f).equals(pixel('clean/'+f)))
const patch={id,base_color:[.96,.34,.13]}
writeFileSync(path('fix.json'),JSON.stringify(patch))
const c=cli(0,'after','--id',id,'--patch',path('fix.json'))
assert.deepEqual(c.draws[3].base_color,patch.base_color)
assert(pixel('before/id.png').equals(pixel('after/id.png')))
assert(!pixel('before/color.png').equals(pixel('after/color.png')))
assert.equal(cli(2,'before').code,'runtime.invalid')
assert.equal(cli(1,'absent','--id','missing').code,'runtime.selection')
build('rigs')
const rig=cli(0,'puppet')
assert.equal(rig.pose,12)
assert(rig.bones.some(b=>b.parent&&b.position.length===3))
// Force an invalid pose in memory, without altering the export or fixture.
const browser=await chromium.launch({channel:process.argv.includes('--chrome')?'chrome':undefined})
try {
  const page=await browser.newPage()
  await page.goto(pathToFileURL(path('gallery/scene.html')).href+'?inspect')
  await page.waitForFunction(()=>window.blood3dFrame)
  const bad=await page.evaluate(()=>{
    const {plan}=window.blood3dFrame
    plan.poses.frames[12][0].model=[]
    return plan.passes[0].draws[0].id
  })
  const result=await page.evaluate(inspectFrame,{time:.5,width:400,height:300,samples:1,helpers:[]})
  assert.equal(result.diagnostics[0].code,'runtime.animation')
  assert.equal(result.diagnostics[0].object,bad)
} finally { await browser.close() }
build('gltf')
const gltf=cli(0,'camera')
assert(gltf.maps.some(m=>m.file)&&gltf.draws.some(d=>!d.id.startsWith('pass-')))
build('passes',s=>s.replace('geometry: 3, code:', 'geometry: 3, state: blood3d.DrawState { blend: "alpha", opacity: 0.65 }, code:'))
const passes=cli(0,'passes')
assert(passes.draws.some(d=>d.pass>0)&&passes.draws.some(d=>d.blend!=='none'))
const intermediate=cli(0,'sky','--pass','0','--id','pass-0/draw-0')
assert.equal(intermediate.pass_count,2)
assert.equal(intermediate.output_pass,0)
assert.equal(intermediate.draws.length,1)
assert(intermediate.draws[0].visible_pixels>0&&intermediate.files.includes('isolated.png'))
assert.equal(cli(1,'bad-pass','--pass','2').code,'runtime.selection')
build('shaders',s=>s.replace('geometry: 0, code:', 'id: "pearl", geometry: 0, code:').replace('sin(phase)','badWave(phase)'))
const shader=cli(1,'bad-shader')
assert.equal(shader.code,'runtime.shader')
assert.equal(shader.object,'pearl')
assert.match(shader.hint,/badWave/)
build('shaders',s=>s.replace('blood3d.passes_html(plan,camera,blood3d.Lighting {})?',
  'blood3d.pass_package(plan,camera,blood3d.Lighting {},[blood3d.Asset { id: "fabric", url: "assets/fabric.png", kind: .Image, delivery: .Embed, data: [1,2,3] }])?.html'))
const asset=cli(1,'bad-asset')
assert.equal(asset.code,'runtime.asset')
assert.equal(asset.object,'fabric')
console.log('Runtime inspection, helper isolation and public repair replay passed')
