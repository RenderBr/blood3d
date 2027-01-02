// Asset authoring is intentionally separate from the Blood package and viewer.
// Only explicitly supplied resources cross into the disposable codec worker.
import { Worker } from 'node:worker_threads'
import { openSync, closeSync, fstatSync, readSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const maxInput=32*1024*1024
function check(ok,hint) {
  if(!ok) throw Object.assign(new Error(hint),{code:'codecs.input',object:'input'})
}
function copy(bytes) {
  check(bytes instanceof Uint8Array && bytes.length>0 && bytes.length<=maxInput,'Supply 1 byte to 32 MiB of data.')
  return new Uint8Array(bytes)
}

async function run(kind,bytes,{resources=new Map(),codecs=[],targets=[],signal,timeout=30000}={}) {
  check(Number.isInteger(timeout) && timeout>0 && timeout<=60000,'Timeout must be 1–60000 milliseconds.')
  check(resources instanceof Map && resources.size<=256,'Supply at most 256 resource entries in a Map.')
  check(Array.isArray(codecs) && codecs.length<=3 && codecs.every(c=>['draco','meshopt','basis'].includes(c)),
    'Available codecs are draco, meshopt and basis.')
  check(Array.isArray(targets) && targets.length<=4 && targets.every(t=>['astc','bc7','bc3','etc2'].includes(t)),
    'Choose optional GPU targets astc, bc7, bc3 or etc2.')
  signal?.throwIfAborted()
  const input=copy(bytes), files=new Map(), transferList=[input.buffer]
  let total=input.length
  for(const [name,data] of resources) {
    check(typeof name==='string' && name.length<=4096 && data instanceof Uint8Array &&
      (total+=data.length)<=maxInput,'Supply byte arrays with at most 32 MiB combined input.')
    const value=copy(data)
    files.set(name,value)
    transferList.push(value.buffer)
  }
  const worker=new Worker(new URL('./codecs-worker.mjs',import.meta.url),{
    workerData:{kind,input,files,codecs,targets},transferList,execArgv:[],
    resourceLimits:{maxOldGenerationSizeMb:128,maxYoungGenerationSizeMb:16}
  })
  let timer,abort
  try {
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(Object.assign(new Error('Decoding cancelled.'),{code:'codecs.cancelled'}))
      signal?.addEventListener('abort',abort,{once:true})
      timer=setTimeout(()=>reject(Object.assign(new Error('Decoder timed out.'),{code:'codecs.timeout'})),timeout)
      worker.once('message',({result,error})=>{
        if(error) reject(Object.assign(new Error(error.hint),error))
        else resolve(result)
      })
      worker.once('error',reject)
      worker.once('exit',code=>reject(Object.assign(new Error('Decoder worker exited early ('+code+').'),{code:'codecs.worker'})))
    })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
    await worker.terminate()
  }
}

// Convert to a single, offline GLB for blood3d.import_gltf.
export const prepareGltf=(bytes,options)=>run('gltf',bytes,options)
// Prepare a portable host texture with RGBA and optional block-compressed mip chains.
export const prepareTexture=(bytes,options)=>run('texture',bytes,options)

// Serialize raw bytes directly. A mip chain stays compact and round-trips
// binary floating-point channels without decimal expansion.
export function packTexture(prepared) {
  const json=JSON.stringify(prepared,(_,v)=>ArrayBuffer.isView(v)
    ? Buffer.from(v.buffer,v.byteOffset,v.byteLength).toString('base64'):v)
  check(Buffer.byteLength(json)<=96*1024*1024,'Texture bundle exceeds 96 MiB.')
  return json
}

function main(args) {
  const [source,destination,...flags]=args
  const texture=destination?.endsWith('.json')
  check(source && (texture || destination?.endsWith('.glb')),
    'Use node tools/codecs.mjs input.gltf output.glb [--draco] [--meshopt] [--basis] [--resource URI FILE]... or image.ktx2 texture.json [--target bc7]...')
  let left=maxInput
  function read(path) {
    const fd=openSync(path,'r')
    try {
      const {size}=fstatSync(fd)
      check(size>0 && size<=left,'Input file is empty or exceeds the combined 32 MiB limit.')
      left-=size
      const b=Buffer.alloc(size)
      check(readSync(fd,b,0,size,0)===size,'Incomplete input.')
      return b
    } finally {closeSync(fd)}
  }
  const files=new Map(),codecs=[],targets=[]
  for(let i=0;i<flags.length;i++) {
    const flag=flags[i]
    if(texture) {
      check(flag==='--target' && flags[i+1],'Use --target NAME with texture output.')
      targets.push(flags[++i])
    } else if(flag==='--resource') {
      const name=flags[++i],path=flags[++i]
      check(name && path && !files.has(name) && files.size<256,'Use --resource URI FILE once per resource.')
      files.set(name,read(path))
    } else {
      check(flag.startsWith('--'),'Unexpected argument '+flag)
      codecs.push(flag.slice(2))
    }
  }
  if(texture) return prepareTexture(read(source),{targets}).then(prepared=>{
    const {width,height,chains}=prepared
    writeFileSync(destination,packTexture(prepared),{flag:'wx'})
    console.log(JSON.stringify({ok:true,output:destination,width,height,targets:Object.keys(chains)}))
  })
  return prepareGltf(read(source),{resources:files,codecs}).then(({glb,report})=>{
    writeFileSync(destination,glb,{flag:'wx'})
    console.log(JSON.stringify({ok:true,output:destination,report}))
  })
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {await main(process.argv.slice(2))}
  catch(e) {
    console.error(JSON.stringify({ok:false,diagnostics:[{code:e.code??'codecs.invalid',object:e.object??'input',hint:e.message}]}))
    process.exitCode=1
  }
}
