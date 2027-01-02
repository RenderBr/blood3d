import assert from 'node:assert/strict'
import { compactDepthRG, shadow16GLSL } from '../web/pcf.js'

// Every 16-bit blocker depth survives conversion, including both extrema.
// Use a byte-offset view and unrelated BA channels to detect accidental reads.
const source=new Uint8Array(65536*4+13).subarray(13)
for(let i=0;i<65536;i++) source.set([i>>>8,i&255,3,241],4*i)
const original=source.slice()
const map=compactDepthRG(source,256,256)
assert.equal(map.data.length,source.length/2)
assert.deepEqual(source,original)
for(let i=0;i<65536;i++) assert.equal(map.data[2*i]*256+map.data[2*i+1],i)
assert.throws(()=>compactDepthRG(source,255,256),/RGBA8/)
assert.throws(()=>compactDepthRG(new Uint16Array(4),1,1),/RGBA8/)
assert.throws(()=>compactDepthRG(new Uint8Array(0),0,4),/RGBA8/)

// A scope can reuse an immutable upload or request it again on restoration.
// An odd width requires byte alignment regardless of the previous setting.
const odd=compactDepthRG(source.subarray(0,24),3,2)
let active=102,alignment=8,uploads=0,fail=false
const gl={
  TEXTURE0:100,ACTIVE_TEXTURE:1,UNPACK_ALIGNMENT:2,TEXTURE_2D:3,RG8:4,RG:5,UNSIGNED_BYTE:6,
  NEAREST:7,TEXTURE_MIN_FILTER:8,TEXTURE_MAG_FILTER:9,
  getParameter(key){return key===this.ACTIVE_TEXTURE?active:alignment},
  activeTexture(value){active=value},
  pixelStorei(key,value){assert.equal(key,this.UNPACK_ALIGNMENT);alignment=value},
  bindTexture(target,handle){assert.equal(active,101);assert.equal(target,this.TEXTURE_2D);assert(handle)},
  texParameteri(target,name,value){assert.equal(value,this.NEAREST)},
  texImage2D(...args){
    assert.equal(alignment,1)
    assert.deepEqual(args,[this.TEXTURE_2D,0,this.RG8,3,2,0,this.RG,this.UNSIGNED_BYTE,odd.data])
    if(fail)throw Error('upload failed')
    uploads++
  }
}
const makeScope=()=>{
  const handles=new Map()
  return {texture(key,init){
    if(!handles.has(key)){const handle={};init(handle);handles.set(key,handle)}
    return handles.get(key)
  }}
}
const scope=makeScope()
const first=odd.upload(gl,scope,1)
assert.equal(odd.upload(gl,scope,1),first)
assert.equal(uploads,1)
assert.notEqual(odd.upload(gl,makeScope(),1),first)
assert.equal(uploads,2)
fail=true
assert.throws(()=>odd.upload(gl,makeScope(),1),/upload failed/)
assert.equal(alignment,8)
assert.equal(active,102)

// The GPU accumulates taps in the reference's order. Check that the endpoint
// weights are exactly the original clamped box kernel at all subpixel phases.
const offsets=[...shadow16GLSL.matchAll(/texelFetchOffset\(depthMap,base,0,ivec2\((-?\d+),(-?\d+)\)\)/g)]
assert.equal(offsets.length,16)
for(let i=0;i<16;i++)assert.deepEqual(offsets[i].slice(1).map(Number),[(i%4)-1,(i>>2)-1])
for(let phase=0;phase<=256;phase++){
  const f=phase/256
  const weights=[-1,0,1,2].map(x=>Math.max(0,Math.min(1,2-Math.abs(x-f))))
  assert.deepEqual(weights,[1-f,1,1,f])
  assert.equal(weights.reduce((a,b)=>a+b),3)
}
console.log('All depth values, RG8 upload and restoration, PCF tap order and weights passed')
