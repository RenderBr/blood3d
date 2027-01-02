import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, source, view, times } from './fixtures.mjs'
import { schedule, summarize } from './grade.mjs'
import { limits, trial } from './trial.mjs'
import { browserFlags, launch, observe } from './observe.mjs'

const json = path=>JSON.parse(readFileSync(path,'utf8'))
const save = (path,value)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n')
const command = (name,...args)=>execFileSync(name,args,{encoding:'utf8',windowsHide:true}).trim()
const [mode='--dry-run',arg,...extra] = process.argv.slice(2)
const version = {node:'v24.1.0',blood:'0.0.30',three:'0.188.0',playwright:'1.66.1',chromium:'161.0.8219.4',codex:'codex-cli 0.172.0'}
const seed = 3701, repeats = 3
const plan = schedule(seed,repeats)

function snapshot() {
  const files = ['package.blood','package.lock','package-lock.json','tools/runner.mjs','tools/geometry.blood',
    'tools/wasm.blood','tools/sample.blood','bench/agents/agent.mjs']
  for(const dir of ['src','web','bench/paired']) for(const file of readdirSync(dir).sort())
    if(/\.(m?js|blood)$/.test(file)) files.push(dir+'/'+file)
  const hash = createHash('sha256')
  for(const file of files) hash.update(file+'\0').update(readFileSync(file,'utf8').replaceAll('\r\n','\n'))
  return hash.digest('hex')
}

function report(root) {
  const {plan} = json(join(root,'manifest.json'))
  const raw = json(join(root,'trials.json'))
  const reviews = json(join(root,'blind','votes.json'))
  for(const [key,value] of Object.entries(reviews))
    if(!raw.some(r=>r.blind===key) || (value!==null && typeof value!=='boolean')) throw Error('Invalid blind vote')
  const groups = summarize(plan,raw,reviews)
  save(join(root,'summary.json'),groups)
  for(const task of new Set(plan.map(r=>r.task)))
    save(join(root,task+'.json'),raw.filter(r=>r.task===task))
  console.table(groups.map(({task,mode,engine,trials,completion,firstBuild,reviewPending,timeout,missing})=>
    ({task,mode,engine,trials,completion,firstBuild,reviewPending,timeout,missing})))
}

async function live() {
  const revision = command('git','rev-parse','HEAD')
  if(command('git','status','--porcelain')) throw Error('Use a clean checkout to pin the Blood3D source')
  const browser = await launch()
  try {
    const actual={node:process.version,blood:command('blood','--version').split(' ')[1],
      three:json('node_modules/three/package.json').version,playwright:json('node_modules/playwright/package.json').version,
      chromium:browser.version(),codex:command('codex','--version')}
    for(const [key,pin] of Object.entries(version)) if(actual[key]!==pin) throw Error('Required '+key+' '+pin)
    const root = join('out','paired',new Date().toISOString().replace(/[:.]/g,'-'))
    const blind = join(root,'blind')
    mkdirSync(blind,{recursive:true})
    const digest = snapshot()
    save(join(root,'manifest.json'),{schema:1,revision,digest,version,platform:process.platform,arch:process.arch,
      browserFlags,view,times,limits,seed,repeats,plan})
    const refs = {}
    for(const n of [1,2]) {
      const dir = join(root,'references',String(n))
      await observe(browser,dir,'three','match',source('three',fixture('match',n).target))
      refs[n]=join(dir,'0.png')
    }
    const raw = [], votes = {}
    console.log('Saving trial records under '+root)
    for(const item of plan) {
      if(snapshot()!==digest) throw Error('Checkout changed during the run')
      const reference = item.task==='match'?refs[item.variant]:null
      const r = await trial(browser,root,item,reference)
      if(reference && r.render && ['pass','failed'].includes(r.status)) {
        r.blind=randomUUID()
        copyFileSync(reference,join(blind,r.blind+'-target.png'))
        copyFileSync(join(root,item.id,String(r.render),'0.png'),join(blind,r.blind+'-candidate.png'))
        votes[r.blind]=null
      }
      raw.push(r)
      save(join(root,'trials.json'),raw)
      save(join(blind,'votes.json'),Object.fromEntries(Object.entries(votes).sort()))
      save(join(root,'summary.json'),summarize(plan,raw))
      console.log(raw.length+'/'+plan.length,item.id,r.status)
    }
    report(root)
  } finally {await browser.close()}
}

if(mode==='--dry-run' && !arg) {
  const calls = plan.reduce((n,r)=>n+limits.submissions[r.mode],0)
  const input = Number(process.env.PAIRED_INPUT_USD??2), output = Number(process.env.PAIRED_OUTPUT_USD??10)
  if(![input,output].every(x=>Number.isFinite(x) && x>=0)) throw Error('Invalid rates')
  const usd=(i,o)=>Number(((i*input+o*output)/1e6).toFixed(2))
  console.log(JSON.stringify({dryRun:true,modelCalls:0,trials:plan.length,maxSubmissions:calls,seed,repeats,version,limits,
    estimate:{exampleUSDPerMillion:{input,output},assumedTokensPerSubmission:{input:12000,output:2000},
      allSubmissionsUSD:usd(calls*12000,calls*2000),atTrialBudgetsUSD:usd(plan.length*limits.input,plan.length*limits.output),
      note:'Illustrative rates only. Usage limits are checked after each response. This is not a billing cap.'}},null,2))
} else if(mode==='--report' && arg && !extra.length) report(arg)
else if(mode==='--live' && !arg) await live()
else throw Error('Use --dry-run, --report RUN_DIRECTORY or --live')
