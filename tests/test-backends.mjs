import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {serve} from '../tools/server.mjs'

const path=name=>resolve('out/backend-tests',name)
function build() {
  mkdirSync(path('gallery'),{recursive:true})
  cpSync('src',path('blood3d/src'),{recursive:true})
  cpSync('package.lock',path('package.lock'))
  cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
  cpSync('examples/browser/backends/main.blood',path('gallery/main.blood'))
  const manifest=readFileSync('package.blood','utf8')
  const pin=manifest.match(/toolchain: "[^"]+"/)[0]
  writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
  writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
  execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
    cwd:path('gallery'),windowsHide:true,stdio:'inherit'
  })
}

build()

async function verify() {
  const {createBackend}=await import('/backends.js')
  const check=(ok,message)=>{if(!ok)throw Error(message)}
  async function rejects(fn,match) {
    try {await fn()} catch(error) {check(match.test(error.message),error.message);return}
    throw Error('Expected rejection '+match)
  }
  // Non-aligned rows exercise staging padding. Even sizes keep pixel
  // centers away from the nearest-filter discontinuity at UV = 0.5.
  const w=68,h=52
  const canvas=()=>Object.assign(document.createElement('canvas'),{width:w,height:h})
  const model=(x=0,y=0,z=0,k=1)=>new Float32Array([k,0,0,0,0,k,0,0,0,0,1,0,x,y,z,1])
  const frame={projection:model(),view:model()}
  const world={geometry:new Map(),scene:{lighting:{toward_light:[0,0,1],ambient:.25,directional:.75,background:0x090711}}}
  const plane={
    vertices:new Float32Array([-1,-1,0,0,0,1, 1,-1,0,0,0,1, 1,1,0,0,0,1,-1,1,0,0,0,1]),
    indices:new Uint16Array([0,1,2,0,2,3]),
    uv:new Float32Array([0,1,1,1,1,0,0,0])
  }
  world.geometry.set('quad',plane)
  world.geometry.set('flipped',{...plane,indices:new Uint32Array([2,1,0,3,2,0])})
  world.geometry.set('triangle',{...plane,indices:new Uint16Array([0,1,2])})
  const texture={width:2,height:2,data:new Uint8Array([180,92,41,255,23,99,212,255, 55,191,99,255,248,212,112,255])}
  const draw=(code,matrix,shape='quad',color=[1,1,1])=>({shape,code,matrix,color})
  const draws=[
    {...draw(0x111122,model(.08,-.1,-.8,.18)),texture:{width:1,height:1,data:new Uint8Array([55,55,55,255]),space:'linear'}},
    {...draw(0x142536,model(0,0,.3,.84)),texture},
    draw(3,model(0,0,-.9),'flipped'),
    draw(4,model(0,0,-1.1)),
    draw(5,model(0,0,1.1)),
    draw(6,model(-.68,.65,-.7,.1),'triangle',[1,0,1])
  ]
  const errors=[]
  const observe=engine=>engine.device?.addEventListener('uncapturederror',e=>errors.push(e.error.message))
  const result={hardware:'untested'}
  const compare=(a,b,tolerance=0)=>{
    check(a.length===b.length,'readback length changed')
    let max=0
    for(let i=0;i<a.length;i++)max=Math.max(max,Math.abs(a[i]-b[i]))
    check(max<=tolerance,'pixel mismatch '+max+' > '+tolerance)
    return max
  }
  const inspect=(data,x,y,color,tolerance=0)=>{
    const index=(y*w+x)*4
    const pixel=data.slice(index,index+4)
    try{compare(pixel,[...color,255],tolerance)}
    catch{throw Error('unexpected pixel '+x+','+y+' '+[...pixel]+' expected '+color)}
  }
  async function shared(engine) {
    observe(engine)
    const {capabilities}=engine
    await engine.prepare(world,draws)
    await rejects(()=>engine.readPixels(),/submit/)
    await rejects(()=>engine.draw(frame,{blend:true}),/unsupported/)
    await rejects(()=>engine.prepare(world,[draws[0],draws[0]]),/unique/)
    await rejects(()=>engine.prepare(world,[{...draws[0],texture:{...texture,width:3}}]),/RGBA8/)
    const {pixels, ...profile}=await engine.profile(frame)
    check(profile.synchronized_ms>=profile.submission_ms && profile.submission_ms>=0,'CPU profiling')
    check(profile.gpu_ms===null||profile.gpu_ms>=0,'timer validity')
    inspect(pixels,1,1,[9,7,17])
    inspect(pixels,18,11,[180,92,41],1)
    inspect(pixels,52,11,[23,99,212],1)
    inspect(pixels,18,41,[55,191,99],1)
    inspect(pixels,52,41,[248,212,112],1)
    inspect(pixels,34,27,[128,128,128],1)
    inspect(pixels,12,10,[255,0,255])
    engine.draw(frame,{ids:true})
    const ids=await engine.readPixels()
    inspect(ids,1,1,[0,0,0]);inspect(ids,18,11,[20,37,54]);inspect(ids,34,27,[17,17,34])
    inspect(ids,12,10,[0,0,6])
    engine.canvas.width=79
    engine.draw(frame)
    check((await engine.readPixels()).length===79*h*4,'resize failed')
    engine.canvas.width=w
    engine.draw(frame)
    compare(await engine.readPixels(),pixels)
    return {pixels,ids,details:{capabilities,profile}}
  }
  await rejects(()=>createBackend({backend:'webgpu',gpu:null}),/no WebGPU adapter/)
  await rejects(()=>createBackend({backend:'webgpu',samples:2}),/MSAA/)
  await rejects(()=>createBackend({backend:'metal'}),/choose auto/)
  const unavailable=await createBackend({canvas:canvas(),gpu:null})
  check(unavailable.kind==='webgl2' && unavailable.capabilities.fallback,'missing fallback')
  unavailable.dispose()
  const denied=await createBackend({canvas:canvas(),gpu:{requestAdapter:async()=>({features:new Set(),
    requestDevice:async()=>{throw Error('Device unavailable')}})}})
  check(denied.kind==='webgl2'&&denied.capabilities.fallback==='Device unavailable','requestDevice rejection')
  denied.dispose()
  const forced=await createBackend({canvas:canvas(),backend:'webgl2',cull:'back',
    gpu:{requestAdapter:()=>{throw Error('should not access GPU')}}})
  check(!forced.capabilities.fallback,'forced GL must skip WebGPU')
  const oracle=await shared(forced)
  result.webgl2=oracle.details
  const ext=forced.gl.getExtension('WEBGL_lose_context')
  check(ext,'no WEBGL_lose_context')
  const lost=new Promise(resolve=>forced.canvas.addEventListener('webglcontextlost',resolve,{once:true}))
  ext.loseContext()
  await lost
  check(forced.state==='lost','lost state missing')
  const restored=new Promise(resolve=>forced.canvas.addEventListener('webglcontextrestored',resolve,{once:true}))
  await new Promise(resolve=>setTimeout(resolve,80))
  ext.restoreContext()
  await restored
  const revived=await forced.recover()
  revived.draw(frame)
  compare(await revived.readPixels(),oracle.pixels)
  revived.dispose();revived.dispose()
  await rejects(()=>revived.draw(frame),/disposed/)
  const request={canvas:canvas(),cull:'back',samples:4}
  const aaGL=await createBackend({...request,backend:'webgl2'})
  const aa=await shared(aaGL)
  compare(aa.ids,oracle.ids)
  check(aa.pixels.some((v,i)=>v!==oracle.pixels[i]),'4x MSAA produced no edge change')
  aaGL.dispose()
  const auto=await createBackend({canvas:canvas(),cull:'back'})
  result.selection=auto.kind
  if(auto.device) {
    const paired=await shared(auto)
    result.webgpu=paired.details
    result.maxColorDifference=compare(paired.pixels,oracle.pixels,2)
    result.maxIDDifference=compare(paired.ids,oracle.ids)
    const info=auto.capabilities.adapter
    if(info.isFallbackAdapter===false && info.vendor && !/swiftshader|software/i.test(JSON.stringify(info)))result.hardware='tested'
    auto.device.destroy()
    await auto.device.lost
    check(auto.state==='lost','WebGPU loss undetected')
    const retry=await auto.recover()
    check(retry.kind==='webgpu','WebGPU recovery failed')
    retry.draw(frame,{ids:true})
    compare(await retry.readPixels(),oracle.ids)
    retry.device.destroy()
    await retry.device.lost
    const alternate=await retry.recover({gpu:null})
    alternate.draw(frame,{ids:true})
    check(alternate.kind==='webgl2'&&alternate.capabilities.fallback,'loss fallback failed')
    compare(await alternate.readPixels(),oracle.ids)
    alternate.dispose()
    const aaGPU=await createBackend({canvas:canvas(),backend:'webgpu',cull:'back',samples:4})
    const aaPaired=await shared(aaGPU)
    compare(aaPaired.ids,oracle.ids)
    check(aaPaired.pixels.some((v,i)=>v!==paired.pixels[i]),'WebGPU MSAA did not resolve')
    aaGPU.dispose()
  } else result.fallback=auto.capabilities.fallback
  auto.dispose()
  check(!errors.length,errors.join('\n'))
  return result
}

const {server,url}=await serve()
const hardware=process.argv.includes('--chrome')
let browser
try {
  browser=await chromium.launch(hardware?{channel:'chrome'}:{})
  const page=await browser.newPage({viewport:{width:768,height:512}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',m=>{if(m.type()==='error')console.error(m.text())})
  await page.route(url,r=>r.fulfill({body:'<!doctype html>',contentType:'text/html'}))
  await page.goto(url)
  const result=await page.evaluate(verify)
  result.browser=browser.version()
  console.log('Shared render tests',result)
  if(process.argv.includes('--require-hardware'))assert.equal(result.hardware,'tested')
  await page.goto(pathToFileURL(path('gallery/scene.html')).href)
  const ready=async kind=>{
    await page.waitForSelector('body[data-frame=ready],body[data-frame=error]')
    assert.equal(await page.locator('body').getAttribute('data-frame'),'ready',await page.innerText('output'))
    assert.equal(await page.locator('body').getAttribute('data-backend'),kind)
  }
  await ready(result.selection)
  await page.click('#orbit')
  await page.click('#reset')
  await page.click('#profile')
  await page.waitForSelector('#profile:enabled')
  const profile=await page.innerText('output')
  assert.match(profile,/CPU .* GPU/)
  result.sceneProfile=profile
  if(result.selection==='webgl2'){
    await page.selectOption('#backend','webgpu')
    await page.waitForSelector('#backend:enabled')
    await ready('webgl2')
    assert.match(await page.innerText('output'),/Kept WebGL2/)
  }
  await page.click('#ids')
  await page.evaluate(async()=>{window.originalIDs=await window.blood3dBackend.renderer.readPixels()})
  await page.selectOption('#backend','webgl2')
  await page.waitForSelector('body[data-frame=ready][data-backend=webgl2]')
  await ready('webgl2')
  const changed=await page.evaluate(async()=>{
    const gl=await window.blood3dBackend.renderer.readPixels(),ids=window.originalIDs
    let count=0
    for(let i=0;i<gl.length;i+=4)if(gl[i]!==ids[i]||gl[i+1]!==ids[i+1]||gl[i+2]!==ids[i+2])count++
    return count
  })
  result.orbitIDPixelsChanged=changed
  assert(changed<=768*512*.002,'excessive ID disagreement '+changed)
  // A user-facing page must install the replacement canvas after loss.
  await page.evaluate(()=>{
    window.retiredCanvas=document.querySelector('canvas')
    window.blood3dBackend.renderer.gl.getExtension('WEBGL_lose_context').loseContext()
  })
  await page.waitForFunction(()=>document.querySelector('canvas')!==window.retiredCanvas)
  await ready('webgl2')
  assert.equal(await page.getAttribute('#ids','aria-pressed'),'true')
  assert(await page.evaluate(async()=>{
    const next=await window.blood3dBackend.renderer.readPixels()
    return next.some((v,i)=>i%4!==3&&v!==0)
  }))
  await page.click('#ids')
  await page.click('#profile')
  await page.waitForFunction(()=>document.querySelector('output').textContent.includes('CPU'))
  assert.deepEqual(errors,[])
  writeFileSync(path(hardware?'chrome.json':'chromium.json'),JSON.stringify(result,null,2)+'\n')
  console.log('Standalone selection, orbit, ID switch and profiling passed',changed)
} finally {await browser?.close();server.close()}
