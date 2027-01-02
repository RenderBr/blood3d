import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'

async function verify() {
  const T=await import('/three.module.js')
  const {makeDrawList}=await import('/passes.js')
  const {context,readPixels,backend}=await import('/world.js')
  const {resourceCounts}=await import('/resources.js')
  const size=96
  const canvas=()=>Object.assign(document.createElement('canvas'),{width:size,height:size})
  const target=canvas(),gl=context(target)
  const three=new T.WebGLRenderer({canvas:canvas(),antialias:false})
  three.getContext().disable(three.getContext().DITHER)
  three.outputColorSpace=T.LinearSRGBColorSpace
  const camera=new T.OrthographicCamera(-2,2,2,-2,.1,20)
  camera.position.z=4
  camera.updateMatrixWorld()
  const frame={projection:camera.projectionMatrix.elements,view:camera.matrixWorldInverse.elements}
  const plane=new T.PlaneGeometry(4,4)
  const receiver=new T.Mesh(plane,new T.MeshLambertMaterial())
  const mesh={
    attributes:[{name:'position',size:3,buffer:0},{name:'normal',size:3,buffer:1}],
    buffers:[{data:plane.attributes.position.array},{data:plane.attributes.normal.array}],indices:plane.index.array
  }
  const entry={mesh,code:0x4422aa,receive_shadow:true,maps:{output:'linear'}}
  const check=(condition,message)=>{if(!condition) throw Error(message)}
  const results=[]
  function render(list,ids=false,view=frame) {
    gl.depthMask(true)
    gl.clearColor(0,0,0,1)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    list.submit(view,ids)
    return readPixels(gl)
  }
  function compare(name,list,scene,view=frame,cam=camera) {
    const blood=render(list,false,view)
    three.render(scene,cam)
    const ref=readPixels(three.getContext())
    let max=0,errors=0
    for(let i=0;i<blood.length;i+=4) {
      const d=Math.max(...[0,1,2].map(k=>Math.abs(blood[i+k]-ref[i+k])))
      if(d>1) errors++
      max=Math.max(max,d)
    }
    results.push({name,max,errors})
    return blood
  }
  const same=(a,b)=>a.every((v,i)=>v===b[i])
  const unlit=makeDrawList(target,[entry])
  const expected=render(unlit,true)
  unlit.dispose()
  const sample=(a,x=48,y=48)=>a[(y*size+x)*4]

  const scene=new T.Scene()
  const point=new T.PointLight(0xffffff,3,3,2)
  point.position.set(0,0,1)
  scene.add(receiver,point)
  const list=makeDrawList(target,[entry],{rig:{lights:[{type:'point',position:[0,0,1],intensity:3,distance:3}]}})
  const near=compare('inverse square',list,scene)
  check(sample(near)>200&&sample(near,0,0)<5,'expected radial falloff')
  list.rig.lights[0].position[2]=point.position.z=2
  const far=compare('moving point',list,scene)
  check(sample(far)<sample(near)*.25,'point transform ignored')
  list.dispose()

  const spot=new T.SpotLight(0xffffff,6,5,.72,.4,2)
  spot.position.set(.5,0,1.5)
  const hemi=new T.HemisphereLight(0x336688,0x440000,.5)
  hemi.position.set(0,1,0)
  const fill=new T.AmbientLight(0xffffff,.05)
  const probe=new T.LightProbe()
  probe.sh.coefficients[0].set(.03,.012,.04)
  probe.sh.coefficients[2].set(0,.03,.01)
  scene.remove(point)
  // The reference plane has a constant normal. Evaluate the r188 SH
  // function once and add the resulting irradiance uniformly over it.
  const sh=probe.sh.getIrradianceAt(new T.Vector3(0,0,1),new T.Vector3())
  const bounce=new T.AmbientLight(new T.Color(sh.x,sh.y,sh.z))
  scene.add(spot,hemi,fill,bounce)
  const mixed=makeDrawList(target,[entry],{rig:{
    lights:[{type:'spot',position:[.5,0,1.5],intensity:6,distance:5,angle:.72,penumbra:.4},
      {type:'hemisphere',color:hemi.color.toArray(),ground:hemi.groundColor.toArray(),intensity:.5},
      {type:'ambient',intensity:.05}],
    probe:probe.sh.coefficients.map(c=>c.toArray())
  }})
  compare('spot + hemisphere + ambient + probe',mixed,scene)
  const fogColor=new T.Color(.1,.25,.7)
  scene.fog=new T.Fog(fogColor,1,7)
  mixed.rig.fog={mode:'linear',color:fogColor.toArray(),near:1,far:7,density:.3}
  compare('linear fog',mixed,scene)
  scene.fog=new T.FogExp2(fogColor,.3)
  mixed.rig.fog.mode='exp2'
  compare('exponential fog',mixed,scene)
  check(same(render(mixed,true),expected),'mixed lights or fog changed IDs')
  mixed.dispose()
  scene.remove(spot,hemi,fill,bounce)
  scene.fog=null

  const rect=makeDrawList(target,[entry],{rig:{lights:[{type:'rect',intensity:3,position:[0,0,1],width:2,height:1}]}})
  const front=render(rect)
  check(sample(front)>90&&sample(front,22,48)>sample(front,48,22),'area extent')
  rect.rig.lights[0].target[2]=2
  check(sample(render(rect))===0,'one-sided area light')
  rect.dispose()

  const blocker=new T.Mesh(plane,new T.MeshLambertMaterial({side:T.DoubleSide}))
  blocker.scale.set(.2,.2,1)
  blocker.position.z=1
  blocker.updateMatrix()
  blocker.castShadow=receiver.receiveShadow=true
  const sun=new T.DirectionalLight(0xffffff,Math.PI)
  sun.castShadow=true
  sun.position.set(3,0,4)
  Object.assign(sun.shadow.camera,{left:-4,right:4,top:4,bottom:-4,near:.1,far:10})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(512,512)
  sun.shadow.bias=-.0005
  three.shadowMap.enabled=true
  three.shadowMap.type=T.BasicShadowMap
  scene.add(blocker,sun)
  const caster={...entry,code:0x334455,cast_shadow:true,receive_shadow:false,model:blocker.matrix.elements}
  const dynamic=makeDrawList(target,[entry,caster],{rig:{lights:[{position:sun.position.toArray(),intensity:Math.PI,
    shadow:{span:8,near:.1,far:10,size:512,filter:'hard'}}]}})
  const left=compare('directional shadow',dynamic,scene)
  const ids=render(dynamic,true)
  dynamic.rig.lights[0].position[0]=sun.position.x=-3
  const right=compare('moved shadow',dynamic,scene)
  check(sample(left,30)===0&&sample(right,30)>180&&sample(right,66)===0,'shadow failed to cross the receiver')
  check(same(ids,render(dynamic,true)),'shadow changed IDs')
  dynamic.rig.lights[0].shadow.auto_update=false
  dynamic.draws[1].cast_shadow=false
  check(same(right,render(dynamic)),'manual map cache')
  dynamic.updateShadows()
  check(sample(render(dynamic),66)>180,'manual refresh')
  dynamic.draws[1].cast_shadow=true
  dynamic.updateShadows()
  check(same(right,render(dynamic)),'manual caster update')
  const ext=gl.getExtension('WEBGL_lose_context')
  function event(name,trigger) {
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('Missing event '+name)),5000)
      target.addEventListener(name,()=>{clearTimeout(timeout);resolve()},{once:true})
      trigger()
    })
  }
  // An HDR cube is convolved at most once per context generation, even
  // when several draws, ID queries and rotating views reuse the same rig.
  const hdr={target:'cube',format:'rgba32f',width:8,height:8,data:Array.from({length:6},(_,i)=>
    new Float32Array(Array.from({length:64},()=>[i===4?4:.25,1,.5,1]).flat()))}
  const filtered=makeDrawList(target,[entry],{rig:{environment:hdr,environment_intensity:.25}})
  let triangles=0
  const arrays=gl.drawArrays
  gl.drawArrays=function(...args){triangles++;return arrays.apply(this,args)}
  check(same(expected,render(filtered,true))&&triangles===0,'ID pass filtered the environment')
  const lit=render(filtered)
  const drawsPerBake=gl.getExtension('EXT_color_buffer_float')?30:0
  check(triangles===drawsPerBake && sample(lit)>80,'missing HDR irradiance or roughness levels')
  filtered.rig.rotation=Math.PI
  check(sample(render(filtered))<sample(lit)-30 && triangles===drawsPerBake,'rotation invalidated the prefilter')
  filtered.rig.rotation=0
  check(same(lit,render(filtered)) && triangles===drawsPerBake,'unstable prefiltered radiance')
  await event('webglcontextlost',()=>ext.loseContext())
  await event('webglcontextrestored',()=>setTimeout(()=>ext.restoreContext(),30))
  check(same(right,render(dynamic)),'cached shadow target was not refilled after context loss')
  check(same(lit,render(filtered)) && triangles===2*drawsPerBake,'restoring the filtered cube')
  filtered.dispose()
  gl.drawArrays=arrays
  dynamic.dispose()
  sun.shadow.dispose()
  blocker.material.dispose()

  const cone=makeDrawList(target,[entry,caster],{rig:{lights:[{type:'spot',position:[3,0,4],intensity:80,
    angle:.85,shadow:{size:128}}]}})
  check(sample(render(cone),30)===0,'PCF spot shadow')
  cone.draws[0].receive_shadow=false
  check(sample(render(cone),30)>80,'receiver toggle')
  cone.dispose()

  const data=[[255,0,0,255],[0,255,0,255],[0,0,255,255],[255,255,0,255],[255,0,255,255],[0,255,255,255]]
  const sky=makeDrawList(target,[],{rig:{sky:true,environment:{target:'cube',width:1,height:1,data,
    minFilter:'nearest',magFilter:'nearest'}}})
  const skyScene=new T.Scene()
  // Three inverts X for externally supplied cubes. Exchange the X faces
  // so both reference and WebGL-native coordinates address the same colors.
  const faces=[1,0,2,3,4,5].map(i=>new T.DataTexture(new Uint8Array(data[i]),1,1))
  skyScene.background=new T.CubeTexture(faces)
  skyScene.background.minFilter=skyScene.background.magFilter=T.NearestFilter
  skyScene.background.needsUpdate=true
  const skyCam=new T.PerspectiveCamera(45,1,.1,20)
  const skyView={projection:skyCam.projectionMatrix.elements,view:skyCam.matrixWorldInverse.elements}
  const back=compare('sky',sky,skyScene,skyView,skyCam)
  sky.rig.rotation=skyScene.backgroundRotation.y=Math.PI/2
  const side=compare('rotated sky',sky,skyScene,skyView,skyCam)
  check(!same(back,side),'sky rotation')
  const mirror=makeDrawList(target,[{...entry,material:{metalness:1,roughness:0}}],
    {rig:{environment:sky.rig.environment}})
  const mirrorScene=new T.Scene()
  const polished=new T.MeshBasicMaterial({envMap:skyScene.background})
  mirrorScene.add(new T.Mesh(plane,polished))
  const original=compare('mirror',mirror,mirrorScene)
  mirror.rig.rotation=polished.envMapRotation.y=Math.PI/2
  const rotated=compare('rotated mirror',mirror,mirrorScene)
  check(!same(original,rotated)&&same(render(mirror,true),expected),'environment rotation or IDs')
  mirror.dispose()
  polished.dispose()
  sky.dispose()
  skyScene.background.dispose()
  faces.forEach(f=>f.dispose())
  receiver.material.dispose()
  plane.dispose()
  three.dispose()
  for(const source of [{lights:[{type:'point',shadow:{}}]},{lights:[{type:'spot',position:[0,0,0]}]},
    {fog:{mode:'invalid'}},{lights:[{shadow:{size:0}}]},{probe:[[1,1,1]]}]) {
    let bad=false
    try { makeDrawList(target,[entry],{rig:source}).dispose() } catch {bad=true}
    check(bad,'invalid rig accepted')
  }
  return {results,backend:backend(gl),counts:resourceCounts(gl)}
}
const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  page.on('console',m=>{ if(m.type()==='error')console.error(m.text()) })
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const {results,counts,backend}=await page.evaluate(verify)
  console.log(backend)
  console.table(results)
  for(const r of results) assert(r.errors<=(r.name.includes('shadow')?40:0),r.name)
  assert(Object.values(counts).every(v=>v===0))
} finally {await browser?.close();server.close()}
