import assert from 'node:assert/strict'
import { mkdirSync,mkdtempSync,readFileSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cpus,platform,release } from 'node:os'
import { execFileSync } from 'node:child_process'
import { openSession } from '../tools/session.mjs'

const bench=process.argv.includes('--benchmark')
const viewport={width:640,height:480}
const large=bench && process.argv.includes('--large')
const scene=large?'tests/fixtures/queries':'tests/fixtures/timeline'
mkdirSync('out/session-tests',{recursive:true})
const folder=mkdtempSync('out/session-tests/sample-')
const input=join(folder,'scene.blood'),file=join(folder,'session.json')
const source=readFileSync(scene+'/scene.blood','utf8')
writeFileSync(input,source)
const options={file,viewport,channel:bench?'chrome':undefined}
const edit=(id,field,value)=>({id,field,value})
const move=x=>edit('shutter','position',[x,1,1])
const color=edit('panel','color',0xffcc00)
const view={time:.6,pose:[0,0,1],selected:'panel'}
const host=await openSession(folder,options)
let revision=0
async function send(op,args={},expected=true) {
  const response=await host.request({op,revision,...args})
  assert.equal(response.ok,expected,JSON.stringify(response))
  assert.equal(response.revision,revision+Number(expected && !['status','query','close'].includes(op)),op)
  revision=response.revision
  return response
}
const preview=(...edits)=>send('preview',{edits})
const panel=async()=> (await send('query',{filter:{id:'panel',fields:['pixels','color','material','position']}})).rows[0]
function stats(samples,key) {
  const sorted=samples.map(row=>row[key]).sort((a,b)=>a-b)
  const nth=p=>sorted[Math.ceil(sorted.length*p)-1]
  return {median:(sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2,p95:nth(.95)}
}
async function benchmark(start) {
  await send('view',{view:large?{time:0,selected:'car_5050'}:view})
  const samples=[]
  for(let i=0;i<120;i++) {
    const row=await preview(large?edit('car_5050','position',[.1+i%9*.02,.25,0]):move(.2+i%9*.2))
    assert.equal(row.direct,true)
    assert.equal(row.path,'tracked')
    assert.equal(row.changed,1)
    assert(row.feedback && row.feedback_ms>=row.draw_ms)
    if(i>=20) samples.push({draw_ms:row.draw_ms,feedback_ms:row.feedback_ms})
  }
  const summary={cpu:cpus()[0].model,os:platform()+' '+release(),backend:start.backend,
    browser:host.page.context().browser().version(),viewport,fixture:scene,warmups:20,count:samples.length,
    draw_ms:stats(samples,'draw_ms'),feedback_ms:stats(samples,'feedback_ms')}
  writeFileSync(large?'out/session-tests/latency-large.json':'out/session-tests/latency.json',JSON.stringify({...summary,samples},null,2))
  console.log(summary)
}

async function verify(start) {
  assert.deepEqual(start.ids,['edge','far','panel','shutter'])
  assert.equal((await panel()).pixels,0)
  const partial=await send('view',{view})
  assert(partial.feedback.selected_pixels>0)
  const full=await preview(move(2))
  assert.equal(full.path,'tracked')
  assert.equal(full.changed,1)
  assert.equal(full.direct,true)
  const inspect=await send('query',{filter:{id:'shutter',fields:['position','bounds']}})
  assert.deepEqual(inspect.rows[0].position,[2,1,1])
  assert(Math.abs(inspect.rows[0].bounds.min[0]-1.4)<1e-5)
  await send('preview',{edits:[move(.5),edit('missing','position',[1,2,3])]},false)
  assert.equal((await panel()).pixels,full.feedback.selected_pixels)
  assert.equal(full.feedback.selected_pixels,partial.feedback.selected_pixels*2)
  const old=await panel()
  assert.equal((await send('preview',{edits:[color,edit('missing','scale',[1,1,1])]},false)).diagnostics[0].code,'node.not_found')
  await send('preview',{edits:[color,edit('panel','scale',[1,0,1])]},false)
  await send('preview',{edits:[move(NaN)]},false)
  await send('preview',{edits:[edit('','ambient',-1)]},false)
  assert.equal((await send('preview',{edits:[edit('panel','shape','sphere')]},false)).code,'session.rebuild_required')
  assert.deepEqual(await panel(),old)
  const next=await preview(color,edit('panel','material','unlit'),edit('','ambient',.5))
  assert.equal(next.path,'resources')
  assert.deepEqual(next.view,view)
  assert.equal((await panel()).color,color.value)
  assert.equal((await panel()).material,'unlit')
  assert.equal((await send('query')).lighting.ambient,.5)
  await send('undo')
  assert.deepEqual(await panel(),old)
  await send('rollback')
  assert.equal((await panel()).pixels,partial.feedback.selected_pixels)
  await send('undo',{},false)

  // Both edits start at the same revision. Only the first may publish.
  const both=await Promise.all([move(2),color].map(e=>host.request({op:'preview',revision,edits:[e]})))
  assert(both[0].ok && !both[1].ok && both[1].code==='session.stale')
  revision++
  assert.deepEqual(await panel(),old)
  await send('commit')
  const saved=JSON.parse(readFileSync(file,'utf8'))
  assert.equal(saved.revision,revision)
  assert.deepEqual(saved.edits,[move(2)])
  assert.equal(readFileSync(input,'utf8'),source)
  await preview(color)
  await send('rollback')
  assert.deepEqual(await panel(),old)
  await preview(edit('shutter','position',null))
  assert.equal((await panel()).pixels,partial.feedback.selected_pixels)
  await send('undo')
  assert.deepEqual(await panel(),old)

  const page=host.page
  await page.evaluate(()=>{
    const ext=document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context')
    window.restore=()=>ext.restoreContext()
    ext.loseContext()
  })
  await page.waitForFunction(()=>window.session.status().state==='lost')
  await send('preview',{edits:[color]},false)
  await page.evaluate(()=>window.restore())
  await page.waitForFunction(()=>window.session.status().state==='ready')
  assert.deepEqual(await panel(),old)

  // Rebuilding a source that no longer binds the committed edit must
  // leave the current browser page, selection and revision intact.
  writeFileSync(input,source.replace('id: "shutter"','id: "renamed"'))
  const rejected=await send('rebuild',{},false)
  assert.equal(rejected.diagnostics[0].code,'node.not_found')
  assert(!page.isClosed())
  assert.deepEqual(await panel(),old)
  writeFileSync(input,source+'\n// explicit source revision\n')
  assert((await send('status')).rebuild_required)
  assert.equal((await send('preview',{edits:[color]},false)).code,'session.rebuild_required')
  const rebuilt=await send('rebuild')
  assert.deepEqual(rebuilt.view,view)
  assert.deepEqual(await panel(),old)
  assert(page.isClosed())
  await send('commit')
  writeFileSync(file,readFileSync(file,'utf8')+'\n')
  assert.equal((await send('commit',{},false)).code,'session.conflict')
  const closed=await send('close')
  assert(Object.values(closed.resources).every(n=>n===0))
  const reopened=await openSession(folder,options)
  try {
    const s=await reopened.request({op:'status'})
    assert.equal(s.revision,revision)
    assert.deepEqual(s.view,view)
    const row=await reopened.request({op:'query',filter:{id:'panel',fields:['pixels']}})
    assert.equal(row.rows[0].pixels,old.pixels)
  } finally {await reopened.close()}

  // The direct path must never detach a child from its parent or a ball
  // from its authored support. Both changes move the dependent mesh by 1 m.
  for(const [example,id,value,dependent] of [
    ['nested','root',[1,1,-1],'box'],
    ['pedestal-fixed','pedestal',[0,1.5,0],'ball']
  ]) {
    const other=await openSession('examples/'+example,{viewport,file:join(folder,example+'.json')})
    try {
      const position=async()=>{
        const data=await other.request({op:'query',filter:{id:dependent,fields:['position']}})
        assert(data.ok,data.error)
        return data.rows[0].position
      }
      const before=await position()
      const moved=await other.request({op:'preview',revision:0,edits:[edit(id,'position',value)]})
      assert(moved.ok && !moved.direct)
      assert(Math.abs((await position())[1]-before[1]-1)<1e-5)
      assert((await other.request({op:'undo',revision:1})).ok)
      assert.deepEqual(await position(),before)
    } finally {await other.close()}
  }

  const raw=execFileSync(process.execPath,['tools/cli.mjs','session',folder,'--file',file,'--headless'],
    {input:'bad json\n{"op":"status"}\n{"op":"close"}\n',encoding:'utf8',timeout:60000,windowsHide:true})
  const events=raw.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  assert.deepEqual(events.map(e=>e.ok),[true,false,true,true])
  assert(events.every(e=>e.revision===revision))
  console.log('Session edits, queries, atomic failure, revision conflicts, history, context restoration, rebuild, CLI and reopen passed')
}

try {
  const start=await send('status')
  if(bench) await benchmark(start)
  else await verify(start)
} finally {await host.close()}
