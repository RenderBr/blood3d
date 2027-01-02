import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import * as T from 'three'

const work = resolve('out/animation-test')
const path = file => resolve(work,file)
const build = (dir,...args) => execFileSync('blood',[...args,'--frozen','--offline','--db',path('store')],{
  cwd:path(dir), windowsHide:true, stdio:'inherit'
})
mkdirSync(work,{recursive:true})
cpSync('examples/browser/interactive/workspace.blood',path('workspace.blood'))
cpSync('examples/browser/animation',work,{recursive:true})
cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
writeFileSync(path('blood3d/package.blood'),readFileSync('package.blood','utf8').replace(/toolchain: "[^"]+"/,''))
build('motion','build','--target','wasm32-unknown-unknown','--emit','cdylib','--release','-o','../gallery/motion.wasm')
const module = new WebAssembly.Module(readFileSync(path('gallery/motion.wasm')))
assert.deepEqual(WebAssembly.Module.imports(module),[])
assert(WebAssembly.Module.exports(module).some(e=>e.name==='app_camera_offset'))
build('gallery','run')
cpSync('tests/fixtures/animation/probe.blood',path('gallery/main.blood'))
try { build('gallery','run') }
finally { cpSync('examples/browser/animation/gallery/main.blood',path('gallery/main.blood')) }
const native = JSON.parse(readFileSync(path('gallery/native.json')))
const times = [0,.25,1,1.5,2,2.75,3,3.5,4,4.5,5.5,6,7.25,8]
assert.equal(native.length,times.length)

// Independent r188 tracks use the same keys and natural cubic endpoints.
// Use Three's mixer for the crossfade, with both action clocks held at a
// specified local time. No accumulated JS frame deltas enter the reference.
const cubic = (keys,values)=>new T.VectorKeyframeTrack('.position',keys,values,T.InterpolateSmooth).createInterpolant()
const eye = cubic([0,3,5.5,8],[2.5,2.45,6.8, 0,1.7,6.5, -2.8,3,6.1, -3.9,2.1,6.3])
const fov = new T.NumberKeyframeTrack('.fov',[0,4,8],[.73,.79,.73]).createInterpolant()
const keys = [0,1,2,3,4]
const lift = cubic(keys,[0,1.42,0, 0,1.93,0, 0,1.42,0, 0,1.93,0, 0,1.42,0])
const turn = new T.QuaternionKeyframeTrack('.quaternion',keys,
  [.2,0,.4,.89442719, .42426407,.63245553,.14142136,.63245553, .4,.89442719,-.2,0,
   .14142136,.63245553,-.42426407,-.63245553, -.2,0,-.4,-.89442719]).createInterpolant()
const pulse = new T.VectorKeyframeTrack('.scale',[0,2,4],[.46,.46,.46, .34,.34,.34, .46,.46,.46]).createInterpolant()

function reference(t) {
  const local = t%4
  const camera = new T.PerspectiveCamera(T.MathUtils.radToDeg(fov.evaluate(t)[0]),4/3,.1,100)
  camera.position.fromArray(eye.evaluate(t))
  camera.lookAt(0,.82,0)
  camera.updateMatrixWorld()
  const box = new T.Object3D()
  box.position.fromArray(lift.evaluate(local))
  box.quaternion.fromArray(turn.evaluate(local))
  box.updateMatrix()
  const models = [box.matrix.elements]
  for(const sign of [-1,1]) {
    const orb = new T.Object3D()
    const mixer = new T.AnimationMixer(orb)
    const fade = Math.max(0,Math.min(1,(t-2)/4))
    for(const [name,l,r,weight] of [['low',.66,1.74,1-fade],['high',1.65,.75,fade]]) {
      const heights = sign<0 ? [l,1.2,r,1.2,l] : [r,1.2,l,1.2,r]
      const track = new T.VectorKeyframeTrack('.position',keys,heights.flatMap(y=>[1.38*sign,y,0]),T.InterpolateSmooth)
      const action = mixer.clipAction(new T.AnimationClip(name,4,[track])).play()
      action.paused = true
      action.time = local
      action.setEffectiveWeight(weight)
    }
    mixer.update(0)
    orb.scale.fromArray(pulse.evaluate(local))
    orb.updateMatrix()
    models.push([...orb.matrix.elements])
    mixer.uncacheRoot(orb)
  }
  return {models,view:camera.matrixWorldInverse.elements,projection:camera.projectionMatrix.elements}
}

function difference(a,b) {
  assert.equal(a.length,b.length)
  return Math.max(...a.map((x,i)=>Math.abs(x-b[i])))
}

const browser = await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
try {
  const page=await browser.newPage({offline:true,viewport:{width:800,height:600}})
  const errors=[],requests=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>requests.push(r.url()))
  // Observe the real player at the Wasm boundary. Copy data before the
  // next invocation and observe the camera that reached WebGL separately.
  await page.addInitScript(()=>{
    const instantiate=WebAssembly.instantiate
    WebAssembly.instantiate=async(...args)=>{
      const result=await instantiate(...args)
      const app=result.instance?.exports
      if(!app?.app_step) return result
      return { ...result, instance:{exports:{...app,app_step(...params){
        const count=app.app_step(...params)
        if(count) {
          const data=new Float32Array(app.memory.buffer,params[4],17*count)
          window.models=Array.from({length:count},(_,i)=>Array.from(data.slice(17*i+1,17*i+17)))
        }
        return count
      }}}}
    }
    const api=WebGL2RenderingContext.prototype
    const uniforms=new Map()
    const locate=api.getUniformLocation
    const upload=api.uniformMatrix4fv
    api.getUniformLocation=function(program,key) {
      const location=locate.call(this,program,key)
      if(location) uniforms.set(location,key)
      return location
    }
    api.uniformMatrix4fv=function(location,transpose,data,...rest) {
      const key=uniforms.get(location)
      if(key==='viewMatrix' || key==='projectionMatrix') window[key]=Array.from(data)
      return upload.call(this,location,transpose,data,...rest)
    }
  })
  const url=pathToFileURL(path('gallery/scene.html')).href
  await page.goto(url)
  await page.waitForSelector('body[data-frame]',{timeout:10000})
  assert.equal(await page.getAttribute('body','data-frame'),'ready',await page.innerText('output'))
  await page.evaluate(()=>{const p=window.blood3dPlayer;p.pause();p.record()})
  const rows=[]
  for(let i=0;i<times.length;i++){
    const t=times[i]
    const frame=await page.evaluate(async ms=>{
      const p=window.blood3dPlayer
      if(ms) p.advance(ms)
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      return {models:window.models,view:window.viewMatrix,projection:window.projectionMatrix,tick:p.tick}
    },i?(t-times[i-1])*1000:0)
    assert.equal(frame.tick,Math.round(t*60))
    const scene=native[i]
    assert.deepEqual(scene.diagnostics,[])
    const control=reference(t)
    const deltas = (a,b)=>Math.max(...a.map((m,j)=>difference(m,b[j])))
    const expected=scene.objects.slice(0,3).map(o=>o.world)
    const row = {t,nativeWasm:deltas(expected,frame.models),r188:deltas(expected,control.models),
      camera:Math.max(difference(scene.camera.view,frame.view),difference(scene.camera.projection,frame.projection),
        difference(scene.camera.view,control.view),difference(scene.camera.projection,control.projection))}
    assert(Math.max(row.nativeWasm,row.r188,row.camera)<0.00002,JSON.stringify(row))
    rows.push(row)
    if(t===.25 || t===4) await page.screenshot({path:path('sample-'+t+'.png')})
  }
  const replay=await page.evaluate(()=>{
    const p=window.blood3dPlayer
    p.stopRecording()
    p.record()
    p.advance(750)
    const original=p.state()
    p.advance(250)
    document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',keyCode:32}))
    const reversed=p.advance(250)
    const log=p.stopRecording()
    return {original,reversed,slow:p.replay(log,1000/30),fast:p.replay(log,1000/144)}
  })
  assert.equal(replay.reversed[1],-1)
  assert.deepEqual(replay.original.slice(2),replay.reversed.slice(2))
  assert.deepEqual(replay.slow,replay.fast)
  assert.deepEqual(replay.fast,replay.reversed)
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[url])
  writeFileSync(path('results.json'),JSON.stringify({revision:T.REVISION,rows,replay},null,2)+'\n')
  console.table(rows)
} finally { await browser.close() }
