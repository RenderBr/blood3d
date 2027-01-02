import { times, fixture, tasks } from './fixtures.mjs'

const close = (a,b) => a.length===b.length && a.every((x,i)=>Number.isFinite(x) && Math.abs(x-b[i])<=1e-4)
export function grade(task,variant,frames) {
  const {start,target} = fixture(task,variant)
  const schedule = task==='animation' ? times : [0]
  const changed = new Set(), failures = []
  for(const t of schedule) {
    const frame = frames.find(f=>f.t===t)
    if(!frame || !Number.isInteger(frame.foreground) || frame.foreground<=0 ||
        !Number.isInteger(frame.calls) || frame.calls<1) {
      failures.push({t,error:'Missing or invalid frame'})
      continue
    }
    const observed = new Map(frame.objects.map(o=>[o.id,o]))
    const required = new Map(target.map(o=>[o.id,o]))
    if(observed.size!==frame.objects.length) failures.push({t,error:'Duplicate ID'})
    for(const id of observed.keys()) if(!required.has(id)) {
      changed.add(id)
      failures.push({t,id,error:'Extra object'})
    }
    for(const [id,want] of required) {
      const actual = observed.get(id)
      const [x,y,z] = want.position
      const fields = {
        position:actual && close(actual.position,[x+want.speed*t,y,z]),
        size:actual && close(actual.size,want.size),
        color:actual?.color===want.color,
        shape:actual?.shape===want.shape
      }
      const prior = start.find(o=>o.id===id)
      for(const field of Object.keys(fields)) if(!fields[field]) {
        failures.push({t,id,field})
        if(prior && (!actual || (JSON.stringify(prior[field])===JSON.stringify(want[field]) &&
          (field!=='position' || prior.speed===want.speed)))) changed.add(id)
      }
    }
    if(task==='optimize' && frame.calls>2) failures.push({t,error:'Over draw budget',calls:frame.calls})
  }
  if(frames.length!==schedule.length) failures.push({error:'Unexpected frame count'})
  return {pass:failures.length===0,unintended:[...changed],failures}
}

export const modes = ['one-shot','iterative']
export const engines = ['blood','three']
export function schedule(seed,repeats) {
  const rows = []
  for(const task of tasks) for(const variant of [1,2]) for(const engine of engines)
    for(const mode of modes) for(let attempt=1;attempt<=repeats;attempt++)
      rows.push({task,variant,engine,mode,attempt,id:[task,variant,engine,mode,attempt].join('-')})
  for(let n=rows.length;n>1;n--) {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    const j=Math.floor(n*seed/2**32)
    ;[rows[n-1],rows[j]]=[rows[j],rows[n-1]]
  }
  return rows
}

function distribution(values) {
  const v = values.filter(Number.isFinite).sort((a,b)=>a-b)
  if(!v.length) return {n:0}
  const mean = v.reduce((a,b)=>a+b,0)/v.length
  const median = (v[Math.floor((v.length-1)/2)]+v[Math.floor(v.length/2)])/2
  return {n:v.length,mean,median,min:v[0],max:v.at(-1),sd:Math.sqrt(v.reduce((s,x)=>s+(x-mean)**2,0)/v.length)}
}

export function summarize(plan,raw,reviews={}) {
  const rows = new Map(plan.map(r=>[r.id,{...r,status:'missing'}]))
  const seen = new Set()
  for(const r of raw) {
    if(seen.has(r.id) || !rows.has(r.id)) throw Error('Duplicate or unknown trial')
    seen.add(r.id)
    rows.set(r.id,{...r, ...rows.get(r.id),status:r.status,
      visual:r.blind ? reviews[r.blind]??null : null})
  }
  const groups = []
  for(const task of [...tasks,'total']) for(const mode of modes) for(const engine of engines) {
    const set = [...rows.values()].filter(r=>r.engine===engine && r.mode===mode && (task==='total'||r.task===task))
    const count = fn=>set.filter(fn).length
    groups.push({task,mode,engine,trials:set.length,missing:count(r=>r.status==='missing'),
      timeout:count(r=>r.status==='timeout'),firstBuild:count(r=>r.firstBuild),
      validRender:count(r=>r.firstRenderMs!=null),automatic:count(r=>r.status==='pass'),
      completion:count(r=>r.status==='pass' && (r.task!=='match' || r.visual===true)),
      reviewPending:count(r=>r.blind && r.visual==null),visualAccepted:count(r=>r.visual===true),
      visualEligible:count(r=>r.task==='match'),
      ...Object.fromEntries(['firstRenderMs','inputTokens','outputTokens','repairs','unintendedCount'].map(key=>
        [key,distribution(set.map(r=>r[key]))]))})
  }
  return groups
}
