import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'

const {server,url} = await serve()
let browser
try {
  browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const result = await page.evaluate(async () => {
    const {makeGeometryRenderer} = await import('/geometry.js')
    const {context,readPixels,backend} = await import('/world.js')
    const {resourceCounts} = await import('/resources.js')
    const check = (ok,message) => { if (!ok) throw Error(message) }
    const canvas = Object.assign(document.createElement('canvas'),{width:240,height:120})
    const gl = context(canvas)
    const identity = [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
    const camera = {view:identity,projection:identity}
    const black = 0x151728
    const live = () => Object.values(resourceCounts(gl)).some(Boolean)
    const uploads = [], patches = [], indexTypes = []
    let allocations = 0, integerPointers = 0
    for (const [method,record] of Object.entries({
      bufferData:(target,data) => uploads.push(data.byteLength),
      bufferSubData:(target,offset,data) => patches.push([target,offset,data.byteLength]),
      createBuffer:() => allocations++,
      vertexAttribIPointer:() => integerPointers++,
      drawElements:(mode,count,type) => indexTypes.push(type)
    })) {
      const fn = gl[method].bind(gl)
      gl[method] = (...args) => { record(...args); return fn(...args) }
    }
    const pixel = (image,x) => {
      const i = 4*(60*canvas.width+x)
      return (image[i]<<16) | (image[i+1]<<8) | image[i+2]
    }
    function frame(engine,left,right,ids=false) {
      check(engine.draw(camera,ids),'draw failed')
      const pixels = readPixels(gl)
      check(gl.getError()===gl.NO_ERROR,'WebGL error')
      check(pixel(pixels,60)===left && pixel(pixels,180)===right,
        'Unexpected pixels: '+[pixel(pixels,60),pixel(pixels,180)].map(v=>v.toString(16)))
      return pixels
    }
    function rejects(fn,reason) {
      try { fn() } catch (e) {
        if (!e.message.includes(reason)) throw e
        return
      }
      throw Error('Accepted invalid input: '+reason)
    }
    const triangle = {
      buffers:[{type:'f32',data:[-.4,-.8,0, .4,-.8,0, 0,.8,0]}],
      attributes:[{name:'position',buffer:0,size:3}]
    }
    const shaders = {
      vertexShader:`in vec3 position;
        in uint tag;
        in vec2 uv1;
        in vec4 tangent;
        out vec3 paint;
        void main() {
          gl_Position=vec4(position,1.);
          paint=vec3(float(tag==70000u),uv1.y,tangent.x);
        }`,
      fragmentShader:`precision highp float;
        in vec3 paint;
        out vec4 pixel;
        void main() { pixel=vec4(paint,1.); }`
    }
    function invalid(changes,why,options) {
      rejects(()=>makeGeometryRenderer(canvas,{...triangle,...changes},options),why)
      check(!allocations && !uploads.length && !live(),'failed validation leaked or uploaded resources')
    }
    invalid({attributes:[]},'position')
    invalid({indices:[0,1,3]},'indices')
    invalid({indices:[0,1,2,2]},'triangles')
    invalid({attributes:[{name:'position',size:3,buffer:0,stride:4}]},'stride')
    invalid({buffers:[{type:'u8',data:[256,0,0]}]},'range')
    invalid({buffers:[{type:'f32',data:[1e99,0,0]}]},'range')
    invalid({buffers:[...triangle.buffers,{type:'f32',data:[0,1,0]}],
      attributes:[...triangle.attributes,{name:'normal',buffer:1,size:3}]},'length')
    invalid({groups:[{start:0,count:3,material:1}]},'material')
    invalid({start:1},'triangles')
    invalid({},'missing shader attribute',{shaders})
    invalid({attributes:[{name:'position',size:3,buffer:0,integer:true}]},'integer')
    invalid({buffers:[...triangle.buffers,{type:'f32',data:[0,0,0]}],instances:2,
      attributes:[...triangle.attributes,{name:'offset',buffer:1,size:3,divisor:1}]},'instances')

    // Both index 65535 (a reserved u16 restart value) and higher indices
    // must fetch the second triangle. Every intermediate vertex is distinct.
    const vertices = 65538
    const positions = new Float32Array(vertices*3)
    for (let i=0; i<vertices; i++) positions[i*3] = i
    positions.set([-.9,-.8,0,-.1,-.8,0,-.5,.8,0])
    positions.set([.1,-.8,0,.9,-.8,0,.5,.8,0],65535*3)
    const large = makeGeometryRenderer(canvas,{
      buffers:[{type:'f32',data:positions}],attributes:triangle.attributes,
      indices:[0,1,2,65535,65536,65537],
      materials:[0x11aa55,0xe15533],
      groups:[{start:0,count:3,material:0},{start:3,count:3,material:1}]
    })
    positions.fill(0) // The renderer owns the CPU copy that backs restoration.
    frame(large,0x11aa55,0xe15533)
    check(indexTypes.length===2 && indexTypes.every(t=>t===gl.UNSIGNED_INT),'missing u32 draw')
    frame(large,0x9e3779,0x9e3779,true)
    large.setDrawRange(3,3)
    frame(large,black,0xe15533)
    large.setDrawRange(0,6)
    rejects(()=>large.updateIndices(2,[vertices]),'range')
    rejects(()=>large.updateBuffer(0,0,[Infinity]),'range')
    rejects(()=>large.updateBuffer(0,positions.length,[0]),'range')
    check(!patches.length,'invalid update reached GPU')
    large.updateBuffer(0,65537*3+1,[-.8])
    frame(large,0x11aa55,black)
    check(allocations===2 && uploads.length===2 && patches.length===1 &&
      patches[0][0]===gl.ARRAY_BUFFER && patches[0][1]===(65537*3+1)*4 &&
      patches[0][2]===4,'expected a single four-byte vertex patch')
    large.updateIndices(2,[1])
    frame(large,black,black)
    check(allocations===2 && uploads.length===2 && patches.length===2 &&
      patches[1][0]===gl.ELEMENT_ARRAY_BUFFER && patches[1][1]===8 &&
      patches[1][2]===4,'expected a single four-byte index patch')
    large.updateBuffer(0,65537*3+1,[.8])
    const edited = frame(large,black,0xe15533)
    const ext = gl.getExtension('WEBGL_lose_context')
    check(ext,'missing context loss extension')
    function event(type,action) {
      return new Promise((resolve,reject) => {
        const timeout = setTimeout(()=>reject(Error(type+' timed out')),5000)
        canvas.addEventListener(type,()=>{ clearTimeout(timeout); resolve() },{once:true})
        action()
      })
    }
    await event('webglcontextlost',()=>ext.loseContext())
    check(large.state==='lost' && !large.draw(camera),'context loss transition')
    await event('webglcontextrestored',()=>setTimeout(()=>ext.restoreContext(),25))
    const restored = frame(large,black,0xe15533)
    check(edited.every((v,i)=>v===restored[i]),'partial updates lost on context restoration')
    large.dispose()
    check(!live(),'leaked large mesh resources')

    // Interleaved positions and normals, normalized or signed integer
    // instance colors. Exercise both indexed and unindexed dispatch.
    const instanced = {
      buffers:[
        {type:'f32',data:[-.4,-.8,0,0,0,1, .4,-.8,0,0,0,1, 0,.8,0,0,0,1]},
        {type:'u8',data:[32,64,128, 128,64,32]},
        {type:'f32',data:[-.5,0,0,.5,0,0]}
      ],
      attributes:[
        {name:'position',buffer:0,size:3,stride:6},
        {name:'normal',buffer:0,size:3,stride:6,offset:3},
        {name:'color',buffer:1,size:3,normalized:true,divisor:1},
        {name:'offset',buffer:2,size:3,divisor:1}
      ],instances:2
    }
    for (const indices of [[],[0,1,2]]) {
      const pair = makeGeometryRenderer(canvas,{...instanced,indices})
      frame(pair,0x204080,0x804020)
      pair.updateBuffer(1,3,[255,0,0])
      frame(pair,0x204080,0xff0000)
      pair.dispose()
    }
    const colors = makeGeometryRenderer(canvas,{
      ...instanced,
      buffers:[instanced.buffers[0],{type:'i8',data:[1,1,0, 1,0,1]},instanced.buffers[2]],
      attributes:instanced.attributes.map(a=>a.name==='color' ? {...a,integer:true,normalized:false} : a)
    })
    frame(colors,0xffff00,0xff00ff)
    colors.dispose()
    const tagged = makeGeometryRenderer(canvas,{
      buffers:[
        {type:'f32',data:[-.9,-.8,0, 0,1, 0,0,0,1, -.1,-.8,0, 0,1, 0,0,0,1, -.5,.8,0, 0,1, 0,0,0,1]},
        {type:'u32',data:[70000,70000,70000]}
      ],
      attributes:[
        {name:'position',buffer:0,size:3,stride:9},
        {name:'uv1',buffer:0,size:2,stride:9,offset:3},
        {name:'tangent',buffer:0,size:4,stride:9,offset:5},
        {name:'tag',buffer:1,size:1,integer:true}
      ]
    },{shaders})
    frame(tagged,0xffff00,black)
    tagged.dispose()
    check(integerPointers===2,'missing integer shader inputs')
    check(!live(),'leaked custom mesh resources')
    return {vertices,integerPointers,patchBytes:patches[0][2],backend:backend(gl)}
  })
  assert.deepEqual(errors,[])
  console.log('Dynamic geometry, material groups, instancing, scalar patches and restoration passed',result)
} finally {
  await browser?.close()
  server.close()
}
