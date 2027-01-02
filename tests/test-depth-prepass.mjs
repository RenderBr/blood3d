import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'

// Test with synthetic indexed geometry so no demo, benchmark or Wasm build
// can accidentally be required by the shared renderer optimization.
const {server,url} = await serve(0)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route(url, route => route.fulfill({contentType:'text/html',body:'<!doctype html><title>Depth</title>'}))
  await page.goto(url)
  const result = await page.evaluate(async () => {
    const {context,makeRenderer,readPixels} = await import('/world.js')
    const {resourceCounts} = await import('/resources.js')
    const {compileDraws} = await import('/batches.js')
    const check = (ok,label) => { if (!ok) throw Error(label) }
    const same = (a,b) => a.length===b.length && a.every((v,i)=>v===b[i])
    const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1])
    const frame = {view:identity,projection:identity,eye:[0,0,0],shift:0}
    const red=[1,0,0], blue=[0,0,1], green=[0,1,0], yellow=[1,1,0]
    const vertices=[]
    // First three triangles have area exactly 0.5. The third ties the first
    // in depth. The last, nearest one has area 0.125 and must be color-only.
    function triangle(z,tint,r=.5) {
      for (const [x,y] of [[-r,-r],[r,-r],[0,r]]) vertices.push(x,y,z,...tint)
    }
    triangle(-.5,red)
    triangle(.25,blue)
    triangle(-.5,green)
    triangle(-.75,yellow,.25)
    const mesh = {
      vertices:new Float32Array(vertices),
      indices:Uint16Array.from({length:12},(_,i)=>i)
    }
    const lighting={toward_light:[0,1,0],ambient:1,directional:0,background:0}
    const draws=[{shape:'test',matrix:identity,unlit:true,color:red,idColor:blue}]
    const surface={
      mergeable:true, stride:6, attributes:[['position',0,3],['paint',3,3]],
      vertexShader:`precision highp float;
        in vec3 position, paint;
        uniform mat4 viewMatrix, projectionMatrix;
        uniform float shift;
        out vec3 color;
        void main(){
          color=paint;
          gl_Position=projectionMatrix*viewMatrix*vec4(position+vec3(shift,0.,0.),1.);
        }`,
      fragmentShader:`precision highp float;
        in vec3 color;
        out vec4 pixel;
        void main(){ pixel=vec4(color,1.); }`,
      bind(gl,program){
        const shift=gl.getUniformLocation(program,'shift')
        return {update(c){ gl.uniform1f(shift,c.shift) }}
      }
    }
    const world={geometry:new Map([['test',mesh]]),scene:{lighting}}
    function selectRanges({ranges}) {
      return {ranges,triangles:ranges.reduce((n,r)=>n+r.count/3,0)}
    }
    const table = [
      // [ordered vertex starts, included prepass triangles, center color]
      [[0,3],2,red], [[3],1,blue], [[0,6],2,green], [[6,0],2,red],
      [[0,6,9],2,yellow], [[9],0,yellow], [[],0,[0,0,0]]
    ]
    let frames=0
    for (const fallback of [false,true]) {
      const canvas=Object.assign(document.createElement('canvas'),{width:96,height:96})
      const gl=context(canvas)
      const extension=gl.getExtension.bind(gl)
      if(fallback)gl.getExtension=name=>name==='WEBGL_multi_draw'?null:extension(name)
      const renderer=(minArea,opts={})=>{
        const variant={...surface,...opts.surface}
        if (minArea!==undefined) variant.depthPrepass={minArea,...opts.priority}
        const input={...world,surface:variant}
        const plan=opts.raw ? input : compileDraws(input,draws)
        if(!opts.whole)plan.selectRanges=selectRanges
        return makeRenderer(canvas,plan,draws)
      }
      // The dedicated program must split one visible span without
      // changing the last winner of any equal-depth fragment.
      const pieces=new Map([0,1,2,3].map(i=>[i,{
        vertices:mesh.vertices.slice(i*18,i*18+18),indices:new Uint16Array([0,1,2])
      }]))
      const list=[0,1,2,3].map(shape=>({...draws[0],shape}))
      const custom={...surface,depthPrepass:{minArea:.5},visibility:({shape})=>({
        mesh:pieces.get(shape),padding:.3,specialize:shape===1 || shape===2
      }),vertexShader:surface.vertexShader.replace('color=paint;',`
        #ifdef BLOOD3D_SPECIALIZED
          color=vec3(0.,paint.y,paint.z);
        #else
          color=paint;
        #endif
      `)}
      const scene=makeRenderer(canvas,compileDraws({...world,geometry:pieces,surface:custom},list),list)
      for(const shift of [0,-.2,.15]){
        const c={...frame,shift}
        scene.draw(c,false,true)
        const reference=readPixels(gl)
        scene.draw(c)
        const useVariant=!!gl.getExtension('WEBGL_multi_draw')
        check(scene.stats.specialized===useVariant,'Unexpected shader variant')
        check(scene.stats.submissions===(useVariant ? 3 : 1),'Incorrect shader switch count')
        check(scene.stats.depthTriangles===3 && scene.stats.triangles===4,'Specialized draw coverage')
        check(same(reference,readPixels(gl)),'Shader change affected pixels')
        scene.draw(c,true)
        check(!scene.stats.specialized,'ID pass used a color specialization')
      }
      scene.dispose()
      const off=renderer(undefined), on=renderer(.5)
      const render=(r,c,ids=false)=>{
        r.draw(c,ids)
        check(gl.getParameter(gl.COLOR_WRITEMASK).every(Boolean),'Color writes left disabled')
        check(gl.getParameter(gl.DEPTH_FUNC)===gl.LEQUAL,'Depth function changed')
        return readPixels(gl)
      }
      const camera=(starts,shift=0)=>({...frame,shift,ranges:starts.map(first=>({first,count:3}))})
      const initial=camera([0,3,6,9])
      // Focus at the blue centroid. The red and green triangles are closer
      // to the camera but farther from the hint. Skipping their depth draws
      // must still let them obscure blue in the original color pass.
      const focus=[0,-1/6,.25]
      const weighted=renderer(.5,{priority:{focus,radius:.5}})
      check(weighted.depthPrepass.distantCandidatesSkipped===2,'Depth priority incorrectly classified centroid distance')
      for (const starts of [[0,3],[0,6],[3,6,9],[3],[9]]) {
        const pose=camera(starts,.08)
        check(same(render(weighted,pose),render(off,pose)),'Priority changed RGBA for '+starts)
        check(weighted.stats.depthTriangles===+starts.includes(3),'Priority selected inactive or distant triangles')
        frames++
      }
      weighted.dispose()
      for (const priority of [{focus,radius:0},{focus:[NaN,0,0],radius:1},{focus:'bad',radius:1},{focus,radius:Infinity}]) {
        const fallback=renderer(.5,{priority})
        check(fallback.depthPrepass.count(initial.ranges)===3,'Invalid hint should preserve area-only selection')
        fallback.dispose()
      }
      const ids=render(on,initial,true)
      check(!on.stats.depthTriangles,'Prepass affected object-ID pass')
      check(same(ids,render(off,initial,true)),'ID image mismatch')
      for (const [starts,count,color] of table) {
        for(const shift of [0,.275]) {
          const c=camera(starts,shift)
          const expected=render(off,c), actual=render(on,c)
          check(!off.stats.depthTriangles,'Prepass requires opt-in')
          check((on.stats.depthTriangles??0)===count,'Incorrect depth selection '+starts)
          check(on.depthPrepass.count(c.ranges)===count,'Reported depth count differs from drawn count')
          check((on.stats.depthCalls>0)===(count>0),'Missing or extraneous depth draws')
          check(same(expected,actual),'RGBA mismatch for selection '+starts+' shift '+shift)
          if (!shift) {
            const center=4*(48*96+48)
            check(color.every((v,i)=>actual[center+i]===v*255),'Unexpected winner for '+starts)
          }
          frames++
        }
      }
      render(on,initial)
      render(on,initial,true)
      check(!on.stats.depthTriangles && !on.stats.depthCalls && !on.stats.depthSubmissions,'Stale depth stats')
      const all=renderer(.5,{whole:true})
      check(same(render(all,frame),render(off,initial)),'Unfiltered mesh color mismatch')
      check(all.stats.depthTriangles===3,'Unfiltered mesh depth candidates')
      all.dispose()
      const shared=renderer(0)
      check(!shared.depthPrepass.indexBytes && !shared.depthPrepass.prefixBytes,
        'A full prepass must reuse the original index buffer')
      check(same(render(shared,initial),render(off,initial)) && shared.stats.depthTriangles===4,
        'Reused depth indices changed coverage')
      shared.dispose()
      // Three complete words exercise bit 31, an empty block, a full block,
      // partial spans and the terminal boundary. Use a 32-bit source to
      // check that compressed depth offsets use their own element size.
      const sequence=Array.from({length:96},(_,i)=>i<32 ? (i%3===0 ? 3 : i%3) : i<64 ? 3 : i%3)
      const longMesh={vertices:mesh.vertices,
        indices:Uint32Array.from(sequence.flatMap(k=>[k*3,k*3+1,k*3+2]))}
      const batched=minArea=>{
        const input={...world,geometry:new Map([['test',longMesh]]),
          surface:{...surface,depthPrepass:{minArea}}}
        return makeRenderer(canvas,{...compileDraws(input,draws),selectRanges},draws)
      }
      const compact=batched(.5), reference=batched(undefined)
      const expected=(start,end)=>sequence.slice(start,end).filter(k=>k!==3).length
      check(compact.depthPrepass.prefixBytes===32,'Expected compact boundary table')
      check(compact.depthPrepass.indexBytes===expected(0,96)*6,'Expected 16-bit occluder stream')
      for (let begin=0;begin<96;begin++) for (let end=begin+1;end<=96;end++) {
        const range={first:3*begin,count:3*(end-begin)}
        check(compact.depthPrepass.count([range])===expected(begin,end),'Incorrect compact rank at '+begin+'..'+end)
      }
      for (const starts of [[31,32,63,64,95],[3,31,80],[64,31,2],[32,41,63]]) {
        const pose=camera(starts.map(n=>n*3))
        check(same(render(compact,pose),render(reference,pose)),'Packed offsets changed RGBA')
        check(compact.stats.depthTriangles===starts.filter(i=>sequence[i]!==3).length,'Packed triangle count mismatch')
        frames++
      }
      compact.dispose()
      reference.dispose()
      for (const [minArea,opts] of [
        [.50001,{}], [-1,{}], [NaN,{}], [0,{raw:true}],
        [0,{surface:{fragmentShader:surface.fragmentShader.replace('pixel=', 'if(color.r>.9)discard; pixel=')}}],
        [0,{surface:{fragmentShader:surface.fragmentShader.replace('pixel=', 'gl_FragDepth=1.-gl_FragCoord.z; pixel=')}}]
      ]) {
        const normal=renderer(undefined,opts), declined=renderer(minArea,opts)
        check(same(render(normal,initial),render(declined,initial)),'Unsafe surface fallback changed color')
        check(!declined.stats.depthTriangles,'Unexpected prepass on unsupported input')
        normal.dispose()
        declined.dispose()
      }
      if (!fallback) {
        const before=render(on,camera([6,0],-.2))
        const ext=gl.getExtension('WEBGL_lose_context')
        function once(name) {
          return new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(Error('No '+name)),5000)
            canvas.addEventListener(name,()=>{clearTimeout(timeout);resolve()},{once:true})
          })
        }
        const lost=once('webglcontextlost')
        ext.loseContext()
        await lost
        const restored=once('webglcontextrestored')
        setTimeout(()=>ext.restoreContext(),25)
        await restored
        check(on.state==='ready' && on.stats.depthTriangles===2,'Prepass failed to recover')
        check(same(before,readPixels(gl)),'Context restoration changed the frame')
      }
      on.dispose()
      off.dispose()
      check(Object.values(resourceCounts(gl)).every(v=>v===0),'Leaked prepass resources')
    }
    return frames
  })
  assert.deepEqual(errors,[])
  console.log('Depth prepass coverage, ties, fallbacks, restoration and exact RGBA passed for',result,'selected frames')
} finally {
  await browser.close()
  server.close()
}
