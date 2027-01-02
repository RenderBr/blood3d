import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'

async function verify() {
  const {makeDrawList,makePassRenderer}=await import('/passes.js')
  const {context,readPixels,backend}=await import('/world.js')
  const {makeRenderTarget}=await import('/targets.js')
  const {resourceCounts}=await import('/resources.js')
  const canvas=Object.assign(document.createElement('canvas'),{width:64,height:64})
  const gl=context(canvas)
  const camera={view:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],projection:[1,0,0,0,0,1,0,0,0,0,-1,0,0,0,0,1]}
  const mesh={
    buffers:[{data:[-1,-1,0,1,-1,0,1,1,0,-1,1,0]},{data:[0,0,1,0,1,1,0,1]}],
    attributes:[{name:'position',buffer:0,size:3},{name:'uv',buffer:1,size:2}],
    indices:[0,1,2,0,2,3]
  }
  const red=[1,0,0],blue=[0,0,1],green=[0,1,0],black=[0,0,0]
  const model=(z=0,k=1)=>[k,0,0,0,0,k,0,0,0,0,1,0,0,0,z,1]
  const layer=(color,z,state={},code=1)=>({mesh,code,model:model(z),state:{base_color:color,...state}})
  const target=makeRenderTarget(gl,{width:64,height:64,stencil:true})
  const check=(ok,msg)=>{if(!ok) throw Error(msg)}
  const clear={color:[0,0,0,1],depth:1,stencil:0}
  const verifyPixel=(x,expect,y=32)=>{
    const actual=target.read({x,y,width:1,height:1})
    check(expect.every((v,i)=>Math.abs(v-actual[i])<=1),'Expected '+expect+' got '+actual)
  }
  const rejects=(fn,pattern)=>{
    try { fn() } catch(e) { if(pattern.test(e.message)) return; throw e }
    throw Error('Expected rejection '+pattern)
  }
  function render(entries,ids=false) {
    const scene=makeDrawList(canvas,entries)
    try { target.pass({clear},()=>scene.submit(camera,ids)) }
    finally { scene.dispose() }
  }
  const state=()=>JSON.stringify(['DEPTH_FUNC','DEPTH_WRITEMASK','STENCIL_WRITEMASK','STENCIL_BACK_WRITEMASK',
    'STENCIL_REF','STENCIL_BACK_REF','STENCIL_BACK_FAIL','CULL_FACE_MODE','COLOR_WRITEMASK','POLYGON_OFFSET_FACTOR',
    'BLEND_SRC_RGB','BLEND_DST_ALPHA','BLEND_EQUATION_RGB','VIEWPORT','SCISSOR_BOX','FRONT_FACE','ACTIVE_TEXTURE']
    .map(k=>gl.getParameter(gl[k])).concat(['DEPTH_TEST','BLEND','STENCIL_TEST','SCISSOR_TEST','DITHER',
      'CULL_FACE','POLYGON_OFFSET_FILL'].map(k=>gl.isEnabled(gl[k]))))
  gl.stencilMaskSeparate(gl.BACK,42)
  gl.stencilFuncSeparate(gl.FRONT,gl.LESS,3,127)
  gl.stencilOpSeparate(gl.BACK,gl.INVERT,gl.ZERO,gl.INCR)
  gl.enable(gl.SCISSOR_TEST)
  gl.enable(gl.BLEND)
  gl.colorMask(false,false,true,true)
  gl.activeTexture(gl.TEXTURE3)
  gl.depthMask(false)
  gl.polygonOffset(1,2)
  const before=state()
  const mask={...layer(black,.4,{order:-1,depth_write:false,color_mask:[false,false,false,false],
    stencil:{ref:7,pass_op:'replace',write_mask:7}}),model:model(.4,.55)}
  const portal=layer(green,.1,{stencil:{func:'equal',ref:7,read_mask:7,write_mask:0},planes:[[1,0,0,0]]},0x53a8f2)
  render([portal,mask])
  verifyPixel(10,[0,0,0])
  verifyPixel(26,[0,0,0])
  verifyPixel(39,[0,255,0])
  verifyPixel(56,[0,0,0])
  render([portal,mask],true)
  verifyPixel(39,[83,168,242])
  verifyPixel(26,[0,0,0])
  check(state()===before,'portal leaked state')
  const translucent={opacity:.5,blend:'alpha',depth_write:false}
  const near=layer(red,-.1,translucent,0x143d65),far=layer(blue,-.7,translucent,0x234567)
  render([near,far])
  verifyPixel(30,[128,0,64,255])
  render([near,far],true)
  verifyPixel(30,[20,61,101])
  render([far,near])
  verifyPixel(30,[128,0,64,255])
  render([layer(red,0,{color_mask:[false,true,false,false]}),layer(green,-.2)])
  verifyPixel(30,[0,0,0])
  render([layer(blue,0,{cull:'front'}),layer(red,-.2,{cull:'back'})])
  verifyPixel(30,[255,0,0])
  render([layer(green,0),layer(red,0,{depth_func:'less',polygon_offset:[0,-8]})])
  verifyPixel(30,[255,0,0])
  const cutout={...layer(red,.2,{alpha_test:.5},0xff0001),maps:{color:{texture:{
    width:2,height:1,data:[255,255,255,100,255,255,255,200],magFilter:'nearest'}}}}
  for (const ids of [false,true]) {
    render([cutout,layer(blue,0,{},0x0000ff)],ids)
    verifyPixel(6,[0,0,255])
    verifyPixel(60,[255,0,ids?1:0])
  }
  check(state()===before,'material leaked state')
  rejects(()=>render([layer(red,0,{stencil:{func:'lequal',pass_op:'foo'}})]),/stencil/)
  rejects(()=>render([layer(red,0,{planes:[[0,0,0,1]]})]),/clipping/)
  rejects(()=>render([layer(red,0,{blend:'unknown'})]),/blend/)
  rejects(()=>render([{mesh,maps:{color:{texture:{renderTarget:target}}}}]),/active/)
  check(state()===before,'exception leaked state')
  target.dispose()
  const page=makePassRenderer(canvas,{geometry:[mesh],passes:[
    {samples:4,width:32,height:32,draws:[{geometry:0,state:{base_color:green,planes:[[1,0,0,0]]}}]},
    {samples:4,draws:[{geometry:0,source:0,code:0x556677}]}]})
  for (const size of [64,84]) {
    canvas.width=size
    page.draw(camera)
    const pixels=readPixels(gl)
    check(pixels[size*3+1]===255 && pixels[1]!==255,'render to texture')
    page.draw(camera,true)
    check(readPixels(gl).slice(0,3).join(',')==='85,102,119','multisample IDs')
    check(page.passes[1].ids.samples===0,'ID pass must not average codes')
    check(page.passes[1].target.width===size,'resizing')
  }
  page.dispose()
  page.dispose()
  check(gl.getError()===gl.NO_ERROR,'unexpected GL error')
  return {backend:backend(gl),counts:resourceCounts(gl)}
}
const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  page.on('console',m=>{if(m.type()==='warning'||m.type()==='error')console.log(m.text())})
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const result=await page.evaluate(verify)
  assert(Object.values(result.counts).every(v=>v===0))
  console.log('Portal, clipping, material state, transparency, ID isolation and resized MSAA render-to-texture passed',result)
} finally { await browser?.close();server.close() }
