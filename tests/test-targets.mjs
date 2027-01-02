import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'

async function exercise() {
  const { makeRenderTarget } = await import('/targets.js')
  const { resourceCounts } = await import('/resources.js')
  const { programFor, context, backend } = await import('/world.js')
  const canvas = Object.assign(document.createElement('canvas'),{width:80,height:48})
  const gl = context(canvas)
  const check = (ok,label)=>{ if (!ok) throw Error(label) }
  const equal = (a,b)=>a.length===b.length && a.every((v,i)=>v===b[i])
  const noError = label=>{
    const code = gl.getError()
    check(code===gl.NO_ERROR,label+' GL error 0x'+code.toString(16))
  }
  let rejected = 0
  function reject(fn,reason) {
    try { fn() }
    catch (e) {
      check(e.message.includes(reason),e.message+' expected '+reason)
      rejected++
      return
    }
    throw Error('Expected failure: '+reason)
  }
  const live = new Set()
  let deleted = 0
  for (const type of ['Texture','Renderbuffer','Framebuffer']) {
    const make = gl['create'+type].bind(gl), drop = gl['delete'+type].bind(gl)
    gl['create'+type] = ()=>{
      const entry = make()
      live.add(entry)
      return entry
    }
    gl['delete'+type] = entry=>{
      check(live.delete(entry),'duplicate '+type+' deletion')
      deleted++
      drop(entry)
    }
  }
  const target = options=>makeRenderTarget(gl,{width:32,height:32,...options})
  const complete = ()=>check(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE,'incomplete pass')
  let reads = 0
  function pixel(t,expected,x=0,y=0,options={}) {
    const data=t.read({x,y,width:1,height:1,...options})
    check(equal(data,expected),'got '+data+', expected '+expected+' at '+x+','+y)
    reads++
  }
  const red = [255,0,0,255], green = [0,255,0,255], blue = [0,0,255,255]
  const clear = color=>({color:color.map(c=>c/255)})
  for (const [options,reason] of [
    [{colors:0,depth:false},'color count'], [{colors:1.5},'color count'],
    [{format:'rgba16f'},'rgba8'],
    [{colors:gl.getParameter(gl.MAX_DRAW_BUFFERS)+1},'color count'],
    [{stencil:true,depth:false},'requires depth'], [{depth:'unknown'},'boolean'],
    [{samples:4,levels:2},'multisampling'], [{samples:4,cube:true},'multisampling'],
    [{samples:gl.getParameter(gl.MAX_SAMPLES)+1},'sample count'], [{width:0},'dimensions'],
    [{cube:true,width:17},'square'], [{levels:7},'level count']
  ]) reject(()=>target(options),reason)
  check(!live.size && resourceCounts(gl).owners===0,'invalid target leaked')
  noError('invalid input')

  const sentinel = gl.createTexture(), rb=gl.createRenderbuffer()
  const read=gl.createFramebuffer(), draw=gl.createFramebuffer()
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read)
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw)
  gl.bindRenderbuffer(gl.RENDERBUFFER,rb)
  gl.activeTexture(gl.TEXTURE3)
  gl.bindTexture(gl.TEXTURE_2D,sentinel)
  gl.viewport(1,2,3,4)
  gl.scissor(5,6,7,8)
  gl.enable(gl.SCISSOR_TEST)
  gl.colorMask(false,true,false,true)
  gl.depthMask(false)
  gl.stencilMaskSeparate(gl.FRONT,1)
  gl.stencilMaskSeparate(gl.BACK,2)
  function unchanged() {
    const param = id=>gl.getParameter(id)
    check(param(gl.READ_FRAMEBUFFER_BINDING)===read && param(gl.DRAW_FRAMEBUFFER_BINDING)===draw &&
      param(gl.RENDERBUFFER_BINDING)===rb,'framebuffer or renderbuffer changed')
    check(param(gl.ACTIVE_TEXTURE)===gl.TEXTURE3 && param(gl.TEXTURE_BINDING_2D)===sentinel,'sampler changed')
    check(equal(param(gl.VIEWPORT),[1,2,3,4]) && equal(param(gl.SCISSOR_BOX),[5,6,7,8]) &&
      gl.isEnabled(gl.SCISSOR_TEST),'viewport or scissor changed')
    check(equal(param(gl.COLOR_WRITEMASK),[false,true,false,true]) && !param(gl.DEPTH_WRITEMASK) &&
      param(gl.STENCIL_WRITEMASK)===1 && param(gl.STENCIL_BACK_WRITEMASK)===2,'clear changed write masks')
    noError('state isolation')
  }
  const source = target({colors:2,depth:true,stencil:true,samples:4})
  const output = target({depth:false})
  unchanged()
  source.pass({clear:{colors:[[1,0,0,1],[0,1,0,1]],depth:.25,stencil:8}},complete)
  source.pass({viewport:[1,2,8,9],scissor:[4,4,10,10],clear:{colors:[null,[0,0,1,1]]}},()=>{
    check(equal(gl.getParameter(gl.VIEWPORT),[1,2,8,9]),'viewport not applied')
    check(gl.isEnabled(gl.SCISSOR_TEST) && equal(gl.getParameter(gl.SCISSOR_BOX),[4,4,10,10]),'scissor')
    reject(()=>source.bind(0),'active')
    reject(()=>source.read(),'active')
    reject(()=>source.dispose(),'active')
    reject(()=>source.resize(9,9),'active')
    reject(()=>source.pass(),'active')
  })
  pixel(source,red)
  pixel(source,red,8,8)
  pixel(source,green,0,0,{attachment:1})
  pixel(source,blue,8,8,{attachment:1})
  unchanged()
  reject(()=>output.pass({clear:clear(blue)},()=>{
    source.bind(3,1)
    source.bind(2,'depth')
    source.pass({viewport:[1,2,8,9]},complete)
    check(equal(gl.getParameter(gl.VIEWPORT),[0,0,32,32]),'nested viewport not restored')
    throw Error('draw aborted')
  }),'aborted')
  unchanged()
  reject(()=>output.pass({clear:{depth:1}}),'depth clear')
  reject(()=>output.pass({clear:{stencil:1}}),'stencil clear')
  reject(()=>output.pass({clear:{color:[1,0,1]}}),'RGBA')
  reject(()=>output.pass({scissor:[2,0,31,2]}),'scissor')
  reject(()=>output.pass({viewport:[1,0,32,32]}),'viewport')
  reject(()=>output.pass({face:1}),'cube face')
  reject(()=>output.read({level:1}),'mip level')
  reject(()=>output.read({x:32}),'read region')
  reject(()=>output.bind(3,'depth'),'attachment')
  reject(()=>output.read({attachment:1}),'attachment')
  reject(()=>output.pass({},()=>Promise.resolve()),'synchronous')
  unchanged()

  const buffer=gl.createBuffer()
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer)
  gl.pixelStorei(gl.PACK_ROW_LENGTH,64)
  gl.pixelStorei(gl.PACK_SKIP_PIXELS,3)
  gl.pixelStorei(gl.PACK_SKIP_ROWS,1)
  gl.pixelStorei(gl.PACK_ALIGNMENT,8)
  pixel(output,blue)
  check(gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING)===buffer && gl.getParameter(gl.PACK_SKIP_ROWS)===1 &&
    gl.getParameter(gl.PACK_SKIP_PIXELS)===3 && gl.getParameter(gl.PACK_ROW_LENGTH)===64 &&
    gl.getParameter(gl.PACK_ALIGNMENT)===8,'readback changed packing')
  gl.deleteBuffer(buffer)
  gl.pixelStorei(gl.PACK_ROW_LENGTH,0)
  gl.pixelStorei(gl.PACK_SKIP_PIXELS,0)
  gl.pixelStorei(gl.PACK_SKIP_ROWS,0)
  gl.pixelStorei(gl.PACK_ALIGNMENT,4)
  output.blit({viewport:[0,0,18,20]})
  unchanged()
  gl.bindFramebuffer(gl.FRAMEBUFFER,null)
  const presented = new Uint8Array(4)
  gl.readPixels(10,10,1,1,gl.RGBA,gl.UNSIGNED_BYTE,presented)
  check(equal(presented,blue),'screen blit')
  gl.deleteTexture(sentinel)
  gl.deleteRenderbuffer(rb)
  gl.deleteFramebuffer(read)
  gl.deleteFramebuffer(draw)
  gl.disable(gl.SCISSOR_TEST)
  gl.colorMask(true,true,true,true)
  gl.depthMask(true)
  gl.stencilMask(255)

  // Render two attachments and a depth value, then sample the resolved
  // textures in a different pass. A stencil test gates the first pass.
  const vertexShader = `void main() {
    vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
    gl_Position=vec4(p*2.-1.,-.5,1.);
  }`
  const write = programFor(gl,{vertexShader,fragmentShader:`
    precision highp float;
    layout(location=0) out vec4 a;
    layout(location=1) out vec4 b;
    void main(){ a=vec4(1,0,0,1); b=vec4(0,1,0,1); }`})
  const sample = programFor(gl,{vertexShader,fragmentShader:`
    precision highp float;
    uniform highp sampler2D a,b,z;
    out vec4 pixel;
    void main(){
      pixel=vec4(texelFetch(a,ivec2(0),0).r,texelFetch(b,ivec2(0),0).g,
                 texelFetch(z,ivec2(0),0).r,1.);
    }`})
  function run() {
    source.pass({clear:{color:[0,0,0,1],depth:1,stencil:7}},()=>{
      gl.enable(gl.STENCIL_TEST)
      gl.stencilFunc(gl.EQUAL,7,255)
      gl.enable(gl.DEPTH_TEST)
      gl.useProgram(write)
      gl.drawArrays(gl.TRIANGLES,0,3)
      gl.disable(gl.STENCIL_TEST)
      gl.disable(gl.DEPTH_TEST)
    })
    pixel(source,red,source.width-1,source.height-1)
    pixel(source,green,source.width-1,source.height-1,{attachment:1})
    output.pass({},()=>{
      gl.useProgram(sample)
      for (const [unit,name,attachment] of [[0,'a',0],[1,'b',1],[2,'z','depth']]) {
        source.bind(unit,attachment)
        gl.uniform1i(gl.getUniformLocation(sample,name),unit)
      }
      gl.drawArrays(gl.TRIANGLES,0,3)
    })
    pixel(output,[255,255,64,255])
    noError('render to texture')
  }
  run()
  const count=live.size
  source.resize(17,9)
  check(live.size===count && source.read().length===17*9*4,'MSAA resize')
  run()
  // A failed allocation must leave the existing target alive and usable.
  const status = gl.checkFramebufferStatus.bind(gl)
  gl.checkFramebufferStatus=()=>gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT
  try { reject(()=>source.resize(16,16),'incomplete framebuffer') }
  finally { gl.checkFramebufferStatus=status }
  check(live.size===count && source.width===17 && source.height===9,'resize rollback')
  run()
  gl.useProgram(null)
  gl.deleteProgram(write)
  gl.deleteProgram(sample)
  source.dispose()
  output.dispose()
  output.dispose()
  reject(()=>output.read(),'disposed')

  const cube=target({cube:true,levels:4})
  for (let face=0;face<6;face++) for (let level=0;level<4;level++) {
    cube.pass({face,level,clear:{color:[face/5,level/3,0,1],depth:1}},complete)
  }
  for (let face=0;face<6;face++) for (let level=0;level<4;level++) {
    const end=(32>>level)-1
    pixel(cube,[face*51,level*85,0,255],end,end,{face,level})
  }
  const lod = programFor(gl,{vertexShader,fragmentShader:`
    precision highp float;
    uniform highp samplerCube tex;
    out vec4 pixel;
    void main(){ pixel=textureLod(tex,vec3(0.,0.,1.),2.); }`})
  const face=target({depth:false})
  face.pass({},()=>{
    cube.bind(0)
    gl.useProgram(lod)
    gl.uniform1i(gl.getUniformLocation(lod,'tex'),0)
    gl.drawArrays(gl.TRIANGLES,0,3)
  })
  pixel(face,[204,170,0,255])
  gl.useProgram(null)
  gl.deleteProgram(lod)
  face.dispose()
  cube.dispose()
  const shadow = target({colors:0})
  shadow.pass({clear:{depth:.5}},complete)
  shadow.bind(0,'depth')
  reject(()=>shadow.read(),'attachment')
  shadow.dispose()
  noError('cube, mip and depth-only targets')
  check(!live.size && Object.values(resourceCounts(gl)).every(n=>n===0),'target leak')

  const restored=target({samples:4,stencil:true})
  const ext=gl.getExtension('WEBGL_lose_context')
  async function event(name,trigger) {
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Missing event '+name)),5000)
      canvas.addEventListener(name,()=>{clearTimeout(timer);resolve()},{once:true})
      trigger()
    })
  }
  await event('webglcontextlost',()=>ext.loseContext())
  live.clear()
  reject(()=>restored.read(),'lost')
  await event('webglcontextrestored',()=>setTimeout(()=>ext.restoreContext(),30))
  check(restored.state==='ready','target failed to restore')
  restored.pass({clear:clear(green)},complete)
  pixel(restored,green)
  restored.dispose()
  check(!live.size && Object.values(resourceCounts(gl)).every(n=>n===0),'restoration leak')
  noError('restoration')
  return {backend:backend(gl),reads,rejected,deleted,live:live.size}
}

const {server,url} = await serve()
let browser
try {
  browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page = await browser.newPage()
  page.on('console',msg=>{if (msg.type()==='warning' || msg.type()==='error') console.log(msg.text())})
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const results = await page.evaluate(exercise)
  assert.equal(results.live,0)
  console.log('MRT, MSAA, depth, cube, mip, readback and state isolation passed',results)
} finally {
  await browser?.close()
  server.close()
}
