import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { XYZLoader } from 'three/addons/loaders/XYZLoader.js'
import { makeAssetManager, AssetError } from '../web/assets.js'
import { assetReaders } from '../web/loaders.js'

// Every r188 loader symbol needs a format task reachable from the guide.
const tasks=readFileSync('docs/loader-tasks.md','utf8')
const guide=readFileSync('docs/loaders.md','utf8')
const inventory=readFileSync('docs/parity/r188.tsv','utf8').trim().split(/\r?\n/).map(row=>row.split('\t'))
const symbols=inventory.filter(row=>row[2]==='#28').map(row=>row[0].split('#')[1])
assert.deepEqual([...tasks.matchAll(/`(\w+)`/g)].map(m=>m[1]).sort(),symbols.sort())
for(const [,key] of tasks.matchAll(/^## (\w+)/gm)) {
  assert(guide.includes('(loader-tasks.md#'+key.toLowerCase()+')'),'Missing task link for '+key)
}

const fixture=file=>readFileSync('tests/fixtures/loaders/'+file)
const text=format=>fixture('panel.'+format).toString().replaceAll('\r\n','\n')
const embed=(id,data,url=id)=>({id,url,base64:Buffer.from(data).toString('base64')})
const baseURL='file:///gallery/'
const entries=['obj','mtl','ply','stl','xyz'].map(f=>embed(f,text(f),(f==='mtl'?'paints/':'')+'panel.'+f))
const progress=[]
const manager=makeAssetManager({baseURL,entries,readers:assetReaders,onProgress:e=>progress.push(e.id)})
const scaled={metersPerUnit:0.5}
const [obj,mtl,ply,stl,xyz]=await Promise.all(entries.map(({id})=>manager.read(id,id,scaled)))
assert.deepEqual(progress.sort(),entries.map(e=>e.id).sort())
assert.equal(obj,await manager.read('obj','obj',scaled))
assert.deepEqual((await manager.read('obj','obj')).bounds.max,[2,2,0])
assert.deepEqual(obj.materials,mtl.materials)
assert.deepEqual(obj.parts,[
  {object:'panel',group:'front',material:0,start:0,count:3},
  {object:'panel',group:'front',material:1,start:3,count:3}
])
assert.deepEqual(stl.parts,[{object:'fin',group:'',material:0,start:0,count:3}])
assert.deepEqual(ply.comments,['flag'])
assert.deepEqual(xyz.points.color,new Float32Array([1,0,0,0,1,0,0,0,1]))

// Compare the same independently authored MIT samples with pinned Three.js.
const paint=new MTLLoader().parse(text('mtl'),'')
const object=new OBJLoader().setMaterials(paint).parse(text('obj'))
assert.equal(object.children.length,1)
assert.equal(object.children[0].name,obj.parts[0].group)
assert.deepEqual(object.children[0].material.map(m=>({name:m.name,color:m.color.getHex()})),mtl.materials)
function compare(model,geometry) {
  geometry.computeBoundingBox()
  for(const key of ['min','max']) {
    assert.deepEqual(model.bounds[key],geometry.boundingBox[key].toArray().map(v=>v*model.metersPerUnit))
  }
  const reference=geometry.index?geometry.toNonIndexed():geometry
  const attr=model.geometry?.attributes??[{name:'position'},{name:'color'}]
  for(const {name,buffer} of attr) {
    if(name==='normal'&&model===ply)continue
    const actual=model.geometry?model.geometry.buffers[buffer].data:model.points[name]
    const attribute=reference.attributes[name]
    assert.equal(actual.length,attribute.array.length)
    assert(actual.every((x,i)=>Math.abs(x-attribute.getComponent(Math.floor(i/attribute.itemSize),i%attribute.itemSize)*(name==='position'?model.metersPerUnit:1))<1e-6),model.format+' '+name)
  }
}
compare(obj,object.children[0].geometry)
compare(ply,new PLYLoader().parse(text('ply')))
compare(stl,new STLLoader().parse(text('stl')))
compare(xyz,new XYZLoader().parse(text('xyz')))
assert.deepEqual(stl.geometry.buffers[1].data,ply.geometry.buffers[1].data)
manager.dispose()

async function parse(format,data) {
  const assets=makeAssetManager({baseURL,entries:[embed('model',data)],readers:assetReaders})
  try {return await assets.read('model',format,scaled)}
  finally {assets.dispose()}
}
const diagnostic=code=>err=>err instanceof AssetError&&err.code==='asset.'+code&&!!err.id&&!!err.hint
const malformed=(f,s)=>assert.rejects(parse(f,s),diagnostic('parse'))
await malformed('obj','v 1 0 0\nv 0 1 0\nv 0 0 0\nf 1 2 0')
await malformed('obj','v 1 0 0\nv 0 1 0\nv 0 0 0\nf 1 2 3 4')
await malformed('mtl','newmtl ink\nKd 1 2 3')
await malformed('mtl','newmtl ink\nKd 1 0 1\nKd 0 0 1')
const finish=await parse('mtl','newmtl glaze\nKa .1 .2 .3\nNs 100\nd 0.5\nillum 2')
assert.deepEqual(finish.materials[0].parameters,{Ka:[.1,.2,.3],Ns:100,d:.5,illum:2})
await malformed('stl',text('stl').replace('endsolid fin','endsolid other'))
await malformed('ply',text('ply').replace('3 0 1 2','3 0 1 8'))
await malformed('ply',text('ply').replace('vertex 3','vertex 999999999'))
await malformed('stl',text('stl').replace('endfacet',''))
await malformed('xyz','1 0 0 256 1 0')
await malformed('xyz','1 NaN 1')
await assert.rejects(parse('obj',text('obj')),diagnostic('dependency'))
assert.equal((await parse('obj','v 0 0 0\nv 2 0 0\nv 2 1 0\nv 0 1 0\nf 1 2 3 4')).triangles,2)
assert.deepEqual((await parse('ply',text('ply').replace('flag','drapeau 🌍'))).comments,['drapeau 🌍'])
const points=await parse('ply',text('ply').replace(/element face[^]*?end_header/,'end_header').replace('3 0 1 2',''))
assert.deepEqual(points.points,xyz.points)

// Generate binary variants of the same licensed samples, including both
// PLY byte orders and an STL whose binary header begins with "solid".
const binary=Buffer.alloc(134)
binary.write('solid')
binary.writeUInt32LE(1,80)
const faceValues=[0,0,1,-2,-2,0,2,-2,0,2,2,0]
faceValues.forEach((v,i)=>binary.writeFloatLE(v,84+i*4))
assert.deepEqual((await parse('stl',binary)).geometry,stl.geometry)
await malformed('stl',binary.subarray(0,-1))
binary.writeFloatLE(NaN,96)
await malformed('stl',binary)
for(const little of [true,false]) {
  const header=text('ply').split('end_header')[0].replace('ascii',little?'binary_little_endian':'binary_big_endian')+'end_header\n'
  const data=Buffer.alloc(58)
  for(let i=0;i<3;i++) {
    for(let j=0;j<3;j++)data[little?'writeFloatLE':'writeFloatBE'](xyz.points.position[3*i+j]*2,15*i+4*j)
    data[15*i+12+i]=255
    data[little?'writeInt32LE':'writeInt32BE'](i,46+4*i)
  }
  data[45]=3
  const encoded=Buffer.concat([Buffer.from(header),data])
  assert.deepEqual(await parse('ply',encoded),ply)
  await malformed('ply',encoded.subarray(0,-1))
}

// Third-party readers share byte resolution and retain only their own resources.
const releases=[],received=[]
const started=Promise.withResolvers(),resume=Promise.withResolvers(),late=Promise.withResolvers()
const readers={
  async custom({id,bytes,url,own,dependency,signal}) {
    received.push([id,url,signal])
    const input=await dependency('paints/panel.mtl')
    own({dispose(){releases.push('first')}})
    own('second',x=>releases.push(x))
    return {bytes,input}
  },
  broken({own}) {own('bad',x=>releases.push(x));throw Error('corrupt data')},
  async slow({own}) {
    own('pending',x=>releases.push(x))
    started.resolve()
    await resume.promise
    own('late',x=>{releases.push(x);late.resolve()})
  }
}
const calls=[]
const custom=makeAssetManager({baseURL,readers,entries:[
  {id:'root',url:'panel.obj'},{id:'paint',url:'paints/panel.mtl'},...entries.map(e=>({...e,url:'cache/'+e.url}))
],resolveURL:(url,{id,parentID})=>{
  calls.push([id,parentID])
  return url.replace('/gallery/','/gallery/cache/')
}})
const cancel=new AbortController()
const a=custom.read('root','custom',{signal:cancel.signal}),b=custom.read('root','custom')
cancel.abort()
await assert.rejects(a,diagnostic('cancelled'))
const success=await b
assert.equal(success,await custom.read('root','custom'))
assert.equal(received.length,1)
assert.equal(received[0][1],baseURL+'panel.obj')
assert(!received[0][2].aborted)
assert.deepEqual(calls,[['root',undefined],['paint','root']])
assert.equal(success.input,await custom.load('mtl'))
assert.equal(success.bytes,await custom.load('obj'))
await assert.rejects(custom.read('root','broken'),diagnostic('parse'))
await assert.rejects(custom.read('root','missing'),diagnostic('reader'))
await assert.rejects(custom.read('root','custom',{metersPerUnit:-1}),diagnostic('units'))
assert.deepEqual(releases,['bad'])
const stop=new AbortController(),slow=custom.read('root','slow',{signal:stop.signal})
await started.promise
stop.abort()
await assert.rejects(slow,diagnostic('cancelled'))
assert.deepEqual(releases,['bad','pending'])
resume.resolve()
await late.promise
custom.dispose()
custom.dispose()
assert.deepEqual(releases,['bad','pending','late','second','first'])
await assert.rejects(custom.read('root','custom'),diagnostic('disposed'))

// Build ordinary standalone pages using only the Blood application and
// local package, then check the actual WebGL output in an offline browser.
const path=name=>resolve('out/loader-test',name)
mkdirSync(path('gallery'),{recursive:true})
cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
cpSync('tests/fixtures/loaders',path('gallery'),{recursive:true})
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
  offline.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  for(const expected of [obj,stl,ply]) {
    await offline.goto(pathToFileURL(path('gallery/'+expected.format+'.html')).href)
    await offline.waitForSelector('body[data-frame]',{timeout:10000})
    assert.equal(await offline.getAttribute('body','data-frame'),'ready',await offline.innerText('output'))
    const {bounds,parts,materials}=await offline.evaluate(()=>window.blood3dModel)
    assert.deepEqual({bounds,parts,materials},{bounds:expected.bounds,parts:expected.parts,materials:expected.materials})
    const shot=await offline.screenshot({style:'nav { display:none !important }'})
    writeFileSync(path(expected.format+'.png'),shot)
    const [background,right,left]=await offline.evaluate(async bytes=>{
      const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
      const ctx=new OffscreenCanvas(image.width,image.height).getContext('2d')
      ctx.drawImage(image,0,0)
      const pixel=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data)
      return [pixel(12,100),pixel(180,142),pixel(140,98)]
    },new Uint8Array(shot))
    assert.notDeepEqual(background,right)
    if(expected===obj) {
      assert(right[0]>right[2]&&left[0]<left[2],'Expected red and blue material regions')
    } else assert.deepEqual(background,left)
  }
  assert.deepEqual(errors,[])
} finally {await browser.close()}
console.log('OK: OBJ, MTL, PLY, STL and XYZ readers, ownership and offline model pages')
