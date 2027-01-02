import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {chromium} from 'playwright'
import {openScene,renderOptions} from './render.mjs'
import {nativeReport} from './runner.mjs'
import {runAssertions} from './assertions.mjs'
import {frameBudget} from '../web/optimizer.js'

const digest=data=>createHash('sha256').update(data).digest('hex')
const source=folder=>digest(readFileSync(join(folder,'scene.blood')))
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const kind='blood3d.optimization'
function requirePlan(ok,hint) {
  if(!ok) throw Object.assign(Error(hint),{code:'optimizer.invalid'})
}

function captureViews({poses=['home'],times=[0],sizes=['640x480']}) {
  const views=[]
  for(const pose of poses) for(const time of times) for(const size of sizes) {
    const opts=renderOptions(['--pose',pose,'--size',size,'--time',String(time)])
    requirePlan(opts && Number.isFinite(time),'Use valid camera poses, sizes and nonnegative times.')
    views.push({pose,time,width:opts.width,height:opts.height})
    requirePlan(views.length<=64,'Use at most 64 fixed views.')
  }
  requirePlan(views.length,'Supply at least one camera, time and viewport.')
  return views
}

export async function optimize(folder,{budget,checks,poses,times,sizes,chrome=false}) {
  const start=performance.now()
  frameBudget(budget)
  const revision=source(folder)
  const views=captureViews({poses,times,sizes})
  const validation=checks ? await runAssertions(folder,checks) : nativeReport(folder)
  const {diagnostics,measurements,assertions=[]}=validation
  const report={schema_version:1,kind,revision,diagnostics,measurements,assertions,ok:false}
  if(diagnostics.length) return report
  // Include assertion poses even when the caller supplied different profiling
  // views. Equality of every ID pixel preserves coverage and visibility. The
  // isolated-target pass and all bounds checks use unchanged source geometry.
  if(checks) for(const view of captureViews(checks)) {
    if(!views.some(v=>sameView(v,view))) views.push(view)
  }
  requirePlan(views.length<=64,'Reduce the combined set of assertion and profiling views to 64.')
  const browser=await chromium.launch(chrome?{channel:'chrome'}:{})
  try {
    const session=await openScene(browser,folder,false,true)
    try {
      const data=await session.page.evaluate(args=>window.optimizeScene(args),{budget,views})
      requirePlan(revision===source(folder),'Source changed during profiling. Run again.')
      const plan={kind,schema_version:1,revision,path:data.choice.path,views,max_error:data.budget.max_error}
      const checksum=digest(JSON.stringify(plan))
      return {...report,ok:true,optimization:{...data,plan:{...plan,checksum},browser:browser.version(),
        total_ms:performance.now()-start}}
    } finally {await session.close()}
  } finally {await browser.close()}
}

function sameView(a,b) {
  return a.pose===b.pose && a.time===b.time && a.width===b.width && a.height===b.height
}

export function loadPlan(folder,path,view) {
  const report=read(path)
  requirePlan(report?.ok && report.kind===kind && report.optimization?.plan,'Use a successful optimization report.')
  const {checksum,...plan}=report.optimization.plan
  requirePlan(checksum===digest(JSON.stringify(plan)) && plan.kind===kind && plan.schema_version===1 &&
    plan.revision===source(folder),'Plan or source changed. Run optimize again.')
  requirePlan(plan.views.some(v=>sameView(v,view)),'This pose, viewport or time was not measured. Omit the plan or run optimize again.')
  return {path:plan.path,max_error:plan.max_error}
}

export async function optimizeCommand(folder,args) {
  const options={budget:{}}
  const seen=new Set()
  let out
  const repeated={'--pose':'poses','--size':'sizes','--time':'times'}
  for(let i=0;i<args.length;i++) {
    const flag=args[i]
    requirePlan(!seen.has(flag) || Object.hasOwn(repeated,flag),'Repeated '+flag)
    seen.add(flag)
    if(flag==='--chrome') {options.chrome=true;continue}
    const value=args[++i]
    requirePlan(value?.trim() && !value.startsWith('--'),'Missing value for '+flag)
    if(Object.hasOwn(repeated,flag)) (options[repeated[flag]]??=[]).push(flag==='--time'?Number(value):value)
    else if(flag==='--assert') options.checks=read(value)
    else if(flag==='--out') {requirePlan(value.endsWith('.json'),'Use a new .json output file.');out=value}
    else if(flag==='--metric') options.budget.metric=value
    else if(['--frame-ms','--fps','--buffer-bytes','--max-error','--samples'].includes(flag)) {
      options.budget[flag.slice(2).replaceAll('-','_')]=Number(value)
    } else requirePlan(false,'Unknown optimizer option '+flag)
  }
  const report=await optimize(folder,options)
  if(out && report.ok) {
    mkdirSync(dirname(out),{recursive:true})
    writeFileSync(out,JSON.stringify(report)+'\n',{flag:'wx'})
    report.plan_file=out
  }
  return report
}
