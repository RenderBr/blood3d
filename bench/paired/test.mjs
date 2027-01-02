import assert from 'node:assert/strict'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { trial, limits } from './trial.mjs'
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs'
import { fixture, tasks, source, parse, times } from './fixtures.mjs'
import { grade, schedule, summarize, engines } from './grade.mjs'
import { launch, observe } from './observe.mjs'

function simulate(task,rows) {
  return (task==='animation'?times:[0]).map(t=>({t,foreground:5,
    calls:rows.filter((r,i)=>r.shape!==rows[i-1]?.shape).length,
    objects:rows.map(r=>({...r,position:[r.position[0]+t*r.speed,...r.position.slice(1)]}))}))
}
for(const task of tasks) for(const variant of [0,1,2]) for(const engine of engines) {
  const {start,target} = fixture(task,variant)
  const roundtrip = rows=>simulate(task,parse(engine,source(engine,rows)))
  const expected = roundtrip(target)
  assert(grade(task,variant,expected).pass)
  assert(!grade(task,variant,roundtrip(start)).pass)
  expected.at(-1).objects[0].color++
  assert.equal(grade(task,variant,expected).unintended.length,1)
  assert.throws(()=>parse(engine,source(engine,start)+'; run()'))
  assert.throws(()=>parse(engine,source(engine,[...start,start[0]])))
}
const plan = schedule(31,3)
assert.equal(new Set(plan.map(r=>r.id)).size,120)
assert.deepEqual(plan,schedule(31,3))
assert.notDeepEqual(plan,schedule(32,3))
const subset = plan.filter(r=>r.task==='match' && r.engine==='blood' && r.mode==='iterative')
const results = [{...subset[0],status:'pass',blind:'a',firstBuild:true,firstRenderMs:430},
  {...subset[1],status:'timeout',inputTokens:19,outputTokens:5}]
const row = reviews=>summarize(plan,results,reviews).find(r=>r.task==='match' && r.engine==='blood' && r.mode==='iterative')
assert.equal(row().trials,6)
assert.equal(row().completion,0)
assert.equal(row().reviewPending,1)
assert.equal(row({a:true}).completion,1)
assert.equal(row().missing,4)
assert.equal(row().timeout,1)
assert.equal(row().firstRenderMs.n,1)
assert.throws(()=>summarize(plan,[...results,results[0]]))

const sample = 'out/paired-controls/report-test'
mkdirSync(join(sample,'blind'),{recursive:true})
for(const [file,data] of [['manifest',{plan}],['trials',results],['blind/votes',{a:true}]])
  writeFileSync(join(sample,file+'.json'),JSON.stringify(data))
execFileSync(process.execPath,['bench/paired/run.mjs','--report',sample])
assert.deepEqual(JSON.parse(readFileSync(join(sample,'summary.json'))),summarize(plan,results,{a:true}))
assert.deepEqual(JSON.parse(readFileSync(join(sample,'match.json'))),results)

const dry = JSON.parse(execFileSync(process.execPath,['bench/paired/run.mjs'],{encoding:'utf8'}))
assert.equal(dry.trials,120)
assert.equal(dry.modelCalls,0)
assert.equal(dry.maxSubmissions,240)
const solve = async (overrides,mode='iterative')=>{
  const item = plan.find(r=>r.task==='edit' && r.mode===mode)
  const {start,target} = fixture(item.task,item.variant)
  let n=0
  return trial(null,'out/paired-controls/mock',item,null,async(dir,prompt,images)=>{
    if(n) {
      assert.match(prompt,/previous submission/)
      assert.equal(images.length,1)
    }
    assert(!prompt.includes('unintended'))
    return {calls:[],source:source(item.engine,n++?target:start),
      usage:{input_tokens:14,output_tokens:10},...overrides}
  },async(_,dir,engine,task,text)=>simulate(task,parse(engine,text)))
}
const repaired = await solve({})
assert.equal(repaired.status,'pass')
assert.equal(repaired.repairs,1)
assert.equal(repaired.inputTokens,28)
assert(repaired.firstBuild && repaired.firstRenderMs!=null)
assert.equal((await solve({},'one-shot')).status,'failed')
assert.equal((await solve({calls:['command']})).status,'invalid-response')
assert.equal((await solve({error:'timeout'})).status,'timeout')
assert.equal((await solve({usage:{input_tokens:limits.input+1,output_tokens:1}})).status,'token-limit')

// This is a test of both real adapters, with no agent invocation.
const browser = await launch()
const evaluation = process.argv.includes('--evaluation')
const controls = []
try {
  for(const variant of evaluation?[1,2]:[0]) for(const task of tasks) for(const kind of ['target','start']) {
    let reference
    for(const engine of engines) {
      const dir = join('out/paired-controls',String(variant),task,kind,engine)
      const frames = await observe(browser,dir,engine,task,source(engine,fixture(task,variant)[kind]))
      const verdict = grade(task,variant,frames)
      assert.equal(verdict.pass,kind==='target',dir)
      controls.push({variant,task,engine,kind,pass:verdict.pass,frames:frames.map(({t,calls,foreground})=>({t,calls,foreground}))})
      if(task==='optimize') assert.equal(frames[0].calls,kind==='target'?2:48)
      const counts = frames.map(f=>f.foreground)
      if(reference) counts.forEach((n,i)=>assert(Math.abs(n-reference[i])<=4,dir+' silhouette area'))
      reference = counts
      assert(readFileSync(join(dir,'0.png')).length>500)
    }
  }
} finally { await browser.close() }
writeFileSync(join('out/paired-controls',evaluation?'evaluation.json':'development.json'),JSON.stringify(controls,null,2)+'\n')
console.log('Paired engine controls passed for all five tasks. No model calls.')
