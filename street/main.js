import { loadWorld, makeRenderer, readPixels, backend } from '../world.js'
import { reference } from '../three-view.js'
import { compare, timer } from '../compare.js'
import { REVISION } from '../three.module.js'
import { shot, period } from './motion.js'
import { film } from './film.js'
import { streetGeometry } from './city.js'
import { makeSurface } from './surface.js'

export async function setup(width=768,height=1024){
  const world=await loadWorld('/blood-web3d/street/world.wasm')
  if(world.scene.diagnostics.length) throw Error(JSON.stringify(world.scene.diagnostics))
  const {geometry,draws,ground}=streetGeometry(world.scene)
  world.geometry=geometry
  world.surface=makeSurface(geometry,world.scene.lighting)
  const canvases=[0,1].map(()=>Object.assign(document.createElement('canvas'),{width,height}))
  const engines=[makeRenderer(canvases[0],world,draws),reference(canvases[1],world,draws)].map(film)
  const triangles=[...geometry.values()].reduce((n,g)=>n+g.indices.length/3,0)
  const info={duration:period,width,height,threeRevision:REVISION,blood:'0.0.30',filmPasses:1,
    vehicles:1+world.scene.objects.filter(o=>/^(park-|traffic-|crossing)/.test(o.id)).length,
    trees:world.scene.objects.filter(o=>o.id.startsWith('tree-')).length,
    buildings:world.scene.objects.filter(o=>o.id.startsWith('house-')).length,backend:backend(engines[0].gl),nodes:world.scene.objects.length,draws:draws.length,triangles}
  if(info.backend!==backend(engines[1].gl)) throw Error('Graphics backends differ')
  const frame=(t=0)=>shot(world,width/height,t,ground)
  const track=frame
  function pair(c){
    for(const engine of engines)engine.draw(c)
    if(engines[1].stats.triangles!==triangles||engines[1].stats.calls!==draws.length)throw Error('Workload mismatch')
    const a=readPixels(engines[0].gl),b=readPixels(engines[1].gl)
    let low=255,high=0
    for(let i=0;i<a.length;i+=36){low=Math.min(low,a[i]);high=Math.max(high,a[i])}
    if(high-low<115)throw Error('Blank or low contrast frame')
    return compare(a,b,world.scene.lighting.background)
  }
  function capture(c){
    const comparison=pair(c)
    const images=canvases.map(canvas=>canvas.toDataURL())
    return {images,comparison,info,camera:{eye:[...c.eye],view:[...c.view],projection:[...c.projection]}}
  }
  function close(){for(const engine of engines)engine.dispose();world.dispose()}
  async function run({rounds=3,samples=40,warmups=10}={},progress=()=>{}) {
    const comparisons=[0,8,23,48,81].map(t=>({t,...pair(track(t))}))
    const path=Array.from({length:samples},(_,i)=>track(period*i/samples))
    const results=[]
    for(let run=0;run<rounds;run++){
      const timers=engines.map(timer)
      for(let i=-warmups;i<samples;i++){
        const c=path[(i+samples)%samples],k=(i+run+warmups)%2
        timers[k].sample(c,i>=0)
        timers[1-k].sample(c,i>=0)
        if(i%4===0){
          progress((run*(samples+warmups)+warmups+i+1)/(rounds*(samples+warmups)))
          await new Promise(resolve=>setTimeout(resolve,0))
        }
      }
      results.push(await Promise.all(timers.map(t=>t.finish())))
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
    return {info,rounds,samples,warmups,comparisons,blood:summary[0],three:summary[1],results,
      userAgent:navigator.userAgent,isolated:crossOriginIsolated}
  }
  return {info,frame,track,engines,canvases,pair,capture,run,close}
}
