import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'
import { prepareMaterial } from '../web/materials.js'

for (const invalid of [{model:'bogus'},{roughness:-1},{ior:0},{emissive:[1,0]},{sheen:2},{exposure:Infinity}])
  assert.throws(()=>prepareMaterial(invalid),/Material/)

async function compare() {
  const T=await import('/three.module.js')
  const {makeDrawList,makePassRenderer}=await import('/passes.js')
  const {readPixels,context,backend}=await import('/world.js')
  const {resourceCounts}=await import('/resources.js')
  const {makeRenderTarget}=await import('/targets.js')
  const size=96, images={}, rows=[]
  const canvas=()=>Object.assign(document.createElement('canvas'),{width:size,height:size})
  const blood=canvas(), gl=context(blood)
  const reference=canvas(), renderer=new T.WebGLRenderer({canvas:reference,antialias:false})
  renderer.setSize(size,size,false)
  renderer.getContext().disable(renderer.getContext().DITHER)
  let camera=new T.OrthographicCamera(-1,1,1,-1,.1,10)
  camera.position.z=3
  camera.updateMatrixWorld()
  const frame={projection:camera.projectionMatrix.elements,view:camera.matrixWorldInverse.elements}
  const scene=new T.Scene(), sphere=new T.SphereGeometry(.95,80,48)
  sphere.computeTangents()
  const ball=new T.Mesh(sphere,null)
  const sun=new T.DirectionalLight(0xffffff,2.2)
  sun.position.set(-3,3,4)
  scene.add(ball,sun)
  const rig={lights:[{type:'directional',intensity:sun.intensity,position:sun.position.toArray()}]}
  const attrs=Object.entries(sphere.attributes)
  const mesh={buffers:attrs.map(([,a])=>({data:a.array})),indices:sphere.index.array,
    attributes:attrs.map(([name,a],buffer)=>({name,buffer,size:a.itemSize}))}
  const color=new T.Color(.58,.22,.085)
  const check=(ok,message)=>{if(!ok) throw Error(message)}
  function draw(material,options={},id=false) {
    const list=makeDrawList(blood,[{mesh,material,code:0x253d5b,maps:options.maps,
      state:{cull:'back',base_color:color.toArray(),...options.state}}],{rig:options.rig??rig})
    try {
      gl.clearColor(...(options.background??[0,0,0]),1)
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      list.submit(frame,id)
      return readPixels(gl)
    } finally { list.dispose() }
  }
  const center=a=>a.slice(4*(size*size/2+size/2),4*(size*size/2+size/2)+3)
  const expect=(a,b,tol=1)=>check(center(a).every((v,k)=>Math.abs(v-b[k])<=tol),'Expected '+b+' got '+center(a))
  function test(name,material,model,limits,options={}) {
    ball.material=model
    renderer.render(scene,camera)
    const b=readPixels(renderer.getContext()),a=draw(material,options)
    const errors=[]
    let pixels=0,total=0
    for (let i=0;i<a.length;i+=4) {
      if (a[i]||a[i+1]||a[i+2]||b[i]||b[i+1]||b[i+2]) pixels++
      else continue
      for (let k=0;k<3;k++) {
        const diff=Math.abs(a[i+k]-b[i+k])
        errors.push(diff)
        total+=diff
      }
    }
    check(pixels>3000,name+' missing geometry')
    errors.sort((x,y)=>x-y)
    rows.push({name,mean:total/errors.length,p95:errors[Math.floor(.95*errors.length)],max:errors.at(-1),limits})
    for (const [label,c] of [['blood',blood],['three',reference]]) images[name+'-'+label+'.png']=c.toDataURL().split(',')[1]
    expect(draw(material,options,true),[37,61,91],0)
    model.dispose()
  }
  test('lambert',{model:'lambert'},new T.MeshLambertMaterial({color}),[.2,1])
  for (const metalness of [0,.5,1]) for (const roughness of [.18,.45,.8]) {
    const settings={metalness,roughness}
    test('standard-'+metalness+'-'+roughness,settings,new T.MeshStandardMaterial({color,...settings}),[.6,2])
  }
  const normal=new T.DataTexture(new Uint8Array([165,110,248,255]),1,1)
  normal.needsUpdate=true
  test('normal-map',{roughness:.55},new T.MeshStandardMaterial({color,roughness:.55,normalMap:normal}),[.6,2],
    {maps:{normal:{texture:{data:normal.image.data,width:1,height:1}}}})
  normal.dispose()
  test('clearcoat',{model:'physical',roughness:.5,clearcoat:.9,clearcoat_roughness:.25},
    new T.MeshPhysicalMaterial({color,roughness:.5,clearcoat:.9,clearcoatRoughness:.25}),[.7,2])
  // Same black background and a single light. Separate environment assertions
  // below exercise the transmitted component and Beer-Lambert absorption.
  test('glass',{model:'physical',roughness:.22,transmission:1,thickness:.5,ior:1.5},
    new T.MeshPhysicalMaterial({color,roughness:.22,transmission:1,thickness:.5,ior:1.5}),[.8,3])
  const maps={output:'linear'}
  const unlit={lights:[]}
  expect(draw({emissive:[4,1,.25],tone_mapping:'reinhard'},{maps,rig:unlit}),[204,128,51])
  expect(draw({emissive:[1,.5,.25]},{maps,rig:unlit,state:{blend:'alpha',opacity:.5}}),[128,64,32])
  expect(draw({},{state:{opacity:.3,alpha_test:.5}},true),[0,0,0])
  const map=data=>({texture:{width:1,height:1,data}})
  const indirect={lights:[{type:'ambient',intensity:Math.PI}]}
  expect(draw({model:'lambert',emissive:[1,1,1]},{rig:indirect,maps:{...maps,
    occlusion:map([0,255,255,255]),emissive:map([30,60,90,255])}}),[30,60,90])
  const packed=draw({roughness:1,metalness:1},{maps:{metallic_roughness:map([123,153,51,255])}})
  const factors=draw({roughness:.6,metalness:.2})
  check(packed.every((v,i)=>Math.abs(v-factors[i])<=1),'metallic roughness channels')
  const env={environment:{target:'cube',format:'rgba32f',width:1,height:1,
    data:Array.from({length:6},()=>[2,1,.5,1])}}
  const glass={model:'physical',transmission:1,roughness:.1,thickness:1,ior:1}
  const backing=makeRenderTarget(gl,{width:size,height:size})
  backing.pass({clear:{color:[.25,.5,.8,1]}})
  scene.background=new T.Color(.25,.5,.8)
  // A perspective camera gives both engines the same refraction ray.
  // r188 always derives this ray from the eye position, even in ortho.
  const ortho=camera
  camera=new T.PerspectiveCamera(39,1,.1,10)
  camera.position.copy(ortho.position)
  camera.updateMatrixWorld()
  frame.projection=camera.projectionMatrix.elements
  const background=scene.background.clone().convertLinearToSRGB().toArray()
  test('glass-lit-background',{model:'physical',roughness:.22,transmission:1,thickness:.5,ior:1.5},
    new T.MeshPhysicalMaterial({color,roughness:.22,transmission:1,thickness:.5,ior:1.5}),[3,8],
    {background,maps:{transmission:backing}})
  scene.background=null
  camera=ortho
  frame.projection=camera.projectionMatrix.elements
  expect(draw(glass,{rig:unlit,maps:{...maps,transmission:backing}}),
    color.toArray().map((v,i)=>v*[64,128,204][i]),2)
  backing.dispose()
  const plan=makePassRenderer(blood,{geometry:[mesh],passes:[
    {background:0x4080cc,draws:[]},
    {rig:unlit,draws:[{geometry:0,code:0x253d5b,material:glass,transmission_source:0}]}
  ]})
  plan.draw(frame)
  expect(readPixels(gl),new T.Color(64/255,128/255,204/255).convertLinearToSRGB().toArray().map(v=>255*v),2)
  plan.draw(frame,true)
  expect(readPixels(gl),[37,61,91],0)
  plan.dispose()
  expect(draw({...glass,attenuation_distance:1,attenuation_color:[.25,.5,1]},{rig:env,maps}),
    color.toArray().map(v=>v*127.5),2)
  for (const model of ['normal','depth','matcap','phong','toon','shadow']) {
    const image=draw({model},{state:{blend:'alpha'}})
    check(model==='shadow'?center(image).every(x=>x===0):center(image).some(x=>x>0),model+' output')
    expect(draw({model},{},true),[37,61,91],0)
  }
  const physical={model:'physical',roughness:.48}
  // Turn a red/blue face boundary into the center of the refracted field.
  const coloredSky={rotation:.61,environment:{...env.environment,minFilter:'nearest',magFilter:'nearest',
    data:Array.from({length:6},(_,i)=>i===5?[1,0,0,1]:[0,0,1,1])}}
  const refract=dispersion=>draw({...glass,ior:2.4,dispersion},{rig:coloredSky})
  const clear=refract(0)
  check(refract(4).some((x,i)=>Math.abs(x-clear[i])>2),'No response to dispersion')
  const plain=draw(physical)
  for (const feature of [{anisotropy:.8},{iridescence:1},{sheen:1},{specular:0},{clearcoat:1}]) {
    const tuned=draw({...physical,...feature})
    check(tuned.some((x,i)=>Math.abs(x-plain[i])>2),'No response to '+JSON.stringify(feature))
  }
  sphere.dispose()
  renderer.dispose()
  return {images,rows,backend:backend(gl),revision:T.REVISION,live:resourceCounts(gl)}
}

const output='out/material-comparison'
mkdirSync(output,{recursive:true})
const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  page.on('console',msg=>{if(msg.type()==='error'||msg.text().includes('INVALID')) console.log(msg.text())})
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const {images,...summary}=await page.evaluate(compare)
  for (const [name,bytes] of Object.entries(images)) writeFileSync(output+'/'+name,Buffer.from(bytes,'base64'))
  writeFileSync(output+'/results.json',JSON.stringify(summary,null,2)+'\n')
  console.table(summary.rows)
  assert.equal(summary.revision,'188')
  assert(Object.values(summary.live).every(x=>x===0))
  for (const {name,mean,p95,limits} of summary.rows) {
    assert(mean<=limits[0] && p95<=limits[1],name+' exceeded per-channel error budget')
  }
} finally { await browser?.close(); server.close() }
