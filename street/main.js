import { loadWorld, readPixels } from '../world.js'
import { renderPaths, measure, compare } from '../compare.js'
import { REVISION } from '../three.module.js'
import { shot, period } from './motion.js'
import { compileVisibility } from './lod.js'
import { film } from './film.js'
import { streetGeometry } from './city.js'
import { makeSurface } from './surface.js'

export async function setup(width=768,height=1024,baselines=false,adaptive=false){
  const world=await loadWorld('/blood3d/street/world.wasm')
  if(world.scene.diagnostics.length) throw Error(JSON.stringify(world.scene.diagnostics))
  const {geometry,draws,ground}=streetGeometry(world.scene)
  world.geometry=geometry
  world.surface=makeSurface(geometry,world.scene.lighting)
  const {engines,canvases,info:batch,check}=renderPaths(world,draws,width,height,baselines,film,adaptive ? compileVisibility : null)
  // Compiled and adaptive plans retain their own geometry for context
  // restoration. Only the unbatched benchmark still needs the source map.
  if (!baselines || adaptive) geometry.clear()
  const fullEngine=engines.find(engine=>engine.fullVisibility)
  const {count:depthCount,...depthInfo}=engines[0].depthPrepass ?? {}
  const info={...batch,depthPrepass:depthCount ? depthInfo : undefined,shadowFormat:'RG8',fullVisibility:!!fullEngine,vertexPacking:engines[0].vertexPacking,
    duration:period,width,height,threeRevision:REVISION,blood:'0.0.30',filmPasses:1,
    vehicles:1+world.scene.objects.filter(o=>/^(park-|traffic-|crossing)/.test(o.id)).length,
    trees:world.scene.objects.filter(o=>o.id.startsWith('tree-')).length,
    buildings:world.scene.objects.filter(o=>o.id.startsWith('house-')).length,nodes:world.scene.objects.length}
  const frame=(t=0)=>shot(world,width/height,t,ground)
  const track=frame
  function pair(c){
    const {pixels:a,checks,quality}=check(c)
    if(quality && (quality.mae>3 || quality.over10>.13 || (quality.psnr!==null && quality.psnr<28)))
      throw Error('Street detail error outside budget at '+c.seconds+' s '+JSON.stringify(quality))
    let low=255,high=0
    for(let i=0;i<a.length;i+=36){low=Math.min(low,a[i]);high=Math.max(high,a[i])}
    if(high-low<115)throw Error('Blank or low contrast frame')
    return {...checks.three,checks,quality}
  }
  function capture(c){
    const comparison=pair(c)
    const images=canvases.slice(0,adaptive && baselines ? 4 : 2).map(canvas=>canvas.toDataURL())
    return {images,comparison,info,camera:{eye:[...c.eye],view:[...c.view],projection:[...c.projection]}}
  }
  function close(){for(const engine of engines)engine.dispose();world.dispose()}
  async function run({rounds=3,samples=40,warmups=10}={},progress=()=>{}) {
    const times=adaptive && baselines ? [0,5.9,8,12.6,18,23,32,40,48,54,64,72,81,88,94] : [0,8,23,48,81]
    const comparisons=times.map(t=>{
      const c=track(t)
      const result={t,...pair(c)}
      if(adaptive && baselines) {
        // Isolate culling mistakes from intentional LOD changes. Geometry
        // stays at the original level for this extra untimed check.
        engines[0].draw({...c,cullOnly:true})
        result.cullOnly=compare(readPixels(engines[0].gl),readPixels(engines[2].gl),world.scene.lighting.background)
      }
      return result
    })
    const path=Array.from({length:samples},(_,i)=>track(period*i/samples))
    const frameStats=adaptive || engines[0].fullVisibility ? path.map(frame=>{
      const {ranges,triangles,levels,culled,hiddenBranches,variantBegin,variantEnd}=engines[0].selectRanges(frame,height)
      let specializedTriangles=0
      if(variantEnd) for(let i=variantBegin;i<variantEnd;i++) specializedTriangles+=ranges[i].count/3
      return {t:frame.seconds,draws:ranges.length,triangles,specializedTriangles,
        depthTriangles:depthCount?.(ranges),levels,culled,hiddenBranches}
    }) : undefined
    if (frameStats) {
      const stats=key=>{
        const sorted=frameStats.map(row=>row[key]).sort((a,b)=>a-b)
        return {min:sorted[0],median:sorted[Math.floor(sorted.length/2)],max:sorted.at(-1)}
      }
      info.visible={triangles:stats('triangles'),specializedTriangles:stats('specializedTriangles'),
        depthTriangles:info.depthPrepass ? stats('depthTriangles') : undefined,draws:stats('draws'),culled:stats('culled'),
        hiddenBranches:adaptive ? stats('hiddenBranches') : undefined,multiDraw:engines[0].stats.multiDraw}
    }
    const results=[]
    for(let run=0;run<rounds;run++){
      results.push(await measure(engines,path,warmups,run,fraction=>progress((run+fraction)/rounds)))
    }
    const summary=results[0].map((_,index)=>{
      const data={}
      for(const key of ['submission_ms','synchronized_ms','gpu_ms']){
        const rows=results.map(r=>r[index][key])
        if(rows.some(row=>!row)){data[key]=null;continue}
        const values=rows.flatMap(row=>row.samples).sort((a,b)=>a-b)
        data[key]={median:values[Math.floor(values.length/2)],p95:values[Math.ceil(values.length*.95)-1],
          runs:rows.map(row=>row.median)}
      }
      return data
    })
    return {info,rounds,samples,warmups,comparisons,results,frameStats,
      ...Object.fromEntries(info.paths.map((name,i)=>[name,summary[i]])),
      userAgent:navigator.userAgent,isolated:crossOriginIsolated}
  }
  return {info,frame,track,engines,canvases,pair,capture,run,close}
}
