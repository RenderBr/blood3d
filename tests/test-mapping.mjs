import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { mappingPage } from '../tools/mapping-page.mjs'
import { serve } from '../tools/server.mjs'

async function compare() {
  const T = await import('/three.module.js')
  const {makeGeometryRenderer} = await import('/geometry.js')
  const {uvMatrix} = await import('/mapping.js')
  const {backend,readPixels} = await import('/world.js')
  const size = 128, images = {}, rows = []
  function canvas(n=size) {
    return Object.assign(document.createElement('canvas'),{width:n,height:n})
  }
  const target = canvas(), reference = canvas()
  const three = new T.WebGLRenderer({canvas:reference,antialias:false})
  three.getContext().disable(three.getContext().DITHER)
  const camera = new T.OrthographicCamera(-1,1,1,-1,.1,10)
  camera.position.z = 2
  camera.updateMatrixWorld()
  const frame = {projection:camera.projectionMatrix.elements,view:camera.matrixWorldInverse.elements}
  const plane = new T.PlaneGeometry(2,2)
  plane.setAttribute('uv1',new T.Float32BufferAttribute([1,1,0,1,1,0,0,0],2))
  const scene = new T.Scene(), model = new T.Mesh(plane,null)
  const sun = new T.DirectionalLight(0xffffff,Math.PI)
  sun.position.set(3,0,4)
  scene.add(model,sun)
  function renderer(maps) {
    // Match the default Three DataTexture sampler unless testing interpolation.
    for (const slot of [maps.color,maps.normal]) {
      if (slot) slot.texture={minFilter:'nearest',magFilter:'nearest',...slot.texture}
    }
    const streams = Object.entries(plane.attributes)
    const mesh = {
      attributes:streams.map(([name,a],buffer)=>({name,buffer,size:a.itemSize})),
      buffers:streams.map(([,a])=>({data:a.array})),indices:plane.index.array
    }
    const lighting = maps.normal ? {ambient:0,directional:1,toward_light:[.6,0,.8]} : {background:0}
    return makeGeometryRenderer(target,mesh,{maps,lighting})
  }
  function check(name,blood,material) {
    model.material = material
    three.render(scene,camera)
    blood.draw(frame)
    const a = readPixels(blood.gl), b = readPixels(three.getContext())
    images[name+'-three.png'] = reference.toDataURL().split(',')[1]
    images[name+'-blood.png'] = target.toDataURL().split(',')[1]
    let max=0,sum=0
    for (let i=0;i<a.length;i++) {
      const delta = Math.abs(a[i]-b[i])
      max=Math.max(max,delta)
      sum+=delta
    }
    rows.push({name,max,mean:sum/(size*size*3),colors:new Set(new Uint32Array(b.buffer)).size})
    blood.draw(frame,true)
    if (readPixels(blood.gl).slice(0,3).join(',')!=='158,55,121') throw Error(name+' object ID changed')
  }
  function test(name,maps,material) {
    const blood = renderer(maps)
    check(name,blood,material)
    blood.dispose()
    material.dispose()
  }
  function grid(n,sample) {
    return Uint8Array.from(Array.from({length:n*n},(_,i)=>sample(i%n,Math.floor(i/n))).flat())
  }
  const chart = grid(8,(x,y)=>[x*36,y*36,(x+y)%2*255,255])
  const tile = new T.DataTexture(chart,8,8)
  tile.colorSpace=T.SRGBColorSpace
  tile.wrapS=T.RepeatWrapping
  tile.wrapT=T.MirroredRepeatWrapping
  tile.channel=1
  tile.center.set(.41,.36)
  tile.repeat.set(2.4,1.8)
  tile.offset.set(.19,-.32)
  tile.rotation=.63
  tile.needsUpdate=true
  const transform={center:[.41,.36],repeat:[2.4,1.8],offset:[.19,-.32],rotation:.63}
  tile.updateMatrix()
  if (!uvMatrix(transform).every((v,i)=>Math.abs(v-tile.matrix.elements[i])<1e-6)) throw Error('UV transform mismatch')
  test('chart',{color:{...transform,uv:'uv1',texture:{width:8,height:8,data:chart,colorSpace:'srgb',
    wrapS:'repeat',wrapT:'mirror'}}},new T.MeshBasicMaterial({map:tile}))
  tile.minFilter=tile.magFilter=T.LinearFilter
  tile.needsUpdate=true
  test('filtered',{color:{...transform,uv:'uv1',texture:{width:8,height:8,data:chart,colorSpace:'srgb',
    wrapS:'repeat',wrapT:'mirror',minFilter:'linear',magFilter:'linear'}}},new T.MeshBasicMaterial({map:tile}))
  tile.dispose()
  for (const colorSpace of ['srgb','linear']) {
    const data=grid(64,x=>[x*4,x*4,x*4,255])
    const ramp=new T.DataTexture(data,64,64)
    ramp.colorSpace=colorSpace==='srgb' ? T.SRGBColorSpace : T.LinearSRGBColorSpace
    ramp.needsUpdate=true
    test('ramp-'+colorSpace,{color:{texture:{data,width:64,height:64,colorSpace}}},new T.MeshBasicMaterial({map:ramp}))
    ramp.dispose()
  }
  const normals=grid(8,(x,y)=>[36+26*x,36+26*y,220,255])
  const map=new T.DataTexture(normals,8,8)
  map.needsUpdate=true
  for (const name of ['derivatives','tangents']) {
    if (name==='tangents') plane.computeTangents()
    test(name,{normal:{texture:{data:normals,width:8,height:8}}},new T.MeshLambertMaterial({normalMap:map}))
  }
  map.dispose()

  // Sample actual cube textures with identical world-space directions.
  const faces=Array.from({length:6},(_,i)=>new Uint8Array([10+i*40,230-25*i,85+i*23,255]))
  const cube=new T.CubeTexture(faces.map(data=>new T.DataTexture(data,1,1)))
  cube.magFilter=cube.minFilter=T.NearestFilter
  cube.generateMipmaps=false
  cube.needsUpdate=true
  for (let i=0;i<6;i++) {
    const axis=[0,0,0]
    axis[i>>1]=1-2*(i%2)
    const normal=plane.getAttribute('normal')
    for (let j=0;j<4;j++) normal.setXYZ(j,...axis)
    normal.needsUpdate=true
    test('cube-'+i,{color:{texture:{target:'cube',data:faces,width:1,height:1}}},new T.ShaderMaterial({
      uniforms:{source:{value:cube}},
      vertexShader:'varying vec3 n; void main(){ n=normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader:'uniform samplerCube source; varying vec3 n; void main(){gl_FragColor=textureCube(source,n);\n#include <colorspace_fragment>\n}'
    }))
  }
  cube.dispose()

  const surface=canvas(8), ctx=surface.getContext('2d')
  const paint=color=>{
    ctx.fillStyle='#dce8f6'
    ctx.fillRect(0,0,8,8)
    ctx.fillStyle=color
    ctx.fillRect(0,0,5,3)
  }
  paint('#a34861')
  const live = new T.CanvasTexture(surface)
  live.colorSpace=T.SRGBColorSpace
  live.minFilter=live.magFilter=T.NearestFilter
  const material=new T.MeshBasicMaterial({map:live})
  const blood=renderer({color:{texture:{data:surface,flipY:true,colorSpace:'srgb'}}})
  check('canvas-before',blood,material)
  paint('#0e6ca8')
  live.needsUpdate=true
  blood.refreshTexture('color')
  check('canvas-after',blood,material)
  live.dispose()
  material.dispose()
  blood.dispose()
  // Independent expected values in linear framebuffer bytes. An HDR sample
  // above 1 must survive both alpha filtering and exposure before clamping.
  function expectPixel(r,rgb,ids=false) {
    r.draw(frame,ids)
    const actual=readPixels(r.gl).slice(0,3)
    if (actual.some((v,i)=>Math.abs(v-rgb[i])>1)) throw Error('Expected '+rgb+', got '+actual)
  }
  const hdr=renderer({output:'linear',exposure:.25,color:{
    texture:{format:'rgba32f',data:[4,2,1,.5],width:1,height:1,premultiplyAlpha:true}}})
  expectPixel(hdr,[128,64,32])
  hdr.updateTexture('color',{data:[1,0,0,0],width:1,height:1})
  expectPixel(hdr,[0,0,0],true)
  hdr.replaceTexture('color',{data:[0,255,0,255],width:1,height:1,premultiplyAlpha:true})
  expectPixel(hdr,[0,64,0])
  hdr.dispose()
  for (const [texture,channel,slice,byte] of [
    [{data:[1,192,48,255]},'g',0,192],
    [{format:'depth16',data:[32768]},'r',0,128],
    [{format:'r8',target:'array',data:[13,95],depth:2},'r',1,95],
    [{format:'r8',target:'3d',data:[47,80],depth:2},'r',.25,47]
  ]) {
    const r=renderer({output:'linear',color:{texture:{width:1,height:1,...texture},channel,slice}})
    expectPixel(r,[byte,byte,byte])
    r.dispose()
  }
  plane.dispose()
  three.dispose()
  return {rows,images,revision:T.REVISION,backend:backend(target.getContext('webgl2'))}
}

const output='out/texture-comparison'
mkdirSync(output,{recursive:true})
const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page=await browser.newPage()
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const {images,...summary}=await page.evaluate(compare)
  for (const [name,data] of Object.entries(images)) writeFileSync(output+'/'+name,Buffer.from(data,'base64'))
  writeFileSync(output+'/results.json',JSON.stringify(summary,null,2)+'\n')
  writeFileSync(output+'/index.html',mappingPage(summary))
  console.table(summary.rows)
  assert.equal(summary.revision,'188')
  assert.equal(summary.rows.length,14)
  for (const {name,max,colors} of summary.rows) {
    assert(max<=2,name+' exceeded two 8-bit levels')
    if (!name.startsWith('cube-')) assert(colors>1,name+' was flat')
  }
  assert.equal(new Set(summary.rows.filter(r=>r.name.startsWith('cube-')).map(r=>images[r.name+'-blood.png'])).size,6)
  assert.notEqual(images['canvas-before-blood.png'],images['canvas-after-blood.png'])
} finally { await browser?.close(); server.close() }
