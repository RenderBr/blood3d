import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync,readFileSync,writeFileSync,cpSync,mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { prepareGltf,prepareTexture,packTexture } from '../tools/codecs.mjs'
import { png } from '../tools/codecs-textures.mjs'
import { exr,hdr } from './fixtures/codecs/images.mjs'

const checklist=readFileSync('docs/gltf.md','utf8')
const loader=readFileSync('node_modules/three/examples/jsm/loaders/GLTFLoader.js','utf8')
for(const [,key] of loader.matchAll(/^[ \t]+[A-Z0-9_]+: '((?:EXT|KHR)_\w+)'/gm)) {
  assert(checklist.includes('| '+key+' |'),'Missing glTF extension checklist entry '+key)
}

const path=name=>resolve('out/codecs',name)
mkdirSync(path('gallery'),{recursive:true})
const read=name=>readFileSync('tests/fixtures/codecs/'+name)
const draco='KHR_draco_mesh_compression',basis='KHR_texture_basisu',meshopt='EXT_meshopt_compression'
const compressed=read('quads.ktx2')
const positions=[-1,-1,0,1,-1,0,1,1,0,-1,1,0]
const uv=[0,0,1,0,1,1,0,1]
const triangles=[0,1,2,0,2,3]
const expected=new Uint8Array(16*16*4)
for(let i=0;i<256;i++) {
  const x=(i%16)<8,y=i<128
  expected.set([x?208:32,y?128:224,x?64:192,255],4*i)
}
const raw=png({width:16,height:16,data:expected})
const json=x=>Buffer.from(JSON.stringify(x))
const files=new Map([
  ['positions',new Uint8Array(new Float32Array(positions).buffer)],
  ['uv',new Uint8Array(new Float32Array(uv).buffer)],
  ['indices',new Uint8Array(new Uint16Array(triangles).buffer)],
  ['draco',read('quad.drc')],['packed',read('positions.meshopt')],
  ['texture.ktx2',compressed],['texture.png',raw]
])
const transform={offset:[.12,.05],scale:[.78,.92],rotation:.125}
function fixture(mode) {
  const primitive={attributes:{POSITION:0,TEXCOORD_0:1},indices:2,material:0}
  const accessors=[
    {type:'VEC3',componentType:5126,count:4,min:[-1,-1,0],max:[1,1,0]},
    {type:'VEC2',componentType:5126,count:4},
    {type:'SCALAR',componentType:5123,count:6}]
  const buffers=[],bufferViews=[],images=[],texture={}
  const required=['KHR_materials_unlit','KHR_texture_transform'],used=[...required]
  const add=(uri)=>buffers.push({uri,byteLength:files.get(uri).length})-1
  const view=uri=>bufferViews.push({buffer:add(uri),byteLength:files.get(uri).length})-1
  if(mode!=='draco') {
    for(const [i,name] of ['positions','uv','indices'].entries()) accessors[i].bufferView=view(name)
  }
  if(mode==='draco' || mode==='fallback') {
    primitive.extensions={[draco]:{bufferView:view('draco'),attributes:{POSITION:0,TEXCOORD_0:1}}}
    if(mode==='draco') required.push(draco)
    used.push(draco)
  }
  if(mode==='meshopt' || mode==='fallback') {
    if(mode==='meshopt') {
      buffers[0]={byteLength:48,extensions:{[meshopt]:{fallback:true}}}
      // Bin-less fallback must not be the first buffer for a GLB.
      buffers.push(buffers[0])
      bufferViews[0].buffer=buffers.length-1
      buffers[0]={uri:'packed',byteLength:files.get('packed').length}
      required.push(meshopt)
    }
    const buffer=mode==='meshopt'?0:add('packed')
    bufferViews[0].extensions={[meshopt]:{buffer,byteLength:files.get('packed').length,
      byteStride:12,count:4,mode:'ATTRIBUTES'}}
    used.push(meshopt)
  }
  if(mode!=='draco') texture.source=images.push({uri:'texture.png'})-1
  if(mode==='draco' || mode==='fallback') {
    texture.extensions={[basis]:{source:images.push({uri:'texture.ktx2'})-1}}
    if(mode==='draco') required.push(basis)
    used.push(basis)
  }
  return {asset:{version:'2.0'},extensionsRequired:required,extensionsUsed:used,
    scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[primitive]}],
    accessors,buffers,bufferViews,textures:[texture],images,materials:[{
      extensions:{KHR_materials_unlit:{}},pbrMetallicRoughness:{baseColorTexture:{index:0,
        extensions:{KHR_texture_transform:transform}}}}]}
}

const codecs=['draco','meshopt','basis']
const convert=(doc,enabled=codecs,resources=files)=>prepareGltf(json(doc),{codecs:enabled,resources})
for(const mode of ['reference','draco','meshopt','fallback']) {
  const {glb,report}=await convert(fixture(mode),mode==='fallback'?[]:codecs)
  writeFileSync(path('gallery/'+mode+'.glb'),glb)
  if(mode==='draco') assert.deepEqual(report.decoded.map(d=>d.codec),['draco','basis'])
  if(mode==='meshopt') assert.equal(report.decoded[0].codec,'meshopt')
  if(mode==='fallback') assert.equal(report.fallbacks.length,3)
  // Feeding the prepared GLB back through the writer is idempotent.
  const roundtrip=await prepareGltf(glb)
  assert.deepEqual(roundtrip.glb,glb)
}
const cli=mkdtempSync(path('sample-'))
const fixturePath='tests/fixtures/codecs/'
const run=(...args)=>JSON.parse(execFileSync(process.execPath,['tools/codecs.mjs',...args],
  {encoding:'utf8',windowsHide:true}))
const converted=run(fixturePath+'quad.gltf',cli+'/model.glb','--draco','--basis',
  '--resource','quad.drc',fixturePath+'quad.drc','--resource','quads.ktx2',fixturePath+'quads.ktx2')
assert.deepEqual(converted.report.decoded.map(c=>c.codec),['draco','basis'])
assert(readFileSync(cli+'/model.glb').equals(readFileSync(path('gallery/draco.glb'))))
const textureReport=run(fixturePath+'quads.ktx2',cli+'/texture.json','--target','bc7','--target','astc')
assert.deepEqual(textureReport.targets,['rgba8','bc7','astc'])
const khr=JSON.parse(JSON.stringify(fixture('meshopt')).replaceAll(meshopt,'KHR_meshopt_compression'))
assert.deepEqual((await convert(khr)).glb,new Uint8Array(readFileSync(path('gallery/meshopt.glb'))))
const damaged=(name,data)=>new Map([...files,[name,data]])
const invalid=async (promise,code='codecs.invalid')=>assert.rejects(promise,e=>e.code===code && !!e.object && !!e.message)
await invalid(convert(fixture('draco'),[]),'gltf.extension')
await invalid(convert(fixture('meshopt'),[]),'gltf.extension')
await invalid(convert(fixture('draco'),['draco']),'gltf.extension')
const unknown=fixture('reference')
unknown.extensionsRequired.push('EXT_unknown')
await invalid(convert(unknown),'gltf.extension')
await invalid(convert(fixture('reference'),[],new Map()),'gltf.resource')
const missing=fixture('draco')
missing.extensionsRequired=[]
await invalid(convert(missing,[]),'gltf.extension')
await invalid(prepareGltf(Buffer.from('{')))
const badSize=fixture('draco')
badSize.accessors[0].count=2**24
await invalid(convert(badSize),'codecs.limit')
const badId=fixture('draco')
badId.meshes[0].primitives[0].extensions[draco].attributes.POSITION=9999
await invalid(convert(badId))
const badStride=fixture('meshopt')
badStride.bufferViews[0].extensions[meshopt].byteStride=8
await invalid(convert(badStride))
const corrupt=Buffer.from(files.get('draco'))
corrupt.fill(0,0,5)
await invalid(convert(fixture('draco'),codecs,damaged('draco',corrupt)))
await invalid(convert(fixture('meshopt'),codecs,damaged('packed',Buffer.alloc(files.get('packed').length))))
const huge=Buffer.from(compressed)
huge.writeUInt32LE(1<<25,20)
await invalid(prepareTexture(huge),'codecs.limit')
await invalid(prepareTexture(compressed.subarray(0,-1)))
const badMip=Buffer.from(compressed)
badMip.writeUInt32LE(21,40)
await invalid(prepareTexture(badMip))
const abort=new AbortController()
const task=prepareTexture(compressed,{signal:abort.signal})
abort.abort()
await assert.rejects(task,{code:'codecs.cancelled'})
await assert.rejects(prepareTexture(compressed,{timeout:1}),{code:'codecs.timeout'})
const original=readFileSync('examples/browser/gltf/assets/camera.glb')
const camera=await prepareGltf(original)
assert.equal(camera.report.decoded.length,0)

const packed=await prepareTexture(compressed,{targets:['astc','bc7','bc3','etc2']})
assert.deepEqual(packed.chains.rgba8[0].data,expected)
const etc=await prepareTexture(read('quads-etc1s.ktx2'))
assert.equal(etc.chains.rgba8.length,5)
assert(etc.chains.rgba8[0].data.every((x,i)=>Math.abs(x-expected[i])<=4))
for(const chain of Object.values(packed.chains)) {
  assert.deepEqual(chain.map(m=>[m.width,m.height]),[16,8,4,2,1].map(x=>[x,x]))
}
const floats=[]
for(const b of [hdr(),hdr(1),exr()]) {
  const decoded=await prepareTexture(b)
  const values=decoded.chains.rgba32f[0].data
  for(let i=0;i<values.length;i+=4) assert.deepEqual([...values.slice(i,i+4)],[2,1,.5,1])
  await invalid(prepareTexture(b.subarray(0,-1)))
  floats.push(decoded)
}
console.log('Draco, Meshopt, KTX2, RGBE and EXR decoding, bounds, fallback, cancellation and timeout passed')

cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
cpSync('tests/fixtures/codecs/main.blood',path('gallery/main.blood'))
const manifest=readFileSync('package.blood','utf8'),pin=manifest.match(/toolchain: "[^"]+"/)[0]
writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
  cwd:path('gallery'),windowsHide:true,stdio:'inherit'
})
const browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
try {
  const offline=await browser.newPage({offline:true,viewport:{width:320,height:240}})
  const errors=[]
  offline.on('pageerror',e=>errors.push(e.message))
  offline.on('request',r=>{if(/^https?:/.test(r.url())) errors.push(r.url())})
  let reference
  for(const mode of ['reference','draco','meshopt','fallback']) {
    const file=path('gallery/'+mode+'.glb')
    const m=JSON.parse(readFileSync(file+'.json'))
    assert.deepEqual(m.accessors.map(a=>a.data),[positions,uv,triangles])
    const map=m.materials[0].base_color_texture
    assert.deepEqual(JSON.parse(m.materials[0].extensions),{KHR_materials_unlit:{}})
    assert.deepEqual(map.offset.map(n=>+n.toFixed(2)),transform.offset)
    assert.deepEqual(map.scale.map(n=>+n.toFixed(2)),transform.scale)
    assert(Math.abs(map.rotation-transform.rotation)<1e-6)
    await offline.goto(pathToFileURL(file+'.html').href)
    assert.equal(await offline.getAttribute('body','data-frame'),'ready',await offline.innerText('output'))
    const shot=await offline.screenshot({style:'nav { display:none !important }'})
    writeFileSync(path(mode+'.png'),shot)
    reference??=shot
    assert(shot.equals(reference),mode+' differs from the uncompressed offline reference')
  }
  assert.deepEqual(errors,[])
  await offline.close()
  const page=await browser.newPage()
  await page.route('**/*',r=>{
    const name=new URL(r.request().url()).pathname.slice(1)
    if(!name) return r.fulfill({contentType:'text/html',body:'<!doctype html><canvas width="16" height="16"></canvas>'})
    if(['codecs.js','resources.js'].includes(name)) return r.fulfill({path:'web/'+name,contentType:'text/javascript'})
    return r.abort()
  })
  await page.goto('http://127.0.0.1/')
  const result=await page.evaluate(checkUploads,[packed,...floats].map(packTexture))
  console.log('Readback',JSON.stringify(result))
  assert.equal(result.software,0)
  assert.equal(result.preferred,result.safe[0]??'rgba8')
  for(const [key,metrics] of Object.entries(result.errors)) {
    assert(metrics.perLevel[0]<=5 && metrics.mae<=3,key+' exceeds the base-level or average error limit')
    if(result.safe.includes(key)) assert(metrics.max<=2,key+' exceeds the default mip error limit')
  }
  assert(result.floatError<=1)
} finally {await browser.close()}
console.log('Blood model, UV transform and all four offline previews matched')

async function checkUploads(bundles) {
  const {createPreparedTexture,textureTargets,unpackTexture}=await import('/codecs.js')
  const textures=bundles.map(unpackTexture)
  const {resourceCounts}=await import('/resources.js')
  const gl=document.querySelector('canvas').getContext('webgl2')
  const verify=(ok,message)=>{if(!ok) throw Error(message)}
  const damaged=JSON.parse(bundles[0])
  damaged.chains.rgba8[0].width++
  let rejected=false
  try {unpackTexture(JSON.stringify(damaged))} catch {rejected=true}
  verify(rejected,'Accepted malformed RGBA dimensions')
  const program=gl.createProgram()
  for(const [stage,source] of [
    [gl.VERTEX_SHADER,'void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0.,1.);}'],
    [gl.FRAGMENT_SHADER,'precision highp float; uniform sampler2D image; uniform float level,scale;out vec4 color;void main(){color=vec4(textureLod(image,gl_FragCoord.xy/vec2(textureSize(image,int(level))),level).rgb*scale,1.);}']
  ]) {
    const shader=gl.createShader(stage)
    gl.shaderSource(shader,'#version 300 es\n'+source)
    gl.compileShader(shader)
    verify(gl.getShaderParameter(shader,gl.COMPILE_STATUS),gl.getShaderInfoLog(shader))
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  verify(gl.getProgramParameter(program,gl.LINK_STATUS),gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.disable(gl.DITHER)
  function compare(source,format,hdr=false) {
    const handle=createPreparedTexture(gl,source,{srgb:false,allowLossy:true})
    verify(handle.format===format,'Wrong GPU format '+handle.format)
    const levels=source.chains[hdr?'rgba32f':'rgba8']
    verify(handle.levels===levels.length,'Lost mip level')
    handle.descriptor.renderTarget.bind(0)
    let max=0,total=0,count=0,perLevel=[]
    for(const [i,{width,height,data}] of levels.entries()) {
      gl.viewport(0,0,width,height)
      gl.uniform1f(gl.getUniformLocation(program,'level'),i)
      gl.uniform1f(gl.getUniformLocation(program,'scale'),hdr ? .5 : 1)
      gl.drawArrays(gl.TRIANGLES,0,3)
      const pixels=new Uint8Array(width*height*4)
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      verify(gl.getError()===gl.NO_ERROR,'Readback failed')
      let peak=0
      for(let j=0;j<pixels.length;j++) {
        const expected=hdr && j%4<3?Math.round(data[j]*127.5):hdr?255:data[j]
        const diff=Math.abs(pixels[j]-expected)
        peak=Math.max(peak,diff)
        total+=diff
        count++
      }
      perLevel.push(peak)
      max=Math.max(max,peak)
    }
    handle.dispose()
    verify(resourceCounts(gl).textures===0,'Texture leaked')
    return {max,mae:total/count,perLevel}
  }
  const [image,...floats]=textures
  const formats=textureTargets(gl,{allowLossy:true}),safe=textureTargets(gl)
  const chosen=createPreparedTexture(gl,image,{srgb:false}),preferred=chosen.format
  chosen.dispose()
  const color=createPreparedTexture(gl,image)
  verify(color.format===(textureTargets(gl,{srgb:true})[0]??'rgba8') &&
    color.descriptor.colorSpace==='srgb','sRGB block selection failed')
  color.dispose()
  const limited=createPreparedTexture(gl,{...image,chains:{bc3:image.chains.bc3,etc2:image.chains.etc2,rgba8:image.chains.rgba8}})
  verify(limited.format==='rgba8','BC3 and ETC2 must require explicit opt-in')
  limited.dispose()
  const errors={}
  for(const key of formats) {
    errors[key]=compare({...image,chains:{rgba8:image.chains.rgba8,[key]:image.chains[key]}},key)
  }
  const software=compare({...image,chains:{rgba8:image.chains.rgba8}},'rgba8')
  const floatError=Math.max(...floats.map(t=>compare(t,'rgba32f',true).max))
  gl.deleteProgram(program)
  return {software:software.max,errors,floatError,preferred,safe}
}
