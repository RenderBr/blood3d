import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { BrightnessContrastShader } from 'three/addons/shaders/BrightnessContrastShader.js'
import { LuminosityShader } from 'three/addons/shaders/LuminosityShader.js'
import { serve } from '../tools/server.mjs'

async function verify({contrastShader,monoShader}) {
  const {makePassRenderer}=await import('/passes.js')
  const {context,backend}=await import('/world.js')
  const {resourceCounts}=await import('/resources.js')
  const T=await import('/three.module.js')
  const check=(ok,label)=>{if(!ok) throw Error(label)}
  const equal=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i])
  function reject(fn,re) {
    try {fn()} catch(e) {if(re.test(e.message))return; throw e}
    throw Error('Expected rejection '+re)
  }
  const canvas=Object.assign(document.createElement('canvas'),{width:96,height:64})
  const gl=context(canvas)
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  const camera={view:identity,projection:identity}
  const mesh={buffers:[{data:[-1,-1,0,1,-1,0,1,1,0,-1,1,0]}],
    attributes:[{name:'position',buffer:0,size:3}],indices:[0,1,2,0,2,3]}
  const vertex='void main(){gl_Position=vec4(position,1.);}'
  const fragment=`
    void main(){
      bool fg=gl_FragCoord.x+gl_FragCoord.y*.7<64.;
      vec3 c=fg?vec3(.95,.45,.25):vec3(.022,.14,.25);
      gl_FragDepth=fg?.25:.75;
      pixel=vec4(c*float(time<2.),1.);
    }`
  const pass={draws:[{geometry:0,code:0x123456,shader:{vertex,fragment}}]}
  const mask={draws:[{geometry:0,code:1,shader:{vertex,fragment:
    'void main(){pixel=vec4(float(gl_FragCoord.x<48.),0.,0.,1.);}'}}]}
  const create=(post,passes=[mask,pass])=>makePassRenderer(canvas,{geometry:[mesh],passes,post:{output:'linear',...post}})
  const draw=(renderer,time=1,ids=false,view=camera)=>{
    renderer.time=time
    check(renderer.draw(view,ids),'draw failed')
    const pixels=new Uint8Array(canvas.width*canvas.height*4)
    gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    check(!gl.getError(),'WebGL error')
    return pixels
  }
  const noLeaks=()=>check(Object.values(resourceCounts(gl)).every(v=>v===0),'resource leak '+JSON.stringify(resourceCounts(gl)))
  reject(()=>create({effects:[{kind:'absent'}]}),/unknown effect/)
  reject(()=>create({effects:[{kind:'grade',mask:1}]}),/mask/)
  reject(()=>create({effects:[{kind:'grade',decay:NaN}]}),/controls/)
  reject(()=>create({effects:[]},[{draws:[{geometry:0,material:{tone_mapping:'aces'}}]}]),/tone map/)
  noLeaks()

  // Earlier color targets must stay linear when fed to a later surface.
  const panel={...mesh,buffers:[...mesh.buffers,{data:[0,0,1,0,1,1,0,1]}],
    attributes:[...mesh.attributes,{name:'uv',size:2,buffer:1}]}
  const copy=makePassRenderer(canvas,{geometry:[panel],post:{effects:[],output:'srgb'},passes:[
    {draws:[{geometry:0,unlit:true,state:{base_color:[.25,.25,.25]}}]},
    {draws:[{geometry:0,source:0}]}
  ]})
  check(Math.abs(draw(copy)[0]-137)<=1,'intermediate color was display encoded twice')
  copy.dispose()
  noLeaks()
  const renderer=create({effects:[]})
  const {post}=renderer
  const original=draw(renderer)
  const ids=draw(renderer,1,true)
  check(equal(ids.slice(0,3),[18,52,86]),'unexpected ID color')
  gl.enable(gl.SCISSOR_TEST)
  gl.scissor(1,2,3,4)
  gl.colorMask(false,true,false,true)
  gl.activeTexture(gl.TEXTURE4)
  const sentinel=gl.createSampler()
  gl.bindSampler(4,sentinel)
  const controls=[
    {kind:'bloom',threshold:.15,radius:4},{kind:'outline',color:[1,0,0],threshold:.3,radius:1},
    {kind:'fxaa'},{kind:'dof',focus:.25,radius:5},{kind:'grade',contrast:.75},
    {kind:'custom',fragment:'vec3 effect(vec2 p,vec3 c){return c.bgr*time;}'}
  ]
  const changed={}
  for(const e of controls) {
    post.replace([e])
    const edited=draw(renderer)
    changed[e.kind]=edited.reduce((n,x,i)=>n+Number(original[i]!==x),0)
    check(changed[e.kind]>0,'inactive '+e.kind)
    check(equal(edited,draw(renderer)),'fixed-time mismatch '+e.kind)
    check(equal(ids,draw(renderer,1,true)),'post modified IDs '+e.kind)
    post.enabled=false
    check(equal(original,draw(renderer)),'bypass '+e.kind)
    post.enabled=true
  }
  check(gl.isEnabled(gl.SCISSOR_TEST) && equal(gl.getParameter(gl.SCISSOR_BOX),[1,2,3,4]) &&
    gl.getParameter(gl.SAMPLER_BINDING)===sentinel && gl.getParameter(gl.ACTIVE_TEXTURE)===gl.TEXTURE4 &&
    equal(gl.getParameter(gl.COLOR_WRITEMASK),[false,true,false,true]),'GL state leaked')
  gl.bindSampler(4,null)
  gl.deleteSampler(sentinel)
  gl.disable(gl.SCISSOR_TEST)
  gl.colorMask(true,true,true,true)
  const maskTest={kind:'grade',color:[0,0,0],mask:0}
  post.replace([maskTest])
  const half=draw(renderer)
  const last=95*4
  check(half[0]===0 && half[last]===original[last],'mask coverage')
  post.replace([{...maskTest,invert_mask:true}])
  const inverted=draw(renderer)
  check(inverted[0]===original[0] && inverted[last]===0,'inverted mask')
  post.replace(controls)
  const combined=draw(renderer)
  post.replace([...controls].reverse())
  check(!equal(combined,draw(renderer)),'pass order')
  post.replace(controls)
  check(equal(combined,draw(renderer)),'restoring order')
  const before=resourceCounts(gl)
  reject(()=>post.replace([{kind:'custom',fragment:'invalid code'}]),/custom/)
  check(equal(combined,draw(renderer)) && JSON.stringify(resourceCounts(gl))===JSON.stringify(before),'failed replacement')
  post.replace([{...controls[0],enabled:false}])
  check(equal(original,draw(renderer)),'disabled effect')
  post.replace([{kind:'afterimage',decay:.5}])
  const peak=draw(renderer)[0]
  reject(()=>post.replace([{kind:'custom',fragment:'invalid code'}]),/custom/)
  check(Math.abs(draw(renderer,2)[0]-peak*.5)<2,'missing afterimage')
  post.reset()
  check(draw(renderer,3)[0]===0,'history after explicit cut')
  draw(renderer)
  const cut={...camera,view:[...identity]}
  cut.view[12]=.3
  check(draw(renderer,2,false,cut)[0]===0,'history after view change')
  draw(renderer)
  post.enabled=false
  post.enabled=true
  check(draw(renderer,2)[0]===0,'history after toggle')
  draw(renderer)
  canvas.width=80
  check(draw(renderer,2)[0]===0,'history after resize')
  canvas.width=96
  draw(renderer)

  // Identical input bytes and fixed time for r188's real ShaderMaterial passes.
  const reference=new T.WebGLRenderer({antialias:false})
  reference.setSize(canvas.width,canvas.height)
  const quad=new T.PlaneGeometry(2,2)
  const ortho=new T.OrthographicCamera(-1,1,1,-1,0,2)
  const texture=new T.DataTexture(original,96,64)
  texture.needsUpdate=true
  const targets=[0,1].map(()=>new T.WebGLRenderTarget(96,64,{depthBuffer:false}))
  const maxErrors=[]
  const contrast={kind:'grade',contrast:.75}, mono={kind:'grade',saturation:0}
  for(const chain of [[contrast],[mono],[contrast,mono],[mono,contrast]]) {
    let input=texture
    chain.forEach((step,i)=>{
      const spec=step===mono ? monoShader : contrastShader
      const uniforms={tDiffuse:{value:input},contrast:{value:-.25},brightness:{value:0}}
      const mat=new T.ShaderMaterial({vertexShader:spec.vertexShader,fragmentShader:spec.fragmentShader,uniforms})
      reference.setRenderTarget(targets[i])
      reference.render(new T.Mesh(quad,mat),ortho)
      input=targets[i].texture
      mat.dispose()
    })
    const expected=new Uint8Array(original.length)
    reference.readRenderTargetPixels(targets[chain.length-1],0,0,96,64,expected)
    post.replace(chain)
    const error=draw(renderer).reduce((m,x,i)=>Math.max(m,Math.abs(x-expected[i])),0)
    maxErrors.push(error)
    check(error<=1,'r188 grade max error '+error)
  }
  targets.forEach(t=>t.dispose())
  texture.dispose()
  quad.dispose()
  reference.dispose()
  renderer.dispose()
  renderer.dispose()
  reject(()=>post.replace([]),/live chain/)
  noLeaks()

  // HDR survives until a single output conversion. The readback must
  // distinguish 4.0 from clipped 1.0 even when all effects are bypassed.
  const high=create({format:'rgba16f',effects:[],tone_mapping:'reinhard',output:'srgb'},
    [{draws:[{geometry:0,shader:{vertex,fragment:'void main(){pixel=vec4(4.,.5,.1,1.);}'}}]}])
  const srgb=x=>Math.round(255*(1.055*(x/(1+x))**(1/2.4)-.055))
  const mapped=draw(high)
  check(high.passes[0].target.read()[0]===4 && [4,.5,.1].every((x,i)=>Math.abs(mapped[i]-srgb(x))<=1),'double conversion or HDR clipping')
  high.dispose()
  noLeaks()

  // A near object shifts between eyes. The stereo pass never changes the ID pass.
  const perspective=new T.PerspectiveCamera(65,1.5,.1,40)
  const frame={view:identity,projection:perspective.projectionMatrix.elements}
  const object={draws:[{geometry:0,code:0x132436,shader:{
    vertex:'void main(){gl_Position=projectionMatrix*viewMatrix*vec4(position.xy*.6,-2.,1.);}',
    fragment:'void main(){pixel=vec4(1.);}'}}],background:0}
  const eyes=[]
  let centered
  for(const stereo of ['off','parallel','barrier','anaglyph']) {
    const scene=create({effects:[],stereo,eye_separation:.4,convergence:4},[object])
    const image=draw(scene,1,false,frame)
    const id=draw(scene,1,true,frame)
    if(!centered) centered=id
    check(equal(id,centered),'stereo affected ID')
    check(!eyes.some(prior=>equal(prior,image)),'stereo views identical')
    eyes.push(image)
    scene.dispose()
  }
  noLeaks()
  const recover=create({effects:[{kind:'afterimage'}]})
  draw(recover)
  const ext=gl.getExtension('WEBGL_lose_context')
  const wait=type=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Timeout waiting for '+type)),10000)
    canvas.addEventListener(type,()=>{ clearTimeout(timer); resolve() },{once:true})
  })
  const lost=wait('webglcontextlost')
  ext.loseContext()
  await lost
  const restored=wait('webglcontextrestored')
  setTimeout(()=>ext.restoreContext(),30)
  await restored
  check(draw(recover,2)[0]===0,'history after context restore')
  check(equal(draw(recover),original),'recovered frame')
  recover.dispose()
  noLeaks()
  return {backend:backend(gl),changed,maxErrors,counts:resourceCounts(gl)}
}

const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const result=await page.evaluate(verify,{contrastShader:BrightnessContrastShader,monoShader:LuminosityShader})
  assert(result.maxErrors.every(n=>n<=1))
  console.log('Post chain, HDR, stereo, toggles, history, restoration and fixed-time r188 grading passed',result)
} finally {await browser?.close();server.close()}
