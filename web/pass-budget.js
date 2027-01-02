import { makePassRenderer } from './passes.js'
import { backend } from './world.js'
import { timer } from './timing.js'
import { frameBudget, budgetCapture, budgetDifference, budgetSummary, selectBudgetPlan } from './optimizer.js'

// The portable pass descriptor is immutable. Count only the managed texture
// and shadow allocations. The caller can reserve bytes for other resources.
function variant(source,compress,resize) {
  const plan=structuredClone(source)
  const seen=new Map()
  let texture_bytes=0,shadow_bytes=0,textures=0,shadows=0
  const resized=new Set()
  for(const pass of plan.passes) {
    for(const {shadow} of pass.rig?.lights??[]) {
      if(!shadow) continue
      const size=shadow.size??512
      if(resize && size>1 && !resized.has(shadow)) {
        resized.add(shadow)
        shadow.size=Math.floor(size/2)
        shadows++
      }
      shadow_bytes+=4*(shadow.size??512)**2
    }
    for(const draw of pass.draws) for(const slot of ['color','normal','occlusion','metallic_roughness','emissive']) {
      const binding=draw.maps?.[slot], t=binding?.texture
      if(!t || t.target!=='2d' || t.images?.length || t.mipmaps || t.premultiply_alpha ||
        !['rgba8','rgba32f'].includes(t.format)) continue
      const floating=t.format==='rgba32f'
      const mono=slot==='occlusion'
      const format=compress && mono?'r8':compress && floating?'rgba8':t.format
      if(!seen.has(t)) seen.set(t,new Map())
      const formats=seen.get(t)
      if(formats.has(format)) {
        binding.texture=formats.get(format)
        continue
      }
      if(format!==t.format) {
        const data=new Uint8Array(t.width*t.height*(mono?1:4))
        for(let i=0;i<data.length;i++) {
          const x=t.data[mono?4*i:i]
          data[i]=floating?Math.round(Math.min(1,Math.max(0,x))*255):x
        }
        binding.texture={...t,format,data}
        textures++
      }
      formats.set(format,binding.texture)
      texture_bytes+=t.width*t.height*(format==='r8'?1:format==='rgba8'?4:16)
    }
  }
  return {plan,texture_bytes,shadow_bytes,textures,shadows}
}

// Profile the same independent snapshots. History and random sampling would
// make the order of draws part of the result, so exclude post chains here.
export async function optimizePassViews(canvas,source,input,views,{fixedBytes=0,lighting,loaded}={}) {
  const start=performance.now(), budget=frameBudget(input)
  if(source.post) throw Error('Profile deterministic passes without a post chain.')
  if(!Number.isSafeInteger(fixedBytes)||fixedBytes<0) throw Error('Expected a nonnegative fixed byte estimate.')
  if(!Array.isArray(views)||!views.length||views.length>64) throw Error('Supply 1–64 pass views.')
  const frozen=structuredClone(views)
  for(const {camera,width,height,time} of frozen) {
    if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=4096) ||
      ![camera?.projection,camera?.view].every(m=>m?.length===16 && Array.from(m).every(Number.isFinite)) ||
      !Number.isFinite(Math.fround(time))||time<0) throw Error('Expected two camera matrices, a viewport and a nonnegative time.')
  }
  const candidates=[],plans=new Map()
  let adapter
  for(const [path,compress,resize] of [['original',false,false],['texture_compression',true,false],
    ['shadow_resolution',false,true],['texture_and_shadow',true,true]]) {
    const {plan,texture_bytes,shadow_bytes,textures,shadows}=variant(source,compress,resize)
    const rows=[],reasons=[]
    if(compress&&!textures) reasons.push('No packable linear occlusion or floating-point 2D texture.')
    if(resize&&!shadows) reasons.push('No shadow map larger than one texel.')
    if(reasons.length) { candidates.push({path,status:'skipped',rows,reasons});continue }
    plans.set(path,plan)
    candidates.push({path,rows,textures,shadows,texture_bytes,shadow_bytes})
  }
  for(const [view,{width,height,time,camera}] of frozen.entries()) {
    canvas.width=width
    canvas.height=height
    let baseline
    for(const {path,rows,status,texture_bytes,shadow_bytes} of candidates) {
      if(status==='skipped') continue
      const plan=plans.get(path)
      const setup=performance.now()
      const renderer=makePassRenderer(canvas,plan,{lighting,loaded})
      try {
        const setup_ms=performance.now()-setup
        adapter??=backend(renderer.gl)
        renderer.time=time
        const frame=budgetCapture(renderer,camera,path)
        baseline??=frame
        const quality=budgetDifference(baseline,frame)
        const probe=timer(renderer)
        for(let i=-3;i<budget.samples;i++) probe.sample(camera,i>=0)
        rows.push({view,setup_ms,texture_bytes,shadow_bytes,buffer_bytes:fixedBytes+texture_bytes+shadow_bytes,
          ...quality,...await probe.finish()})
      } finally { renderer.dispose() }
    }
  }
  for(const c of candidates) if(c.status!=='skipped') Object.assign(c,budgetSummary(c.rows,budget))
  const choice=selectBudgetPlan(candidates,budget)
  const report={budget,adapter,views:frozen,candidates,choice,fixedBytes,warmups:3,
    before:candidates[0].summary,after:candidates.find(c=>c.path===choice.path).summary,
    evaluation_ms:performance.now()-start}
  return {report,plan:choice.path==='original'?source:plans.get(choice.path),original:source}
}
