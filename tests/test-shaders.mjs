import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'

async function verify(broken) {
  const {makeDrawList}=await import('/passes.js')
  const {context,readPixels}=await import('/world.js')
  const {resourceCounts}=await import('/resources.js')
  const canvas=Object.assign(document.createElement('canvas'),{width:64,height:64})
  const gl=context(canvas)
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  const camera={view:identity,projection:identity}
  const check=(ok,msg)=>{ if(!ok) throw Error(msg) }
  function rejects(fn,stage,match) {
    try { fn() } catch(e) {
      check(e.object===0x123456 && e.code==='shader.'+stage && match.test(e.message),'Bad diagnostic '+e.message)
      return
    }
    throw Error('Expected '+stage+' error')
  }
  const mesh={
    buffers:[{data:[-.55,-.55,0,.55,-.55,0,.55,.55,0,-.55,.55,0]},{data:[0,0,1,1]}],
    attributes:[{name:'position',buffer:0,size:3},{name:'weight',buffer:1,size:1}],
    indices:[0,1,2,0,2,3]
  }
  const shader={
    vertex:'in float weight;\nuniform mat2 basis;\nout float height;\nvoid main(){height=weight;'+
      'vec2 p=basis*position.xy+vec2(weight*0.3*sin(time),0.);'+
      'gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(p,0.,1.);}',
    fragment:'in float height;\nlayout(std140) uniform Frame {vec4 gain;};\n'+
      'uniform sampler2D maps[2]; uniform float blendFactor; uniform int flag;\n'+
      'void main(){if (height<EDGE) discard; pixel=gain*mix(texture(maps[0],vec2(0.)),texture(maps[1],vec2(0.)),blendFactor)*float(flag);}',
    defines:[{name:'EDGE',value:'0.2'}],
    uniforms:[{name:'basis',values:[1,0,0,1]},{name:'blendFactor',values:[0],rate:[0.5]},{name:'flag',values:[1]}],
    samplers:[{name:'maps',textures:[[255,0,0,255],[0,0,255,255]].map(data=>({width:1,height:1,data}))}],
    blocks:[{name:'Frame',data:[1,1,1,1]}]
  }
  const events=[]
  const entry={mesh,shader,code:0x123456,cast_shadow:true,
    beforeDraw({pass,time,renderer}) {
      events.push('before '+pass+time)
      renderer.setUniform('flag',[1])
    },
    afterDraw({pass,time}) { events.push('after '+pass+time) }}
  const list=makeDrawList(canvas,[entry],{rig:{lights:[{type:'directional',position:[0,0,5],shadow:{size:32}}]}})
  const renderer=list.draws[0].renderer
  const before=resourceCounts(gl)
  check(before.programs===1,'Expected one shader program')
  const other=makeDrawList(canvas,[{mesh,shader}])
  check(resourceCounts(gl).programs===1,'Draws failed to share a program')
  const external=gl.createBuffer()
  gl.bindBuffer(gl.UNIFORM_BUFFER,external)
  gl.bufferData(gl.UNIFORM_BUFFER,32,gl.DYNAMIC_DRAW)
  gl.bindBufferRange(gl.UNIFORM_BUFFER,0,external,0,16)
  gl.bindBuffer(gl.UNIFORM_BUFFER,null)
  function render(ids=false,time=0) {
    gl.clearColor(0,0,0,1)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    list.submit(camera,ids,time)
    const pixels=readPixels(gl)
    check(gl.getParameter(gl.UNIFORM_BUFFER_BINDING)===null &&
      gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING,0)===external &&
      gl.getIndexedParameter(gl.UNIFORM_BUFFER_SIZE,0)===16,'Leaked uniform buffer state')
    return pixels
  }
  const center=p=>Array.from(p.slice(4*2080,4*2080+3))
  const initial=render()
  check(center(initial).join()==='255,0,0','Missing red texture')
  const moving=render(false,1),ids=render(true,1)
  check(events.slice(-6).join()==='before shadow1,after shadow1,before color1,after color1,before id1,after id1','Hooks '+events)
  check(Math.abs(center(moving)[0]-128)<=1 && Math.abs(center(moving)[2]-128)<=1,'Time uniform')
  let visible=0,changed=0
  for (let i=0;i<ids.length;i+=4) {
    const match=ids[i]===18 && ids[i+1]===52 && ids[i+2]===86
    check(match===(moving[i]>0),'Different ID silhouette')
    if (match) visible++
    if (match!==(initial[i]>0)) changed++
  }
  check(visible>800 && visible<1150 && changed>100,'Expected displacement and discard')
  renderer.setBlock('Frame',[0.5,1,1,1])
  renderer.setUniform('blendFactor',[0.5])
  check(Math.abs(center(render())[0]-64)<=1,'Block and uniform updates')
  check(resourceCounts(gl).programs===1,'Uniform change recompiled program')
  rejects(()=>renderer.replaceShader({...shader,fragment:broken}),'fragment',/2 \| .*unknownColor/)
  rejects(()=>renderer.replaceShader({...shader,vertex:'void main(){missing();}'}),'vertex',/1 \| void/)
  rejects(()=>renderer.replaceShader({...shader,fragment:'in vec2 height; void main(){pixel=vec4(height,0.,1.);}'}),'link',/vertex[\s\S]*fragment[\s\S]*1 \| in vec2/)
  rejects(()=>renderer.replaceShader({...shader,blocks:[{name:'Frame',data:[1]}]}),'binding',/needs 4/)
  rejects(()=>renderer.replaceShader({...shader,uniforms:[]}), 'binding',/Missing uniform/)
  check(Math.abs(center(render())[0]-64)<=1,'Failed edit changed working program')
  renderer.replaceShader({...shader,defines:[{name:'EDGE',value:'0.7'}]})
  check(resourceCounts(gl).programs===2 && center(render())[0]===0,'Define edit reused stale program')
  other.dispose()
  check(JSON.stringify(resourceCounts(gl))===JSON.stringify(before),'Failed edit or shared program leaked resources')
  list.draws[0].beforeDraw=null
  renderer.replaceShader({raw:true,output:'fragColor',
    vertex:'#version 300 es\nin vec3 position;void main(){gl_Position=vec4(position,1.);}',
    fragment:'#version 300 es\nprecision highp float;\nout vec4 fragColor;void main(){fragColor=vec4(0.,1.,0.,1.);}'})
  check(center(render()).join()==='0,255,0' && center(render(true)).join()==='18,52,86','Raw color or ID')
  gl.deleteBuffer(external)
  list.dispose()
  list.dispose()
  check(gl.getError()===gl.NO_ERROR,'GL error')
  return {visible,changed,counts:resourceCounts(gl)}
}

const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const result=await page.evaluate(verify,readFileSync('tests/fixtures/shaders/broken.frag','utf8'))
  assert(Object.values(result.counts).every(v=>v===0))
  console.log('Programmable draw, displacement, ID, uniforms, hooks, diagnostics, edits and disposal passed',result)
} finally { await browser?.close();server.close() }
