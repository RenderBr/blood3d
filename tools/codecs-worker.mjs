import { parentPort, workerData } from 'node:worker_threads'
import { check, dataRange, integer } from './codecs-runtime.mjs'
import { dracoStreams, meshoptStream } from './codecs-geometry.mjs'
import { basisTexture, png, texture } from './codecs-textures.mjs'

const {kind,input,files,codecs,targets}=workerData
const maxBytes=64*1024*1024
let allocated=0
function reserve(n,at) {
  check(integer(n,maxBytes-allocated),at,'Decoded assets exceed the 64 MiB budget.','codecs.limit')
  allocated+=n
}

function unpack(bytes) {
  const buffer=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.length)
  let json=buffer,bin
  if(buffer.length>=4 && buffer.readUInt32LE(0)===0x46546c67) {
    check(buffer.length>=20 && buffer.readUInt32LE(4)===2 && buffer.readUInt32LE(8)===buffer.length,
      'header','Expected a complete GLB 2.0 file.')
    let p=12
    function chunk(type) {
      check(p+8<=buffer.length && buffer.readUInt32LE(p+4)===type,'header','Missing or unsupported GLB chunk.')
      const size=buffer.readUInt32LE(p)
      check(size%4===0,'header','Unaligned GLB chunk.')
      p+=8
      const bytes=dataRange(buffer,p,size,'header')
      p+=size
      return bytes
    }
    json=chunk(0x4e4f534a)
    if(p<buffer.length) bin=chunk(0x004e4942)
    check(p===buffer.length,'header','Use a GLB with JSON and optional BIN chunks only.')
  }
  check(json.length<=8*1024*1024,'JSON','Use at most 8 MiB of JSON.','codecs.limit')
  let doc
  try {doc=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(json))}
  catch {check(false,'JSON','Expected valid UTF-8 glTF JSON or a GLB 2.0 file.')}
  check(doc?.asset?.version==='2.0','#/asset','Use glTF 2.0.')
  return {doc,bin}
}

const align=n=>Math.ceil(n/4)*4
function pack(doc,payloads) {
  let n=0
  for(const [i,data] of payloads.entries()) {
    Object.assign(doc.bufferViews[i],{buffer:0,byteOffset:n,byteLength:data.length})
    n+=align(data.length)
    check(n<=maxBytes,'#/bufferViews','Packed output exceeds 64 MiB.','codecs.limit')
  }
  if(n>0) doc.buffers=[{byteLength:n}]
  else {delete doc.buffers;delete doc.bufferViews}
  const json=Buffer.from(JSON.stringify(doc)),size=align(json.length)
  check(size<=8*1024*1024,'JSON','Output metadata exceeds 8 MiB.','codecs.limit')
  const out=Buffer.alloc(20+size+(n?8+n:0))
  out.write('glTF')
  out.writeUInt32LE(2,4)
  out.writeUInt32LE(out.length,8)
  out.writeUInt32LE(size,12)
  out.write('JSON',16)
  out.set(json,20)
  out.fill(32,20+json.length,20+size)
  if(n) {
    out.writeUInt32LE(n,20+size)
    out.write('BIN',24+size)
    for(const [i,data] of payloads.entries()) out.set(data,28+size+doc.bufferViews[i].byteOffset)
  }
  return out
}

const draco='KHR_draco_mesh_compression',basis='KHR_texture_basisu'
const meshNames=['EXT_meshopt_compression','KHR_meshopt_compression']
const types=new Map([[draco,'draco'],[basis,'basis'],...meshNames.map(k=>[k,'meshopt'])])
const native=['KHR_texture_transform','KHR_materials_unlit']
function remove(object,key) {
  delete object.extensions[key]
  if(!Object.keys(object.extensions).length) delete object.extensions
}

async function prepare() {
  const {doc,bin}=unpack(input)
  const report={decoded:[],fallbacks:[]},used=new Set()
  function list(key) {
    const a=doc[key]??[]
    check(Array.isArray(a) && a.length<=16384,'#/'+key,'Expected a table of up to 16,384 entries.')
    return a
  }
  const required=list('extensionsRequired')
  for(const extensions of [required,list('extensionsUsed')]) {
    check(extensions.every(name=>typeof name==='string' && name.length<=256) &&
      extensions.length===new Set(extensions).size,'#/extensionsUsed','Use unique extension names up to 256 characters.')
  }
  for(const name of required) {
    if(native.includes(name)) continue
    const codec=types.get(name)
    check(codec && codecs.includes(codec),'#/extensionsRequired',codec?
      name+' requires --'+codec+'.':'Unsupported required extension '+name+'.','gltf.extension')
  }
  function enabled(key,at,fallback) {
    used.add(key)
    if(codecs.includes(types.get(key))) return true
    check(fallback,at,'No core fallback. Enable --'+types.get(key)+' for '+key+'.','gltf.extension')
    report.fallbacks.push({at,extension:key})
    return false
  }
  function uri(name,at) {
    check(typeof name==='string' && name.length>0,at,'Missing resource URI.')
    if(name.startsWith('data:')) {
      const cut=name.indexOf(',')
      check(cut>5 && name.slice(0,cut).endsWith(';base64') && /^[a-zA-Z0-9+/]+={0,2}$/.test(name.slice(cut+1)) &&
        (name.length-cut-1)%4===0,at,'Expected a base64 data URI.')
      return Buffer.from(name.slice(cut+1),'base64')
    }
    check(files.has(name),at,'Supply the external file using --resource URI FILE.','gltf.resource')
    return files.get(name)
  }
  const buffers=list('buffers').map(({uri:name,byteLength},i)=>{
    const at='#/buffers/'+i
    check(integer(byteLength,maxBytes,1),at,'Invalid buffer length.','codecs.limit')
    const b=name===undefined?(i===0?bin:null):uri(name,at)
    // Meshopt permits an absent fallback buffer. Its ordinary ranges remain
    // unavailable and any core reference to them must fail.
    if(!b) {
      check(meshNames.some(key=>doc.buffers[i].extensions?.[key]?.fallback===true) ||
        required.some(key=>meshNames.includes(key)),at,'Missing buffer bytes.','gltf.resource')
      return null
    }
    check(b.length>=byteLength && (name!==undefined || b.length-byteLength<=3),at,'Buffer length mismatch.')
    return b.subarray(0,byteLength)
  })
  function bytes(view,at) {
    check(integer(view.buffer,buffers.length-1),at,'Invalid buffer index.')
    return dataRange(buffers[view.buffer],view.byteOffset??0,view.byteLength,at)
  }
  const views=doc.bufferViews=list('bufferViews'),payloads=[]
  function append(data) {
    views.push({buffer:0,byteLength:data.length})
    return payloads.push(data)-1
  }
  for(const [i,view] of views.entries()) {
    const at='#/bufferViews/'+i
    const names=meshNames.filter(k=>Object.hasOwn(view.extensions??{},k))
    check(names.length<=1,at,'Use one Meshopt extension per buffer view.')
    const key=names[0]
    check(integer(view.buffer,buffers.length-1),at,'Invalid fallback buffer index.')
    if(key && enabled(key,at,!!buffers[view.buffer])) {
      const x=view.extensions[key]
      check(x && typeof x==='object',at,'Missing Meshopt stream description.')
      const data=await meshoptStream(x,view,bytes(x,at),at,reserve)
      payloads.push(data)
      report.decoded.push({at,codec:'meshopt',bytes:data.length})
    } else payloads.push(bytes(view,at))
    if(key) remove(view,key)
  }
  const originalViews=payloads.length
  const accessors=doc.accessors=list('accessors'),seen=new Map()
  check(accessors.every(a=>a && typeof a==='object'),'#/accessors','Expected accessor records.')
  for(const [i,mesh] of list('meshes').entries()) for(const [j,p] of mesh.primitives.entries()) {
    const at='#/meshes/'+i+'/primitives/'+j
    if(!Object.hasOwn(p.extensions??{},draco)) continue
    const x=p.extensions[draco]
    const refs=[...Object.values(p.attributes??{}),...(p.indices===undefined?[]:[p.indices])]
    const fallback=p.attributes?.POSITION!==undefined && refs.every(index=>
      integer(index,accessors.length-1) && (integer(accessors[index].bufferView,originalViews-1) || accessors[index].sparse))
    if(enabled(draco,at,fallback)) {
      check(integer(x?.bufferView,originalViews-1),at,'Invalid Draco buffer view.')
      const streams=await dracoStreams(payloads[x.bufferView],accessors,p,x.attributes,at,reserve)
      for(const {index,data} of streams) {
        const a=accessors[index]
        if(seen.has(index)) {
          check(Buffer.from(data).equals(seen.get(index)),at,'Conflicting values for shared accessor '+index+'.')
          continue
        }
        seen.set(index,data)
        a.bufferView=append(data)
        a.byteOffset=0
      }
      report.decoded.push({at,codec:'draco',streams:streams.length})
    }
    remove(p,draco)
  }
  if(!accessors.length) delete doc.accessors
  const images=list('images'),basisImages=new Set()
  for(const [i,t] of list('textures').entries()) {
    if(!Object.hasOwn(t.extensions??{},basis)) continue
    const at='#/textures/'+i
    if(enabled(basis,at,integer(t.source,images.length-1))) {
      const id=t.extensions[basis]?.source
      check(integer(id,images.length-1),at,'Invalid Basis image source.')
      t.source=id
      basisImages.add(id)
    }
    remove(t,basis)
  }
  for(const [i,image] of images.entries()) {
    const at='#/images/'+i
    const embedded=integer(image.bufferView,originalViews-1)
    check(embedded?image.uri===undefined:image.bufferView===undefined,at,'Ambiguous or invalid image source.')
    let payload=embedded?payloads[image.bufferView]:uri(image.uri,at)
    if(basisImages.has(i)) {
      const t=await basisTexture(payload,[],at,reserve)
      payload=png(t.chains.rgba8[0])
      image.mimeType='image/png'
      report.decoded.push({at,codec:'basis',width:t.width,height:t.height,levels:t.chains.rgba8.length})
    } else if(!embedded) {
      image.mimeType??=image.uri.startsWith('data:')?image.uri.slice(5,image.uri.indexOf(';')):
        ({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',avif:'image/avif',ktx2:'image/ktx2'})[
          image.uri.split('.').at(-1).toLowerCase()]
    }
    check(typeof image.mimeType==='string' && image.mimeType.startsWith('image/'),at,'Declare the image MIME type.')
    if(!embedded || basisImages.has(i)) image.bufferView=append(payload)
    delete image.uri
  }
  for(const name of required) check(native.includes(name)||used.has(name),'#/extensionsRequired',
    'No supported binding for '+name+'.','gltf.extension')
  for(const key of ['extensionsRequired','extensionsUsed']) {
    const keep=list(key).filter(name=>!types.has(name))
    if(keep.length) doc[key]=keep
    else delete doc[key]
  }
  return {glb:pack(doc,payloads),report}
}

try {
  const result=kind==='texture'?await texture(input,targets,reserve):await prepare()
  const transfer=result.glb?[result.glb.buffer]:Object.values(result.chains).flat().map(m=>m.data.buffer)
  parentPort.postMessage({result},transfer)
} catch(e) {
  parentPort.postMessage({error:{code:e.code??'codecs.invalid',object:e.object??'input',
    hint:String(e.message??'Invalid compressed asset.').slice(0,512)}})
}
