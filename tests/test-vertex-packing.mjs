import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { packVertexData } from '../web/vertex-packing.js'
import { serve } from '../tools/server.mjs'

// Several rows cross the texture boundary. Start at a byte offset to catch
// accidental reads from the wrong part of a shared array buffer.
const attributes = [['point',0,2], ['normal',2,3], ['tint',5,4]]
const count=7800, entries=1300, stride=9
const vertices=new Float32Array(new ArrayBuffer(count*stride*4+8),8)
for (let i=0; i<count; i++) {
  const k=i%entries
  vertices.set([i,-i,k===1 ? -0 : 0,Math.sin(k),Math.cos(k),k/entries,.6,1,k+30000],i*stride)
}
const indices=new Uint16Array([0,1,2])
const world={
  geometry:new Map([[0,{vertices,indices}]]), batch:{strategy:'merged'},
  surface:{stride,attributes,vertexPacking:{first:'normal',unit:2},mergeable:true,vertexShader:'', bind(){}}
}
let pixels
const gl={
  getParameter:()=>2048, activeTexture(){}, bindTexture(){}, texParameteri(){},
  texImage2D(...args){pixels=args.at(-1)}, uniform1i(){}, getUniformLocation(){}
}
const packed=packVertexData(world,gl)
assert.equal(packed.vertexPackingStats.entries,entries)
assert.match(packed.surface.vertexShader,/address & 2047, address >> 11/)
const narrow=packVertexData(world,{getParameter:()=>97})
assert.match(narrow.surface.vertexShader,/address % 97, address \/ 97/)
assert(packed.vertexPackingStats.outputBytes < vertices.byteLength)
assert.equal(world.geometry.get(0).vertices,vertices)
assert.equal(packed.geometry.get(0).indices,indices)
const compact=packed.geometry.get(0).vertices
assert.equal(packVertexData(world,gl).geometry.get(0).vertices,compact)
packed.surface.bind(gl,{}, {texture(key,init){init({})}})
assert.equal(packed.vertexPackingStats.outputBytes,compact.byteLength+pixels.byteLength)
for(let i=0;i<count;i++){
  const offset=compact[3*i+2]*8
  assert.equal(compact[3*i],vertices[i*stride])
  assert.equal(compact[3*i+1],vertices[i*stride+1])
  for(let j=2;j<9;j++) assert.equal(pixels[offset+j-(j<5?2:1)],vertices[i*stride+j])
}
const unique = new Float32Array(vertices)
for(let i=0;i<count;i++) unique[i*stride+2]=i
for (const candidate of [
  {...world,batch:null}, {...world,geometry:new Map([[0,{vertices:unique,indices}]])},
  {...world,surface:{...world.surface,vertexPacking:null}},
  {...world,surface:{...world.surface,vertexPacking:{first:'missing',unit:2}}}
]) assert.equal(packVertexData(candidate,gl),candidate)
assert.equal(packVertexData(world,{getParameter:()=>1}),world)
console.log('Attribute round-trip, shared data, texture bounds and fallback passed')

// Two independent renderers share a context and immutable mesh. Compare the
// packed and ordinary shader output, then invalidate every WebGL handle.
const {server,url}=await serve()
const browser=await chromium.launch()
try {
  const page=await browser.newPage()
  await page.route('**/fixture',route=>route.fulfill({contentType:'text/html',body:'<canvas></canvas>'}))
  await page.goto(url+'fixture')
  await page.evaluate(async attributes=>{
    const {makeRenderer,readPixels}=await import('/world.js')
    const canvas=document.querySelector('canvas')
    const gl=canvas.getContext('webgl2')
    const check=(ok,msg)=>{if (!ok) throw Error(msg)}
    const vertices=[]
    for (let i=0;i<12;i++) for(const [x,y] of [[-.8,-.8],[.8,-.8],[0,.8]]) {
      vertices.push(x,y,0,.25,.5,.6,.1,.3,1)
    }
    const mesh={vertices:new Float32Array(vertices),indices:new Uint16Array([0,1,2])}
    const surface={mergeable:true,vertexPacking:{first:'normal',unit:3},stride:9,attributes,
      vertexShader:`
        in vec2 point;
        #ifndef BLOOD3D_PACKED
        in vec3 normal;
        in vec4 tint;
        #endif
        out vec4 color;
        void main() {
          #ifdef BLOOD3D_PACKED
          vec3 normal=blood3dAttribute(0).xyz;
          vec4 tint=blood3dAttribute(1);
          #endif
          color=tint+vec4(normal,0.);
          gl_Position=vec4(point,0.,1.);
        }`,
      fragmentShader:'precision highp float; in vec4 color; out vec4 pixel; void main(){ pixel=color; }',
      bind:()=>({update(){}})
    }
    const draws=[{shape:0}], scene={lighting:{ambient:0,directional:0,toward_light:[0,1,0],background:0}}
    const plan={geometry:new Map([[0,mesh]]),surface,scene,batch:{strategy:'merged'},commands:draws}
    const camera={projection:new Float32Array(16),view:new Float32Array(16)}
    const exact=makeRenderer(canvas,{...plan,surface:{...surface,vertexPacking:null}},draws)
    exact.draw(camera)
    const expected=readPixels(gl)
    check(expected.some((x,i)=>i%4===0 && x>100),'Blank reference frame')
    exact.dispose()
    const a=makeRenderer(canvas,plan,draws), b=makeRenderer(canvas,plan,draws)
    function verify(renderer){
      check(renderer.resources.textures===1 && renderer.resources.buffers===2,'Expected shared texture and VBO/IBO')
      renderer.draw(camera)
      check(readPixels(gl).every((v,i)=>v===expected[i]),'Packed color differs')
    }
    verify(a)
    a.dispose()
    verify(b)
    const ext=gl.getExtension('WEBGL_lose_context')
    const event=(name,action)=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error(name+' timeout')),10000)
      canvas.addEventListener(name,()=>{clearTimeout(timer);resolve()},{once:true})
      action()
    })
    await event('webglcontextlost',()=>ext.loseContext())
    check(b.resources.textures===0,'Lost texture retained')
    await event('webglcontextrestored',()=>setTimeout(()=>ext.restoreContext(),25))
    verify(b)
    b.dispose()
    check(!b.resources.textures && !b.resources.buffers,'Leaked packed resources')
  },attributes)
  console.log('Packed and full images matched before and after context loss')
} finally {
  await browser.close()
  server.close()
}
