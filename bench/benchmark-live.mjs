// Live transform benchmark. Optionally compare an earlier checkout by passing
// --before=path/to/its/web. Only serve sibling JS modules from that directory.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { serve } from '../tools/server.mjs'
import { buildRunner } from '../tools/runner.mjs'

const before = process.argv.find(a=>a.startsWith('--before='))?.slice(9)
const smoke = process.argv.includes('--quick')
const {server,url} = await serve(0,buildRunner('examples/still-life','report'),true)
let browser
try {
  browser = await chromium.launch(process.argv.includes('--software') ? {} : {channel:'chrome'})
  const page = await browser.newPage()
  if (before) await page.route('**/before/*.js',route=>{
    const name = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!/^[a-z0-9-]+\.js$/i.test(name)) return route.abort()
    return route.fulfill({path:resolve(before,name),contentType:'text/javascript'})
  })
  await page.goto(url+'?benchmark')
  const report = await page.evaluate(run,{baseline:!!before,smoke})
  report.browser = browser.version()
  mkdirSync('out',{recursive:true})
  const output = 'out/live-'+(smoke?'smoke':'benchmark')+'.json'
  writeFileSync(output, JSON.stringify(report,null,2)+'\n')
  console.log(output, report.backend, 'Three.js r'+report.threeRevision)
  console.table(report.results.flatMap(({name,paths})=>paths.map(p=>({
    scene:name,path:p.name,calls:p.calls,submit:p.submission_ms.median.toFixed(3),
    gpu:p.gpu_ms?.median.toFixed(4),sync:p.synchronized_ms.median.toFixed(3),
    p95:p.synchronized_ms.p95.toFixed(3)
  }))))
} finally { await browser?.close(); server.close() }

async function run({baseline,smoke}) {
  const T = await import('/three.module.js')
  const lib = await import('/world.js')
  const previous = baseline ? await import('/before/world.js') : null
  const {measure} = await import('/compare.js')
  const {loadWorld,readPixels,context,backend,rgb,shadersFor} = lib
  const width=640, height=480, samples=smoke?8:60, rounds=smoke?1:3, warmups=smoke?3:16
  const world = await loadWorld('/world.wasm')
  const targets = Array.from({length:3},()=>Object.assign(document.createElement('canvas'),{width,height}))
  const report={width,height,samples,rounds,warmups,threeRevision:T.REVISION,results:[]}

  function blood(api,base,tracked) {
    const draws=base.map(d=>({...d,matrix:d.matrix.slice()}))
    const r=api.makeRenderer(targets[tracked?0:2],{...world,dynamic:true,trackedTransforms:tracked},draws)
    return {name:tracked?'blood3d':'before',gl:r.gl,dispose:r.dispose,get calls(){return r.stats.calls},
      draw({camera,edits},ids=false) {
        for (let j=0;j<edits.length;j++) {
          const {i,matrix}=edits[j]
          if (tracked) r.setMatrix(i,matrix)
          else draws[i].matrix.set(matrix)
        }
        r.draw(camera,ids,true)
      }}
  }

  // Give Three.js one instanced draw per shape, grouping even non-adjacent
  // shapes. The fixtures avoid coplanar ties; verify all channels before timing.
  function three(base) {
    const canvas=targets[1], gl=context(canvas)
    const renderer=new T.WebGLRenderer({canvas,context:gl,alpha:false})
    renderer.setSize(width,height,false)
    renderer.sortObjects=false
    renderer.outputColorSpace=T.LinearSRGBColorSpace
    const camera=new T.PerspectiveCamera(), scene=new T.Scene()
    camera.matrixAutoUpdate=camera.matrixWorldAutoUpdate=false
    const light=world.scene.lighting
    const clear=new T.Color(...rgb(light.background))
    const idPass={value:false}
    const material=new T.RawShaderMaterial({
      glslVersion:T.GLSL3, ...shadersFor({instanced:true}), side:T.DoubleSide,
      uniforms:{ids:idPass,towardLight:{value:light.toward_light},
        intensity:{value:[light.ambient,light.directional]}}
    })
    const slots=[], groups=[]
    for (const shape of new Set(base.map(d=>d.shape))) {
      const {vertices,indices}=world.geometry.get(shape)
      const g=new T.InstancedBufferGeometry()
      const source=new T.InterleavedBuffer(vertices,6)
      g.setAttribute('position',new T.InterleavedBufferAttribute(source,3,0))
      g.setAttribute('normal',new T.InterleavedBufferAttribute(source,3,3))
      g.setIndex(new T.BufferAttribute(indices,1))
      const count=base.filter(d=>d.shape===shape).length
      const matrices=new T.InstancedInterleavedBuffer(new Float32Array(count*16),16)
      matrices.setUsage(T.DynamicDrawUsage)
      for (const [i,name] of ['basisX','basisY','basisZ','translation'].entries()) {
        g.setAttribute(name,new T.InterleavedBufferAttribute(matrices,4,i*4))
      }
      const paint=new Float32Array(count*4), codes=new Float32Array(count*3)
      const group={matrices,count,first:count,end:0}
      groups.push(group)
      let n=0
      for (const [i,d] of base.entries()) if(d.shape===shape) {
        matrices.array.set(d.matrix,16*n)
        paint.set(d.color,4*n)
        paint[4*n+3]=Number(d.unlit)
        codes.set(d.idColor,3*n)
        slots[i]={group,n:n++}
      }
      g.setAttribute('paint',new T.InstancedBufferAttribute(paint,4))
      g.setAttribute('identifier',new T.InstancedBufferAttribute(codes,3))
      g.instanceCount=count
      const mesh=new T.Mesh(g,material)
      mesh.frustumCulled=mesh.matrixAutoUpdate=mesh.matrixWorldAutoUpdate=false
      scene.add(mesh)
    }
    renderer.setClearColor(clear,1)
    return {name:'Three.js',gl,get calls(){return renderer.info.render.calls},
      draw({camera:c,edits},ids=false) {
        if(idPass.value!==ids) {
          idPass.value=ids
          renderer.setClearColor(ids?0:clear,1)
        }
        for (let j=0;j<edits.length;j++) {
          const {i,matrix}=edits[j], {group,n}=slots[i]
          group.matrices.array.set(matrix,n*16)
          group.first=Math.min(group.first,n)
          group.end=Math.max(group.end,n+1)
        }
        for (const group of groups) if(group.end) {
          const {matrices,first,end,count}=group
          if (end-first<count) matrices.addUpdateRange(first*16,(end-first)*16)
          matrices.needsUpdate=true
          group.first=count
          group.end=0
        }
        camera.matrixWorldInverse.fromArray(c.view)
        camera.matrixWorld.copy(camera.matrixWorldInverse).invert()
        camera.projectionMatrix.fromArray(c.projection)
        renderer.render(scene,camera)
      },
      dispose() {
        for(const mesh of scene.children) mesh.geometry.dispose()
        material.dispose()
        renderer.resetState()
        renderer.dispose()
      }}
  }

  for (const [name,side,alternate,changes] of [
    ['16 moving boxes',4,null,'all'],['256 alternating boxes/planes',16,'plane','all'],
    ['256 alternating boxes/spheres',16,'sphere','all'],['4096 moving boxes',64,null,'all'],
    ['4096 boxes, one edit',64,null,'one'],['4096 boxes, camera only',64,null,'none']
  ]) {
    const spacing=5/side
    const base=Array.from({length:side*side},(_,i)=>{
      const shape=alternate && i%2 ? alternate : 'box'
      const w=spacing*(shape==='sphere' ? .36 : .72), code=i+1
      const x=(i%side-(side-1)*.5)*spacing, z=(Math.floor(i/side)-(side-1)*.5)*spacing
      return {shape,id:String(code),code,idColor:rgb(code),color:rgb(i%2?0xff8259:0x65a5da),
        unlit:i%3===1,matrix:new Float32Array([w,0,0,0,0,w,0,0,0,0,w,0,x,.3,z,1])}
    })
    const frames=Array.from({length:samples},(_,n)=>{
      const ids=changes==='all'?base.keys():changes==='one'?[base.length/2]:[]
      const edits=Array.from(ids,i=>{
        const matrix=base[i].matrix.slice()
        matrix[13]+=.17*Math.sin(i*.23+n*.11)
        return {i,matrix}
      })
      return {edits,camera:world.camera(width/height,[.013*n,.1,1])}
    })
    const engines=[blood(lib,base,true),three(base)]
    if(previous) engines.push(blood(previous,base,false))
    try {
      report.backend??=backend(engines[0].gl)
      if(engines.some(e=>backend(e.gl)!==report.backend)) throw Error('GPU mismatch')
      let checks=0
      for(const n of [0,Math.floor(samples*.35),Math.floor(samples*.8)]) for(const ids of [false,true]) {
        const [ref,...others]=engines.map(e=>{e.draw(frames[n],ids);return readPixels(e.gl)})
        if(ids && !ref.some((v,i)=>i%4<3 && v)) throw Error('Blank ID pass')
        for(const [k,image] of others.entries()) {
          const diff=ref.findIndex((v,i)=>v!==image[i])
          if(diff!==-1) throw Error('Pixel mismatch '+[name,engines[k+1].name,n,ids,diff,ref[diff],image[diff]])
          checks++
        }
      }
      const runs=[]
      for(let i=0;i<rounds;i++) runs.push(await measure(engines,frames,warmups,i))
      const paths=engines.map((engine,i)=>{
        const path={name:engine.name,calls:engine.calls}
        for (const key of ['submission_ms','gpu_ms','synchronized_ms']) {
          if(runs.some(run=>!run[i][key])) { path[key]=null; continue }
          const values=runs.flatMap(run=>run[i][key].samples)
          const sorted=values.toSorted((a,b)=>a-b)
          path[key]={median:sorted[sorted.length>>1],p95:sorted[Math.ceil(.95*sorted.length)-1],samples:values}
        }
        return path
      })
      report.results.push({name,checks,paths})
    } finally {for(const engine of engines) engine.dispose()}
  }
  world.dispose()
  return report
}
