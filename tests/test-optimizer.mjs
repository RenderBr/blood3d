import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {cpSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import Ajv from 'ajv'
import {chromium} from 'playwright'
import {frameBudget} from '../web/optimizer.js'
import {optimize,loadPlan} from '../tools/optimize.mjs'
import {openScene} from '../tools/render.mjs'

mkdirSync('out',{recursive:true})
const root=mkdtempSync(resolve('out/optimizer-'))
const path=name=>resolve(root,name)
const read=file=>readFileSync(file,'utf8')
const schema=new Ajv().compile(JSON.parse(read('docs/schemas/report-v1.json')))
const chrome=process.argv.includes('--chrome')
const channels=chrome?['--chrome']:[]
function cli(exit,...args) {
  const r=spawnSync(process.execPath,['tools/cli.mjs',...args,'--json'],{encoding:'utf8',windowsHide:true})
  assert.equal(r.status,exit,r.stderr+r.stdout.slice(0,600))
  const body=JSON.parse(r.stdout)
  assert(schema(body),JSON.stringify(schema.errors))
  return body
}
assert.equal(frameBudget({fps:50}).frame_ms,20)
for(const opts of [{},{fps:0},{frame_ms:1,fps:30},{buffer_bytes:-1},{samples:1,frame_ms:100},{fps:1,max_error:256}]) {
  assert.throws(()=>frameBudget(opts))
}

assert.equal(cli(2,'render',root,'--plan',path('missing.json')).diagnostics[0].code,'optimizer.invalid')
assert.equal(cli(2,'optimize',path('missing'),'--fps','60').diagnostics[0].code,'optimizer.invalid')

// Neither the benchmark inputs nor the source fixture are edited.
const original=read('tests/fixtures/timeline/scene.blood')
writeFileSync(path('scene.blood'),original)
const plan=path('motion.json')
const checks={schema_version:1,poses:['front'],times:[0],sizes:['240x180'],
  checks:[{kind:'coverage',object:'shutter',min:.01,max:1}]}
writeFileSync(path('checks.json'),JSON.stringify(checks))
const run=cli(0,'optimize',root,'--buffer-bytes','800','--samples','8','--size','240x180',
  '--pose','front','--pose','quarter','--time','0','--time','0.6','--assert',path('checks.json'),'--out',plan,...channels)
const data=run.optimization
assert.equal(run.assertions[0].ok,true)
assert.equal(data.views.length,4)
assert.equal(data.choice.met,true)
assert.equal(data.choice.path,'direct')
assert(data.before.buffer_bytes>800 && data.after.buffer_bytes<=800)
assert.equal(data.after.max_error,0)
assert.equal(data.after.id_pixels,0)
assert(data.candidates.find(c=>c.path==='frustum').rows.some(r=>r.omitted))
for(const c of data.candidates) {
  if(c.status!=='eligible') assert(c.reasons.length)
  for(const row of c.rows) {
    assert.equal(row.synchronized_ms.samples.length,8)
    assert.equal(row.submission_ms.samples.length,8)
    assert(row.gpu_ms===null || row.gpu_ms.samples.length===8)
  }
}
assert(data.total_ms>=data.evaluation_ms && data.evaluation_ms>0)
console.log('Timeline',data.before,data.after,'Evaluation ms',data.evaluation_ms,'total',data.total_ms)
const flags=['--size','240x180','--pose','quarter','--time','0.6']
const capture=(name,...more)=>cli(0,'render',root,...flags,'--out',path(name),...more)
capture('applied','--plan',plan)
capture('restored')
for(const file of ['color.png','id.png','ids.json']) assert(readFileSync(path('applied/'+file)).equals(readFileSync(path('restored/'+file))))
assert.equal(JSON.parse(read(path('applied/manifest.json'))).optimization.path,'direct')
assert.equal(cli(2,'render',root,'--plan',plan).diagnostics[0].code,'optimizer.invalid')
assert.equal(read(path('scene.blood')),original)
writeFileSync(path('scene.blood'),original+'\n')
assert.throws(()=>loadPlan(root,plan,data.views[0]),/changed/)
writeFileSync(path('scene.blood'),original)
const bad=structuredClone(run)
bad.optimization.plan.max_error=255
writeFileSync(path('bad.json'),JSON.stringify(bad))
assert.throws(()=>loadPlan(root,path('bad.json'),data.views[0]),/changed/)

const failed=await optimize(root,{budget:{fps:1},checks:{...checks,checks:[{...checks.checks[0],min:1}]}})
assert(!failed.ok && failed.diagnostics.length && !failed.optimization)
const second=await optimize('examples/framed',{chrome,budget:{buffer_bytes:1,samples:5},
  poses:['front','side'],sizes:['240x180']})
assert.equal(second.optimization.choice.met,false)
assert.equal(second.optimization.choice.path,'original')
assert.deepEqual(second.optimization.before,second.optimization.after)
console.log('Framed fallback',second.optimization.before,'Evaluation ms',second.optimization.evaluation_ms)
writeFileSync(path('framed.json'),JSON.stringify(second))

// Use the public Blood dependency with networking disabled. A camera change
// releases the measured renderer instead of applying a stale culling plan.
mkdirSync(path('gallery'))
cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
const manifest=read('package.blood'),pin=manifest.match(/toolchain: "[^"]+"/)[0]
writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
writeFileSync(path('gallery/main.blood'),`namespace gallery
pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let scene = blood3d.Scene { nodes: [
        blood3d.Node { id: "a", shape: .Box },
        blood3d.Node { id: "b", shape: .Box }
    ] }
    let budget = blood3d.FrameBudget { buffer_bytes: 800, frame_ms: 10000.0, samples: 5 }
    std.sys.write_text("scene.html",blood3d.budget_html(move scene,budget)?)?
}
`)
execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{cwd:path('gallery'),windowsHide:true,stdio:'inherit'})
const browser=await chromium.launch(chrome?{channel:'chrome'}:{})
try {
  const page=await browser.newPage({offline:true,viewport:{width:320,height:240}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(pathToFileURL(path('gallery/scene.html')).href)
  await page.locator('body[data-frame]').waitFor()
  assert.equal(await page.locator('body').getAttribute('data-frame'),'ready',await page.innerText('output'))
  const {active,report}=await page.evaluate(()=>window.blood3dOptimization)
  assert.notEqual(active,'original')
  assert(report.candidates.find(c=>c.path==='duplicates').rows[0].omitted===1)
  await page.locator('#plus').click()
  await page.waitForFunction(()=>window.blood3dOptimization.active==='original')
  assert.deepEqual(errors,[])
  await page.close()
  const session=await openScene(browser,root,false,true)
  try {
    const result=await session.page.evaluate(async()=>{
      const get=WebGL2RenderingContext.prototype.getExtension
      WebGL2RenderingContext.prototype.getExtension=function(name) {
        return name==='EXT_disjoint_timer_query_webgl2'?null:get.call(this,name)
      }
      return window.optimizeScene({budget:{fps:30,metric:'gpu',samples:3},views:[{width:128,height:96,time:0,pose:'home'}]})
    })
    assert.equal(result.choice.met,false)
    assert.equal(result.before.gpu,null)
    assert(result.candidates[0].reasons.some(r=>r.includes('unavailable')))
  } finally {await session.close()}
} finally {await browser.close()}
console.log('Optimizer assertions, quality, IDs, offline export, fallback, stale plan and restoration passed',root)
