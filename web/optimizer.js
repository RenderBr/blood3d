import { backend, drawsFor, makeRenderer, poses, readPixels } from './world.js'
import { compileDraws } from './batches.js'
import { visibilityPlanes } from './visibility.js'
import { timer } from './timing.js'

// Every path consumes the same immutable Blood Scene snapshot. Filter after
// assigning the ID colors so removing an invisible row cannot renumber picks.
const budgetPaths = {
  original:'Default compatible instancing and exact color pass',
  lean:'Compatible instancing without the optional motion shader and LOD buffers',
  direct:'Direct draws with one shared mesh per shape, no instance buffers',
  pairs:'Batch adjacent alternating shape pairs into a single prototype',
  frustum:'Drop off-camera geometry at this fixed pose, then instance compatible runs',
  duplicates:'Remove repeated opaque surfaces with identical geometry, paint and transform',
  adaptive:'Use the motion shader variant with face culling and projected sphere LOD'
}

export function frameBudget(input) {
  const {frame_ms,fps,buffer_bytes,max_error=0,metric='sync',samples=20}=input
  const positive=x=>Number.isFinite(x) && x>0
  if(Object.keys(input).some(k=>!['frame_ms','fps','buffer_bytes','max_error','metric','samples'].includes(k)) ||
    (frame_ms!==undefined && !positive(frame_ms)) || (fps!==undefined && (!positive(fps) || !positive(1000/fps))) ||
    (frame_ms!==undefined && fps!==undefined) ||
    (buffer_bytes!==undefined && (!Number.isSafeInteger(buffer_bytes) || buffer_bytes<1)) ||
    (frame_ms===undefined && fps===undefined && buffer_bytes===undefined) ||
    !['sync','cpu','gpu'].includes(metric) ||
    !Number.isInteger(max_error) || max_error<0 || max_error>255 ||
    !Number.isInteger(samples) || samples<3 || samples>240) {
    throw Error('Use positive frame_ms or fps and/or buffer_bytes, metric sync/cpu/gpu, max_error 0–255 and 3–240 samples.')
  }
  return {frame_ms:fps ? 1000/fps : frame_ms,buffer_bytes,metric,max_error,samples}
}

function budgetVisible(world,draws,camera) {
  const boxes=world.scene.objects.filter(o=>o.shape!=='group').map(o=>o.bounds)
  const planes=new Float64Array(48), extent=[0,0,0]
  for(const b of boxes) if(b) for(let i=0;i<3;i++) extent[i]=Math.max(extent[i],Math.abs(b.min[i]),Math.abs(b.max[i]))
  if(!visibilityPlanes(planes,camera,extent)) return draws
  return draws.filter((_,i)=>{
    const b=boxes[i]
    if(!b) return true
    for(let p=0;p<48;p+=8) {
      let distance=planes[p+3]+planes[p+7]
      for(let j=0;j<3;j++) distance+=planes[p+j]*(planes[p+j]<0?b.min[j]:b.max[j])
      if(distance<0) return false
    }
    return true
  })
}

function budgetUnique(draws) {
  const seen=new Set()
  // LEQUAL gives the last coplanar draw the picking ID. Walk backwards,
  // then restore the authored order of all surviving draws.
  return draws.toReversed().filter(d=>{
    const key=[d.shape,d.unlit,...d.matrix,...d.color].join(',')
    if(seen.has(key)) return false
    seen.add(key)
    return true
  }).reverse()
}

function budgetBuild(canvas,world,camera,path) {
  if(!Object.hasOwn(budgetPaths,path)) throw Error('Unknown rendering strategy.')
  const all=drawsFor(world.scene)
  let draws=all
  if(path==='frustum') draws=budgetVisible(world,all,camera)
  if(path==='duplicates') draws=budgetUnique(all)
  if(draws===all || draws.length===all.length) {
    if(path==='duplicates') return {skip:'No repeated opaque surfaces.'}
    if(path==='frustum') return {skip:'All objects intersect this view.'}
  }
  const geometry=new Map(draws.map(d=>[d.shape,world.geometry.get(d.shape)]))
  const source={...world,geometry,fast:path==='original'||path==='adaptive'}
  // Keep the same solid-face culling rules for direct submissions. No draw
  // has an instance count on this path, so it uses the uniform shader.
  const plan=path==='direct'?{...source,instanced:true}:compileDraws(source,draws,path==='pairs')
  if(path==='pairs' && !plan.paired) return {skip:'No compatible alternating runs of at least eight draws.'}
  const renderer=makeRenderer(canvas,plan,draws)
  return {renderer,omitted:all.length-draws.length}
}

export function budgetCapture(renderer,camera,path) {
  if(!renderer.draw(camera,true,true)) throw Error('ID readback unavailable.')
  const ids=readPixels(renderer.gl)
  if(!renderer.draw(camera,false,path!=='adaptive')) throw Error('Color readback unavailable.')
  return {ids,color:readPixels(renderer.gl)}
}

export function budgetDifference(before,after) {
  let id_pixels=0,max_error=0,total=0
  for(let i=0;i<before.ids.length;i+=4) {
    if(before.ids[i]!==after.ids[i] || before.ids[i+1]!==after.ids[i+1] || before.ids[i+2]!==after.ids[i+2]) id_pixels++
    for(let c=i;c<i+3;c++) {
      const delta=Math.abs(before.color[c]-after.color[c])
      total+=delta
      max_error=Math.max(max_error,delta)
    }
  }
  return {id_pixels,max_error,mae:total*4/(3*before.ids.length)}
}

// A saved plan is a choice of renderer, never code or replacement geometry.
// Recheck on the actual adapter before using any measured alternative.
export function checkedRenderer(canvas,world,camera,path,maxError) {
  const baseline=budgetBuild(canvas,world,camera,'original').renderer
  if(path==='original') return baseline
  let renderer
  try {
    const reference=budgetCapture(baseline,camera,'original')
    const build=budgetBuild(canvas,world,camera,path)
    if(build.skip) throw Error(build.skip)
    renderer=build.renderer
    const diff=budgetDifference(reference,budgetCapture(renderer,camera,path))
    if(diff.id_pixels || diff.max_error>maxError) throw Error('Plan no longer matches this view. Remeasure or omit the plan.')
    return renderer
  } catch(error) {
    renderer?.dispose()
    throw error
  } finally { baseline.dispose() }
}

export function budgetSummary(rows,budget) {
  const worst=field=>rows.some(r=>!r[field]) ? null : Math.max(...rows.map(r=>r[field].p95))
  const summary={buffer_bytes:Math.max(...rows.map(r=>r.buffer_bytes)),
    cpu:worst('submission_ms'),gpu:worst('gpu_ms'),sync:worst('synchronized_ms'),
    max_error:Math.max(...rows.map(r=>r.max_error)),id_pixels:rows.reduce((n,r)=>n+r.id_pixels,0)}
  const reasons=[]
  if(summary.id_pixels) reasons.push('Picking IDs changed.')
  if(summary.max_error>budget.max_error) reasons.push('Image error exceeds the allowed channel difference.')
  if(summary.buffer_bytes>budget.buffer_bytes) reasons.push('Estimated buffer bytes exceed the memory budget.')
  if(budget.frame_ms!==undefined) {
    if(summary[budget.metric]===null) reasons.push('GPU timing unavailable or disjoint.')
    else if(summary[budget.metric]>budget.frame_ms) reasons.push('Worst-view p95 exceeds the frame budget.')
  }
  return {summary,reasons,status:reasons.length?'rejected':'eligible'}
}

export function selectBudgetPlan(candidates,budget) {
  const original=candidates.find(c=>c.path==='original')
  if(original.status==='eligible') return {path:'original',reason:'The original already meets all budgets.',met:true}
  const score=c=>budget.frame_ms===undefined ? c.summary.buffer_bytes : c.summary[budget.metric]
  const options=candidates.filter(c=>c.status==='eligible').sort((a,b)=>score(a)-score(b) || a.summary.buffer_bytes-b.summary.buffer_bytes)
  if(!options.length) return {path:'original',reason:'No verified candidate meets every budget.',met:false}
  return {path:options[0].path,reason:'Best eligible result across all requested views.',met:true}
}

export async function optimizeViews(canvas,world,input,views) {
  const budget=frameBudget(input)
  if(world.surface || world.commands || world.dynamic) throw Error('Use a resolved built-in scene before compiling batches.')
  if(!Array.isArray(views) || !views.length || views.length>64) throw Error('Supply 1–64 fixed views.')
  const started=performance.now()
  const candidates=Object.entries(budgetPaths).map(([path,description])=>({path,description,rows:[],reasons:[]}))
  let adapter
  for(const [index,view] of views.entries()) {
    const {width,height,pose,time}=view
    if(![width,height].every(x=>Number.isInteger(x)&&x>0&&x<=4096) || !Object.hasOwn(poses,pose) ||
      !Number.isFinite(Math.fround(time)) || time<0) throw Error('Invalid viewport, pose or time.')
    canvas.width=width
    canvas.height=height
    const active=world.sample?.(time)??world
    try {
      if(active.scene.diagnostics.length) throw Error('Resolve scene diagnostics before optimizing.')
      const camera=active.camera(width/height,poses[pose])
      let reference
      for(const candidate of candidates) {
        const {path,rows,reasons}=candidate
        const setup=performance.now()
        const {renderer,skip,omitted}=budgetBuild(canvas,active,camera,path)
        if(skip) { reasons.push('View '+index+'. '+skip);continue }
        try {
          const setup_ms=performance.now()-setup
          const gl=renderer.gl
          adapter??=backend(gl)
          const frame=budgetCapture(renderer,camera,path)
          reference??=frame
          if(path==='adaptive' && renderer.stats.path!=='fast') {
            reasons.push('View '+index+'. Fast shader declined these shapes or this camera.')
            continue
          }
          const quality=budgetDifference(reference,frame)
          const probe=timer({gl,draw:()=>renderer.draw(camera,false,path!=='adaptive')})
          for(let i=-3;i<budget.samples;i++) probe.sample(camera,i>=0)
          const timing=await probe.finish()
          rows.push({view:index,setup_ms,omitted,draws:renderer.stats.calls,triangles:renderer.stats.triangles,
            buffer_bytes:renderer.bufferBytes,...quality,...timing})
        } finally { renderer.dispose() }
      }
    } finally { if(active!==world) active.dispose() }
  }
  for(const c of candidates) {
    if(c.rows.length===views.length) Object.assign(c,budgetSummary(c.rows,budget))
    else c.status='skipped'
  }
  for(const [path,reason] of [['texture_compression','Built-in Scene has no texture inputs.'],['shadow_resolution','Built-in Scene has no shadow map.']]) {
    candidates.push({path,status:'skipped',reasons:[reason],rows:[]})
  }
  const choice=selectBudgetPlan(candidates,budget)
  const summary=path=>candidates.find(c=>c.path===path).summary
  return {budget,views,adapter,candidates,choice,before:summary('original'),after:summary(choice.path),
    warmups:3,evaluation_ms:performance.now()-started}
}
