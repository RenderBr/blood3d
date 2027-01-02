import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { buildRunner } from '../tools/runner.mjs'
import { serve } from '../tools/server.mjs'
import { compileFast, makeSelector, cap, levelFor, levels } from '../web/fast.js'

// Unit checks run without a browser. A cube is enough to test selection.
const cube = {vertices:[],indices:[]}
for (let axis=0;axis<3;axis++) for (const sign of [1,-1]) {
  const u=(axis+1)%3, v=(axis+2)%3, base=cube.vertices.length/6
  for (const [a,b] of [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]]) {
    const p=[0,0,0], n=[0,0,0]
    p[axis]=sign/2; p[u]=a; p[v]=b*sign; n[axis]=sign
    cube.vertices.push(...p,...n)
  }
  cube.indices.push(base,base+1,base+2,base,base+2,base+3)
}
const lighting={toward_light:[0,1,0],ambient:.3,directional:.7,background:0}
const world={scene:{lighting},geometry:new Map([['box',cube]])}
const at=(x,y,z,s=[1,1,1])=>new Float32Array([s[0],0,0,0, 0,s[1],0,0, 0,0,s[2],0, x,y,z,1])
const draw=(shape,matrix,color=[1,0,0])=>({shape,matrix,color,unlit:true})
const camera=(x,y,z)=>({view:at(-x,-y,-z),projection:new Float32Array([1,0,0,0, 0,1,0,0, 0,0,-1.002,-1, 0,0,-.2002,0])})
const triangles=s=>{let n=0; for(let i=0;i<s.spanCount;i++)n+=(s.spans[2*i+1]-s.spans[2*i])/3; return n}

const one=compileFast(world,[draw('box',at(0,0,0))])
assert.equal(one.indices.length,36)
const selector=makeSelector(one)
assert(selector.select(camera(0,0,5),480))
assert.equal(triangles(selector),2,'Only the front face is visible head on')
assert(selector.select(camera(5,5,5),480))
assert.equal(triangles(selector),6)
assert.deepEqual([...selector.eye],[5,5,5])
assert(!selector.select(camera(0,0,.55),480),'Near clipping needs the exact path')
assert(!selector.select(camera(0,0,0),480),'A camera inside a box needs the exact path')
const scaled=camera(0,0,5)
scaled.view[0]=2
assert(!selector.select(scaled,480),'Scaled views need the exact path')
// A camera between two boxes is inside their joint bounds but clips neither.
assert(makeSelector(compileFast(world,[draw('box',at(-4,0,0)),draw('box',at(4,0,0))])).select(camera(0,0,0),480))
// Huge coordinates use the comparator sort and must order faces the same way.
const near=[3,1,2].map(z=>draw('box',at(0,0,z))), far=[3,1,2].map(z=>draw('box',at(1e12,0,z)))
const order=draws=>[...compileFast(world,draws).ranges[0].limits]
assert.deepEqual(order(near),[3.5,3.5,2.5,2.5,1.5,1.5])
assert.deepEqual(order(far),order(near))
// Reflections keep outward winding. Unsupported input is declined.
const reflected=makeSelector(compileFast(world,[draw('box',at(0,0,0,[-1,1,1]))]))
assert(reflected.select(camera(5,5,5),480))
assert.equal(triangles(reflected),6)
for (const bad of [at(0,0,0,[0,1,1]),at(NaN,0,0)]) assert.equal(compileFast(world,[draw('box',bad)]),null)
assert.equal(compileFast(world,[draw('torus',at(0,0,0))]),null)
assert.equal(compileFast({...world,fast:false},[draw('box',at(0,0,0))]),null)
assert.equal(compileFast({...world,surface:{}},[draw('box',at(0,0,0))]),null)
// Exact uniform scale permits a smaller instance layout and shader. A
// single transformed ellipsoid requires the full layout for the whole batch.
const ball=draw('sphere',at(-2,1,4,[2,2,2]),[1,.5,0])
const plain=compileFast(world,[ball,draw('sphere',at(0,2,3))])
assert.equal(plain.instances.byteLength,2*20)
assert.deepEqual([...new Float32Array(plain.instances,0,4)],[-2,1,4,2])
assert.deepEqual([...new Uint8Array(plain.instances,16,4)],[255,128,0,255])
assert.deepEqual([...new Float32Array(plain.instances,20,4)],[0,2,3,1])
// Changing distance or viewport can turn accumulated subpixel edge error
// into visible differences. Fall back, then retain uploads on re-entry.
const tiny=Array.from({length:32*32},(_,i)=>draw('sphere',
  at((i%32-15.5)*.24, (Math.floor(i/32)-15.5)*.24, 0,[.1,.1,.1])))
const dense=makeSelector(compileFast(world,tiny))
assert(dense.select(camera(0,0,20),480,640))
dense.dirty=0
assert(!dense.select(camera(0,0,4),480,640),'Dense silhouettes require the exact path')
assert(dense.select(camera(0,0,4),1920,2560),'A larger viewport lowers the outline fraction')
assert(dense.dirty,'Tier updates survive an intervening exact draw')
const partial=makeSelector(compileFast(world,[
  draw('sphere',at(0,0,-2,[.14,.14,.14])),draw('sphere',at(0,0,0))
]))
assert(partial.select(camera(0,0,3),480))
partial.dirty=0
assert(!partial.select(camera(0,0,.9),480))
assert(partial.select(camera(0,0,1.3),480))
assert.equal(partial.dirty,(1<<2)|(1<<3),'Only changed tiers need uploads after near clipping')
const shear=at(0,2,3)
shear[4]=.125
for (const m of [shear,at(0,2,3,[-1,1,1]),at(0,2,3,[1,1,1.0001])]) {
  const mixed=compileFast(world,[ball,draw('sphere',m)])
  assert.equal(mixed.instances.byteLength,2*52)
  assert.deepEqual([...new Uint8Array(mixed.instances,48,4)],[255,128,0,255])
}
for (const slices of levels) {
  const {vertices,indices}=cap(slices)
  assert(Math.max(...indices)<vertices.length/4)
}
assert(levelFor(1)<levelFor(20) && levelFor(20)<levelFor(200))

// Compare the fast path to the exact one in the browser.
const { server, url } = await serve(0, buildRunner('examples/still-life','report'), true)
const browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
try {
  const page = await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(url+'?benchmark')
  const results = await page.evaluate(async () => {
    const {loadWorld,drawsFor,makeRenderer,readPixels} = await import('/world.js')
    const source = await loadWorld('/world.wasm')
    let seed=7
    const random=()=>{seed=Math.imul(seed^seed>>>15,0x2c1b3c6d)+0x9e3779b9|0; return ((seed^seed>>>13)>>>0)/2**32}
    const between=(a,b)=>a+(b-a)*random()
    // Rotation times nonuniform scale, optional shear and reflection.
    function matrix(position,size,angles,shear=0) {
      const [a,b]=angles, ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b)
      const x=[ca,0,-sa], y=[sa*sb,cb,ca*sb], z=[sa*cb,-sb,ca*cb]
      const s=y.map((v,i)=>v*size[1]+x[i]*shear)
      return new Float32Array([...x.map(v=>v*size[0]),0,...s,0,...z.map(v=>v*size[2]),0,...position,1])
    }
    let code=0
    const item=(shape,m,color,unlit=false)=>({id:String(code),shape,matrix:m,color:color??[0,1,2].map(()=>Math.round(random()*255)/255),unlit,
      code:++code,idColor:[0,0,code/255]})
    const grid=(n,make)=>Array.from({length:n*n},(_,i)=>make((i%n-(n-1)/2)*6/n,(Math.floor(i/n)-(n-1)/2)*6/n))
    const turn=()=>[between(-3,3),between(-1.5,1.5)]
    const scenes={
      'still life':drawsFor(source.scene),
      'upright boxes':grid(8,(x,z)=>item('box',matrix([x,.5,z],[.5,between(.3,1.6),.5],[0,0]))),
      'rotated boxes':grid(7,(x,z)=>item('box',matrix([x,.6,z],[between(.2,.7),between(.2,.9),between(.2,.7)],turn()))),
      'sheared and mirrored':grid(6,(x,z)=>item(random()<.5?'box':'sphere',
        matrix([x,.6,z],[-between(.2,.5),between(.2,.5),between(.2,.5)],turn(),between(-.25,.25)))),
      'sphere sizes':grid(9,(x,z)=>item('sphere',matrix([x,.5,z],Array(3).fill(between(.01,.36)),[0,0]),null,random()<.3)),
      'ellipsoids':grid(6,(x,z)=>item('sphere',matrix([x,.5,z],[between(.06,.5),between(.06,.5),between(.06,.5)],turn()))),
      'planes':grid(6,(x,z)=>item('plane',matrix([x,.5,z],[.8,between(-1,1)<0?-1:1,.8],turn()))),
      // Identical solids have equal depths everywhere. The later one must win.
      // Merely coplanar faces z-fight in both paths, so they prove nothing.
      'equal depths':grid(5,(x,z)=>({x,z})).flatMap(({x,z},i)=>{
        const shape=['box','sphere','plane'][i%3], m=matrix([x,.6,z],[.8,.6,.8],i%2?turn():[0,0])
        return [item(shape,m,[1,0,0],true),item(shape,m,[0,1,0],true)]
      })
    }
    const canvas=()=>Object.assign(document.createElement('canvas'),{width:480,height:360})
    const report={}
    for (const [name,draws] of Object.entries(scenes)) {
      // Applications may pass the loaded world without compiling it first.
      const world=name==='still life' ? source : {...source,instanced:true}
      const fast=makeRenderer(canvas(),world,draws)
      let over=0,mean=0,used=0,frames=0,wrong=0
      // Every frame draws both paths from one context, which also checks that
      // neither leaves state behind that affects the other.
      for (const pose of [[0,0,1],[.7,.2,1],[2.2,.5,.8],[3.6,-.2,1.3],[5,-1.1,1],[1.2,1.1,.6],[.3,0,.25]]) {
        const camera=source.camera(480/360,pose)
        fast.draw(camera,false,true)
        const exact=readPixels(fast.gl)
        fast.draw(camera)
        used+=fast.stats.path==='fast'
        const quick=readPixels(fast.gl)
        let bad=0,sum=0
        for (let i=0;i<exact.length;i+=4) {
          const d=Math.max(Math.abs(exact[i]-quick[i]),Math.abs(exact[i+1]-quick[i+1]),Math.abs(exact[i+2]-quick[i+2]))
          if(d>2)bad++
          sum+=d
          if(name==='equal depths' && quick[i]===255 && quick[i+1]===0 && quick[i+2]===0) wrong++
        }
        over=Math.max(over,bad/(480*360)); mean=Math.max(mean,sum/(480*360))
        frames++
      }
      fast.dispose()
      if (fast.gl.getError()) throw Error('GL error in '+name)
      fast.gl.getExtension('WEBGL_lose_context')?.loseContext()
      report[name]={over,mean,used,frames,wrong}
    }
    return report
  })
  assert.deepEqual(errors,[])
  console.table(results)
  for (const [name,r] of Object.entries(results)) {
    assert.equal(r.wrong,0,name+' drew an earlier object over a later one')
    assert(r.used>=r.frames-2,name+' rarely used the fast path')
    // Flat faces may round differently by one level. Sphere outlines may move by a
    // fraction of a pixel and their shading by about one level.
    const spheres=!/boxes|planes/.test(name)
    assert(r.over<=(spheres ? .005 : .0001) && r.mean<=(spheres ? .3 : .15),name+' image differs '+JSON.stringify(r))
  }
  console.log('Fast path selection and image parity passed')
} finally { await browser.close(); server.close() }
