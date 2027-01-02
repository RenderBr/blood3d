import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {serve} from '../tools/server.mjs'

const path=file=>resolve('out/xr-test',file)
const read=file=>readFileSync(file,'utf8')
const fixture=JSON.parse(read('tests/fixtures/xr/recording.json'))
function build(){
  mkdirSync(path('gallery'),{recursive:true})
  cpSync('src',path('blood3d/src'),{recursive:true})
  cpSync('package.lock',path('package.lock'))
  cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
  cpSync('examples/browser/xr/main.blood',path('gallery/main.blood'))
  const manifest=read('package.blood'),pin=manifest.match(/toolchain: "[^"]+"/)[0]
  writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
  writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
  execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
    cwd:path('gallery'),windowsHide:true,stdio:'inherit'
  })
}

// The transport below models device events. Rendering, projection layer
// attachments, viewport isolation, readback and restoration use real WebGL2.
async function verify(recorded){
  const {createXR}=await import('/xr.js')
  const {makeRenderer,readPixels,backend}=await import('/world.js')
  const check=(ok,message)=>{if(!ok)throw Error(message)}
  async function rejects(fn,pattern){
    try {await fn()}catch(e){check(pattern.test(e.message),e.message);return}
    throw Error('Expected rejection '+pattern)
  }
  const canvas=Object.assign(document.createElement('canvas'),{width:128,height:64})
  const gl=canvas.getContext('webgl2',{alpha:true,depth:true,antialias:false})
  const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,1.56,-.5,1]
  const vertices=new Float32Array([-.14,-.14,0,0,0,1, .14,-.14,0,0,0,1, .14,.14,0,0,0,1, -.14,.14,0,0,0,1])
  const draws=[{id:'marker',code:1,shape:'quad',matrix:new Float32Array(matrix),color:[1,0,0],idColor:[0,0,1],unlit:true}]
  const world={fast:false,geometry:new Map([['quad',{vertices,indices:new Uint16Array([0,1,2,0,2,3])}]]),
    scene:{lighting:{ambient:.3,directional:.7,toward_light:[0,0,1],background:0x112233}}}
  const renderer=makeRenderer(canvas,world,draws)
  const pixels=()=>readPixels(gl)
  const got=[],states=[],errors=[],depth=[]
  function receive(packet){
    got.push(structuredClone(packet))
    for(const action of packet.actions) {
      check(action.input.id===packet.inputs[0].id,'action lost source')
      if(action.type==='select')renderer.draws[0].matrix[12]=packet.inputs[0].grip[12]/4
      if(action.type==='squeeze')renderer.draws[0].matrix[13]=1.61
    }
  }
  const original=recorded.views[0]
  renderer.draw(original)
  const mono=pixels()
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  const source=recorded.inputs[0]
  const hand={targetRaySpace:source.ray,gripSpace:source.grip,handedness:source.handedness,targetRayMode:source.mode,
    profiles:source.profiles,gamepad:{buttons:source.buttons,axes:source.axes},hand:new Map([['index-finger-tip',source.joints[0].matrix]])}
  const pose=matrix=>({transform:{matrix}})
  const asView=v=>({eye:v.eye,projectionMatrix:v.projection,viewport:v.viewport,
    transform:{inverse:{matrix:v.view},position:{x:v.position[0],y:v.position[1],z:v.position[2]}}})
  const views=recorded.views.map(asView)
  const plane={planeSpace:identity,lastChangedTime:50,orientation:'horizontal',
    polygon:[{x:0,y:0,z:0},{x:1,y:0,z:0},{x:0,y:0,z:1}]}
  let calls=0,hitCancelled=0,ended=0,session,prevent=false,features=[],requested,missingSpace=false
  const vector={x:0,y:1,z:0}
  const frame={
    getViewerPose:()=>({views}),
    getPose:pose,
    predictedDisplayTime:106,
    getJointPose:x=>{calls++;return {...pose(x),radius:.009}},
    getHitTestResults:()=>{calls++;return [{getPose:()=>pose(recorded.hits[0])}]},
    get detectedPlanes(){calls++;return [plane]},
    getLightEstimate:()=>{calls++;return {primaryLightDirection:vector,primaryLightIntensity:vector,sphericalHarmonicsCoefficients:new Float32Array(27)}},
    getDepthInformation:()=>{calls++;return {width:4,height:2,rawValueToMeters:.001,
      normDepthBufferFromNormView:{matrix:identity},getDepthInMeters:()=>1.3}}
  }
  class Session extends EventTarget {
    enabledFeatures=features
    depthUsage='cpu-optimized'
    inputSources=[hand]
    async requestReferenceSpace(name){
      if(missingSpace)throw Error('No reference space')
      return {name}
    }
    async requestHitTestSource(){return {cancel(){hitCancelled++}}}
    async requestLightProbe(){return {}}
    updateRenderState(x){this.renderState=x}
    requestAnimationFrame(cb){this.cb=cb;return 7}
    cancelAnimationFrame(id){check(id===7,'bad cancellation');this.cb=null}
    async end(){ended++;this.dispatchEvent(new Event('end'))}
    send(type,time){this.dispatchEvent(Object.assign(new Event(type),{inputSource:hand,frame}))}
  }
  const xr={isSessionSupported:async mode=>mode==='immersive-ar',
    requestSession:async(mode,opts)=>{
      requested=opts
      if(prevent)throw new DOMException('Permission declined','NotAllowedError')
      return session=new Session()
    }}
  class Layer {
    framebuffer=null
    getViewport(view){return view.viewport}
  }
  function attachment(format){
    const t=gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D,t)
    gl.texStorage2D(gl.TEXTURE_2D,1,format,128,64)
    return t
  }
  const colorTexture=attachment(gl.RGBA8),depthStencilTexture=attachment(gl.DEPTH_COMPONENT24)
  gl.bindTexture(gl.TEXTURE_2D,null)
  let layerFails=false
  class Binding {
    createProjectionLayer(){if(layerFails)throw Error('No projection layer');return {}}
    getViewSubImage(_,v){return {colorTexture,depthStencilTexture,viewport:v.viewport}}
  }
  // The native GL method rejects calls without a real XR device. Only mock
  // negotiation, never the actual draw calls.
  gl.makeXRCompatible=async()=>{}
  const manager=createXR({renderer,xr,Layer,Binding,onFrame:receive,onState:phase=>states.push(phase),
    onError:e=>errors.push(e.message),onDepth:(view,info)=>depth.push([view.eye,info.getDepthInMeters(.5,.5)])})
  check(await manager.supported('immersive-ar') && !await manager.supported('immersive-vr'),'support probe')
  gl.viewport(2,4,90,55)
  gl.scissor(2,4,90,55)
  manager.replay(recorded)
  const before=pixels()
  const centroid=(x0,data)=>{
    let count=0,sum=0
    for(let y=0;y<64;y++)for(let x=0;x<64;x++) {
      const i=(128*y+x+x0)*4
      if(data[i]===255){count++;sum+=x}
    }
    check(count>=280&&count<=370,'marker coverage')
    return sum/count
  }
  const left=centroid(0,before),right=centroid(64,before)
  check(left-right>=3 && left-right<=5 && left>36,'stereo or action mapping failed')
  check(before[3]===0,'expected transparent AR clear')
  check(!gl.isEnabled(gl.SCISSOR_TEST)&&String(gl.getParameter(gl.VIEWPORT))==='2,4,90,55'&&
    String(gl.getParameter(gl.SCISSOR_BOX))==='2,4,90,55','eye state leaked')
  const same=(a,b)=>a.every((v,i)=>v===b[i])
  renderer.draws[0].matrix.set(matrix)
  renderer.draw(original)
  check(same(mono,pixels()),'ordinary rendering did not restore')
  await rejects(()=>manager.replay({...recorded,views:[{...original,viewport:{x:0,y:0,width:150,height:10}}]}),/rectangle/)
  prevent=true
  await rejects(()=>manager.start('immersive-vr'),/Permission declined/)
  check(manager.state==='idle'&&!manager.session,'denial left a live session')
  prevent=false
  missingSpace=true
  await rejects(()=>manager.start('immersive-vr'),/reference space/)
  check(ended===1&&manager.state==='idle','reference failure leaked session')
  missingSpace=false
  const options={space:'local-floor',features:['hand-tracking','hit-test','plane-detection','depth-sensing','light-estimation','layers']}
  const base=await manager.start('immersive-vr',options)
  check(manager.space.name==='local-floor'&&requested.requiredFeatures[0]==='local-floor','reference space missing')
  check(requested.depthSensing.usagePreference[0]==='cpu-optimized','depth request')
  check(base.layer==='base'&&!base.features.length&&Object.keys(base.unavailable).length===6,'missing feature gate')
  await rejects(()=>manager.start('immersive-vr'),/already active/)
  await rejects(()=>manager.replay(recorded),/Stop/)
  session.cb(20,frame)
  check(calls===0&&pixels()[3]===255,'unsupported feature used or opaque VR clear lost')
  session.cb(21,{getViewerPose:()=>null})
  session.cb(60,frame)
  check(got.at(-1).delta_ms===0,'pose recovery timing')
  await manager.end()
  check(!session.cb&&manager.state==='idle','loop did not stop')
  features=options.features
  const info=await manager.start('immersive-ar',options)
  check(info.layer==='projection'&&info.features.length===6,'projection setup')
  for(const type of ['selectstart','select','selectend','squeezestart','squeeze','squeezeend'])session.send(type,99)
  session.cb(100,frame)
  check(!errors.length,errors.join())
  const first=got.at(-1)
  check(first.actions.length===6 && first.actions[0].input.joints[0].radius===.009,'actions and joints')
  check(first.inputs[0].axes[1]===.6&&first.inputs[0].grip[12]===.21,'controller mapping')
  check(first.hits[0][14]===-1&&first.planes[0].polygon[2][2]===1,'planes and hits')
  check(first.lighting.coefficients.length===27&&depth.length===2&&depth[0][1]===1.3,'lighting and depth')
  check(first.views[1].depth.width===4&&first.predicted_ms===106,'frame metadata')
  const fbo=gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER,fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,colorTexture,0)
  const after=pixels(),changed=before.findIndex((v,i)=>v!==after[i])
  check(changed===-1,'device and replay images differ '+[changed,before[changed],after[changed],centroid(0,before),centroid(0,after)])
  gl.bindFramebuffer(gl.FRAMEBUFFER,null)
  gl.deleteFramebuffer(fbo)
  session.cb(117,frame)
  check(got.at(-1).delta_ms===17&&!got.at(-1).actions.length&&got.at(-1).planes[0].id===first.planes[0].id,'frame sequencing')
  const expired=session.cb
  await session.end()
  const n=got.length
  expired(130,frame)
  check(got.length===n&&hitCancelled===1,'external end did not clean up')
  renderer.draws[0].matrix.set(matrix)
  manager.replay(JSON.parse(JSON.stringify(first)))
  check(same(before,pixels()),'round trip replay changed pixels')
  layerFails=true
  const fallback=await manager.start('immersive-vr',{features:['layers']})
  check(fallback.layer==='base'&&fallback.unavailable.layers,'layer fallback')
  await manager.dispose()
  await rejects(()=>manager.start('immersive-vr'),/disposed/)
  check(!errors.length&&manager.state==='disposed'&&ended===4&&gl.getError()===gl.NO_ERROR,'cleanup')
  gl.deleteTexture(colorTexture)
  gl.deleteTexture(depthStencilTexture)
  renderer.dispose()
  return {backend:backend(gl),left,right,states,depth,hardware:{headset:'untested',ar_device:'untested'}}
}

build()
const {server,url}=await serve()
let browser
try {
  const chrome=process.argv.includes('--chrome')
  browser=await chromium.launch(chrome?{channel:'chrome'}:{})
  const page=await browser.newPage({viewport:{width:768,height:512}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(url,r=>r.fulfill({body:'<!doctype html>',contentType:'text/html'}))
  await page.goto(url)
  const report=await page.evaluate(verify,fixture)
  report.browser=browser.version()
  await page.close()
  const offline=await browser.newPage({offline:true,viewport:{width:768,height:512}})
  offline.on('pageerror',e=>errors.push(e.message))
  offline.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url())})
  await offline.goto(pathToFileURL(path('gallery/scene.html')).href)
  await offline.waitForSelector('body[data-frame]')
  assert.equal(await offline.getAttribute('body','data-frame'),'ready',await offline.innerText('output'))
  await offline.click('#pause')
  await offline.click('#reset')
  assert.equal(await offline.innerText('#pause'),'Resume')
  const mono=await offline.screenshot({path:path('mono.png')})
  await offline.click('#stereo')
  const stereo=await offline.screenshot({path:path('stereo.png')})
  assert(!mono.equals(stereo))
  await offline.setViewportSize({width:390,height:844})
  assert(await offline.evaluate(()=>document.body.scrollWidth<=innerWidth))
  await offline.click('#stereo')
  await offline.click('#pause')
  assert.equal(await offline.innerText('#pause'),'Pause')
  assert.deepEqual(errors,[])
  writeFileSync(path(chrome?'chrome.json':'chromium.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Offline mono, stereo, resize and deterministic mock XR passed',report)
} finally {await browser?.close();server.close()}
