import { readFileSync } from 'node:fs'
import { compileFunction } from 'node:vm'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export function check(ok,object,hint,code='codecs.invalid') {
  if(!ok) throw Object.assign(new Error(hint),{code,object})
}

export function integer(n,max=0xffffffff,min=0) {
  return Number.isSafeInteger(n) && n>=min && n<=max
}

export function dataRange(bytes,offset,size,at) {
  check(bytes && integer(offset) && integer(size,bytes.length-offset,1),at,'Out-of-bounds or empty byte range.')
  return bytes.subarray(offset,offset+size)
}

// Both pinned Emscripten modules declare one local memory with a 2 GiB
// ceiling. Restrict their private in-memory instances to 128 MiB. Fail on
// layout drift rather than silently accepting an unbounded replacement.
function boundedModule(file) {
  const wasm=readFileSync(file)
  let i=8
  function leb() {
    let n=0
    for(let b=0;b<=28 && i<wasm.length;b+=7) {
      const v=wasm[i++]
      n+=(v&127)*2**b
      if(v<128) return n
    }
    throw Error('Invalid packed module.')
  }
  while(i<wasm.length) {
    const type=leb(),length=leb(),end=i+length
    if(type===5) {
      check(leb()===1 && leb()===1 && leb()<=2048 && i+3===end && leb()===32768,
        'decoder','Unexpected Wasm memory layout. Install the pinned dependencies.')
      wasm.set([0x80,0x90,0],end-3) // 2048 pages, in a three-byte LEB field.
      return wasm
    }
    i=end
  }
  throw Error('Missing decoder memory.')
}

const require=createRequire(import.meta.url)
const libs=join(dirname(require.resolve('three')),'../examples/jsm/libs')
const loaded=new Map()
export async function runtime(name) {
  if(loaded.has(name)) return loaded.get(name)
  // Read only the two fixed CommonJS wrappers distributed in the ESM package.
  // No asset metadata or caller path participates in script resolution.
  const [script,binary]=name==='basis'
    ? ['basis/basis_transcoder.js','basis/basis_transcoder.wasm']
    : ['draco/gltf/draco_wasm_wrapper.js','draco/gltf/draco_decoder.wasm']
  const file=join(libs,script),mod={exports:{}}
  compileFunction(readFileSync(file,'utf8'),['module','exports','require','__filename','__dirname'],{filename:file})(
    mod,mod.exports,require,file,dirname(file))
  const m=await mod.exports({wasmBinary:boundedModule(join(libs,binary))})
  if(name==='basis') m.initializeBasis()
  loaded.set(name,m)
  return m
}
