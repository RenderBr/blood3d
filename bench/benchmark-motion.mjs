// Compare the two public renderer modes on the same exact, animated meshes.
// Include applying the new matrices in the time. Keep pose generation outside it.
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'
import { buildRunner } from '../tools/runner.mjs'

const round = Number(process.argv.find(arg=>arg.startsWith('--round='))?.slice(8) ?? 0)
if (!Number.isSafeInteger(round) || round<0) throw Error('Expected a non-negative round')
const directOnly = process.argv.includes('--direct-only')
const {server,url} = await serve(0, buildRunner('examples/still-life','report'), true)
const browser = await chromium.launch(process.argv.includes('--software') ? {} : {channel:'chrome'})
try {
  const page = await browser.newPage()
  await page.goto(url+'?benchmark')
  const report = await page.evaluate(async ({directOnly,round}) => {
    const { loadWorld, makeRenderer, rgb, readPixels, backend } = await import('/world.js')
    const { measure } = await import('/compare.js')
    const width=640, height=480, samples=60, warmups=16
    const world = await loadWorld('/world.wasm')
    const results = []
    const report = { width, height, samples, warmups, round, results }
    const canvas = () => Object.assign(document.createElement('canvas'),{width,height})
    const targets = [canvas(),canvas()]
    for (const [side,changes] of [[4,'all'],[16,'all'],[32,'all'],[64,'all'],[64,'one']]) {
      const count = side*side
      const size = 5/side
      const base = Array.from({length:count}, (_,i) => {
        const x=(i%side-(side-1)/2)*size, z=(Math.floor(i/side)-(side-1)/2)*size
        const w=size*.75, code=i+1
        return {shape:'box',id:String(code),code,idColor:rgb(code),unlit:i%3===1,
          color:rgb((i%2)?0xff8259:0x65a5da),
          matrix:new Float32Array([w,0,0,0,0,w,0,0,0,0,w,0,x,.3,z,1])}
      })
      const frames=Array.from({length:samples},(_,n)=>{
        const ids=changes==='one'?[Math.floor(count/2)]:base.keys()
        const edits=Array.from(ids,i=>{
          const matrix=base[i].matrix.slice()
          matrix[13]+=.17*Math.sin(i*.23+n*.11)
          return {i,matrix}
        })
        return {edits,camera:world.camera(width/height,[n*.013,.1,1])}
      })
      const engines = (directOnly?[false]:[false,true]).map((dynamic,k)=>{
        const draws=base.map(d=>({...d,matrix:d.matrix.slice()}))
        const renderer=makeRenderer(targets[k],{...world, fast:false, dynamic},draws)
        return {gl:renderer.gl, renderer,
          draw({edits,camera},ids=false) {
            for (let j=0; j<edits.length; j++) {
              const {i,matrix}=edits[j]
              draws[i].matrix.set(matrix)
            }
            renderer.draw(camera,ids,true)
          }}
      })
      report.backend=backend(engines[0].gl)
      try {
        let checks=0
        for (const n of [0,19,47]) for (const ids of [false,true]) {
          const [a,b]=engines.map(e=>{e.draw(frames[n],ids); return readPixels(e.gl)})
          if (b) {
            if (!a.every((x,i)=>x===b[i])) throw Error('Pixel mismatch at '+[count,changes,n,ids])
            checks++
          }
        }
        if (!directOnly && engines[1].renderer.stats.calls!==1) throw Error('Missing dynamic batch')
        const timings=await measure(engines,frames,warmups,round)
        results.push({count,changes,checks,paths:timings.map((timing,i)=>({
          name:i?'dynamic':'direct', calls:engines[i].renderer.stats.calls, ...timing
        }))})
      } finally { for(const e of engines) e.renderer.dispose() }
    }
    // Separate from the render measurements. Time applying a complete Blood
    // report in which only the final transform changed, with no GPU submission.
    const box = world.scene.objects.find(o=>o.shape==='box')
    report.updates = []
    for (const count of [256,4096]) {
      const objects = Array.from({length:count},(_,i)=>({...box,world:box.world.slice(),id:String(i)}))
      const scene = {...world.scene,objects}
      const renderer = makeRenderer(targets[0],{...world,scene,fast:false})
      const iterations = 8192/count, times = []
      try {
        for (let trial=0; trial<50; trial++) {
          const start = performance.now()
          for (let i=0; i<iterations; i++) {
            objects[count-1].world[12] = trial*iterations+i+1
            if (renderer.updateTransforms(scene)!==1) throw Error('Unexpected transform count')
          }
          if (trial>=10) times.push((performance.now()-start)/iterations)
        }
        const sorted = times.toSorted((a,b)=>a-b)
        report.updates.push({count,iterations,median_ms:sorted[20],p95_ms:sorted[37],samples_ms:times})
      } finally { renderer.dispose() }
    }
    world.dispose()
    return report
  },{directOnly,round})
  report.browser=browser.version()
  const output='out/motion-'+(directOnly?'baseline':'benchmark')+(round?'-'+round:'')+'.json'
  writeFileSync(output,JSON.stringify(report,null,2)+'\n')
  console.log(report.backend,report.browser,output)
  console.table(report.updates.map(({count,median_ms,p95_ms})=>({count,median_ms,p95_ms})))
  console.table(report.results.flatMap(({count,changes,checks,paths})=>paths.map(p=>({
    count,changes,checks,mode:p.name,calls:p.calls,cpu:p.submission_ms.median.toFixed(3),
    gpu:p.gpu_ms?.median.toFixed(3),sync:p.synchronized_ms.median.toFixed(3),p95:p.synchronized_ms.p95.toFixed(3)
  }))))
} finally { await browser.close(); server.close() }
