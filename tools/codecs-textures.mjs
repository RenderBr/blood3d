import { deflateSync } from 'node:zlib'
import { check, integer, dataRange, runtime } from './codecs-runtime.mjs'

const maxPixels=4096*1024
function imageSize(w,h,at) {
  check(integer(w,4096,1) && integer(h,4096,1) && w*h<=maxPixels,at,
    'Use a 2D image up to 4096 pixels per axis and 4,194,304 pixels total.','codecs.limit')
}
const blockSize=(w,h)=>Math.ceil(w/4)*Math.ceil(h/4)*16
const formats={rgba8:13,astc:10,bc7:7,bc3:3,etc2:1}
const ktxMagic=Buffer.from('ab4b5458203230bb0d0a1a0a','hex')

export async function basisTexture(data,targets,at,reserve) {
  const b=Buffer.from(data.buffer,data.byteOffset,data.byteLength)
  check(b.length>=104 && b.subarray(0,12).equals(ktxMagic) && b.readUInt32LE(12)===0 &&
    b.readUInt32LE(16)===1 && b.readUInt32LE(28)===0 && b.readUInt32LE(32)===0 && b.readUInt32LE(36)===1,at,
    'Expected one 2D Basis Universal KTX2 image.')
  const width=b.readUInt32LE(20),height=b.readUInt32LE(24)
  imageSize(width,height,at)
  const levels=b.readUInt32LE(40),scheme=b.readUInt32LE(44),indexEnd=80+24*levels
  check(integer(levels,1+Math.floor(Math.log2(Math.max(width,height))),1) && b.length>=indexEnd &&
    scheme<=2,at,'Invalid mip count or unsupported KTX2 supercompression.')
  const ranges=[]
  function range(offset,length) {
    check(offset>=indexEnd && ranges.every(([a,z])=>offset>=z || offset+length<=a),
      at,'Overlapping KTX2 payloads.')
    dataRange(b,offset,length,at)
    ranges.push([offset,offset+length])
  }
  range(b.readUInt32LE(48),b.readUInt32LE(52))
  if(b.readUInt32LE(60)) range(b.readUInt32LE(56),b.readUInt32LE(60))
  if(b.readBigUInt64LE(72)) range(Number(b.readBigUInt64LE(64)),Number(b.readBigUInt64LE(72)))
  const requested=[...new Set(['rgba8',...targets])]
  for(let i=0;i<levels;i++) {
    const p=80+i*24,w=Math.max(1,width>>i),h=Math.max(1,height>>i)
    const length=Number(b.readBigUInt64LE(p+8)),raw=Number(b.readBigUInt64LE(p+16))
    range(Number(b.readBigUInt64LE(p)),length)
    check(scheme===1 ? raw===0 : raw===blockSize(w,h) && (scheme!==0 || raw===length),at,
      'Unexpected KTX2 mip length at level '+i+'.')
    reserve(w*h*4+(requested.length-1)*blockSize(w,h),at)
  }
  const m=await runtime('basis')
  const file=new m.KTX2File(data)
  try {
    check(file.isValid() && file.getWidth()===width && file.getHeight()===height &&
      file.getLevels()===levels && (file.isUASTC() || file.isETC1S()) && file.startTranscoding(),
      at,'Failed to open Basis Universal ETC1S or UASTC mip chain.')
    const chains={}
    for(const target of requested) {
      const fmt=formats[target]
      chains[target]=[]
      for(let i=0;i<levels;i++) {
        const w=Math.max(1,width>>i),h=Math.max(1,height>>i)
        const size=file.getImageTranscodedSizeInBytes(i,0,0,fmt)
        check(size===(target==='rgba8'?w*h*4:blockSize(w,h)),at,'Unexpected transcoded mip size.')
        const pixels=new Uint8Array(size)
        check(file.transcodeImage(pixels,i,0,0,fmt,0,-1,-1),at,'Unable to transcode '+target+' mip '+i+'.')
        chains[target].push({width:w,height:h,data:pixels})
      }
    }
    return {width,height,srgb:file.getDFDTransferFunc()===2,chains}
  } finally {file.close();file.delete()}
}

function crc(bytes) {
  let n=0xffffffff
  for(const byte of bytes) {
    n^=byte
    for(let k=0;k<8;k++) n=(n>>>1)^((n&1)?0xedb88320:0)
  }
  return (n^0xffffffff)>>>0
}
export function png({width,height,data}) {
  function chunk(name,payload) {
    const buf=Buffer.alloc(12+payload.length)
    buf.writeUInt32BE(payload.length)
    buf.write(name,4)
    buf.set(payload,8)
    buf.writeUInt32BE(crc(buf.subarray(4,-4)),buf.length-4)
    return buf
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height,4)
  header.set([8,6],8)
  const rows=Buffer.alloc((width*4+1)*height)
  for(let i=0;i<height;i++) rows.set(data.subarray(i*width*4,(i+1)*width*4),i*(width*4+1)+1)
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))])
}

function floatTexture(width,height) {
  return {width,height,srgb:false,chains:{rgba32f:[{width,height,data:new Float32Array(width*height*4)}]}}
}

// Standard -Y +X Radiance scanlines, either flat RGBE or separate channel runs.
function radiance(b) {
  const at='HDR'
  const header=b.subarray(0,8192).toString('latin1')
  const m=/^#\?(?:RADIANCE|RGBE)\r?\n(?:[^\n]+\n)*?\r?\n-Y (\d+) \+X (\d+)\r?\n/.exec(header)
  check(m && m[0].includes('FORMAT=32-bit_rle_rgbe'),at,'Use Radiance RGBE with -Y +X orientation.')
  const w=Number(m[2]),h=Number(m[1])
  imageSize(w,h,at)
  const texture=floatTexture(w,h),pixels=texture.chains.rgba32f[0].data
  const row=new Uint8Array(w*4)
  let p=m[0].length,j=0
  for(let y=0;y<h;y++) {
    if(w>=8 && b[p]===2 && b[p+1]===2 && !(b[p+2]&128)) {
      check(p+4<=b.length && b.readUInt16BE(p+2)===w,at,'Invalid scanline width.')
      p+=4
      for(let c=0;c<4;c++) {
        let x=0
        while(x<w) {
          const code=b[p++],n=code>128?code-128:code
          check(n>0 && x+n<=w && p+(code>128?1:n)<=b.length,at,'Invalid scanline run.')
          for(let k=0;k<n;k++) {
            row[4*x+c]=b[code>128?p:p++]
            x++
          }
          if(code>128) p++
        }
      }
    } else {row.set(dataRange(b,p,w*4,at));p+=w*4}
    for(let x=0;x<w*4;x+=4) {
      const factor=row[x+3]?2**(row[x+3]-136):0
      for(let c=0;c<3;c++) pixels[j++]=row[x+c]*factor
      pixels[j++]=1
    }
  }
  return texture
}

function half(bits) {
  const e=(bits>>10)&31,f=bits&1023
  return (bits&32768?-1:1)*(e===31?NaN:e===0?f*2**-24:(1+f/1024)*2**(e-15))
}

// One scanline part, uncompressed, full-rate RGB or RGBA in HALF/FLOAT.
function exr(b) {
  const at='EXR'
  check(b.length>=9 && b.readUInt32LE(4)===2,at,'Use a single-part scanline OpenEXR v2 image.')
  let p=8
  function name(limit) {
    const end=b.subarray(p,Math.min(limit,p+32)).indexOf(0)
    check(end>=0,at,'Invalid attribute or channel name.')
    const text=b.toString('ascii',p,p+end)
    p+=end+1
    return text
  }
  const entries=new Map(),channels=[]
  while(true) {
    const key=name(b.length)
    if(!key) break
    const type=name(b.length)
    check(!entries.has(key) && entries.size<256 && p+4<=b.length,at,'Invalid header.')
    const n=b.readUInt32LE(p)
    p+=4
    const bytes=dataRange(b,p,n,at)
    entries.set(key,{type,bytes})
    p+=n
  }
  const get=(key,type,size)=>{
    const v=entries.get(key)
    check(v?.type===type && (!size || v.bytes.length===size),at,'Invalid '+key+' attribute.')
    return v.bytes
  }
  check(get('compression','compression',1)[0]===0,at,'Use uncompressed scanlines.')
  const box=get('dataWindow','box2i',16),y0=box.readInt32LE(4)
  const w=box.readInt32LE(8)-box.readInt32LE(0)+1,h=box.readInt32LE(12)-y0+1
  imageSize(w,h,at)
  const list=get('channels','chlist')
  let q=0,rowBytes=0
  while(q<list.length-1) {
    const c='RGBA'.indexOf(String.fromCharCode(list[q]))
    check(q+18<=list.length && list[q+1]===0 && c>=0 && !channels.some(v=>v.c===c) &&
      list.readInt32LE(q+10)===1 && list.readInt32LE(q+14)===1,at,'Use full-resolution RGB(A) channels.')
    const type=list.readUInt32LE(q+2)
    check(type===1 || type===2,at,'Use HALF or FLOAT channels.')
    channels.push({c,type})
    rowBytes+=w*type*2
    q+=18
  }
  check(q===list.length-1 && list[q]===0 && [0,1,2].every(i=>channels.some(v=>v.c===i)) &&
    p+h*8<=b.length,at,'Invalid channel list or offset table.')
  const texture=floatTexture(w,h),pixels=texture.chains.rgba32f[0].data
  const seen=new Set()
  for(let i=3;i<pixels.length;i+=4) pixels[i]=1
  for(let i=0;i<h;i++) {
    let k=Number(b.readBigUInt64LE(p+8*i))
    check(integer(k,b.length-rowBytes-8,p+h*8) && b.readUInt32LE(k+4)===rowBytes,at,'Invalid scanline.')
    const y=b.readInt32LE(k)-y0
    check(integer(y,h-1) && !seen.has(y),at,'Invalid row number.')
    seen.add(y)
    k+=8
    for(const {c,type} of channels) for(let x=0;x<w;x++) {
      const value=type===1?half(b.readUInt16LE(k)):b.readFloatLE(k)
      check(Number.isFinite(value),at,'Non-finite channel value.')
      pixels[(y*w+x)*4+c]=value
      k+=2*type
    }
  }
  return texture
}

export async function texture(input,targets,reserve) {
  const b=Buffer.from(input.buffer,input.byteOffset,input.length)
  if(b[0]===35) return radiance(b)
  if(b.length>=4 && b.readUInt32LE()===20000630) return exr(b)
  return basisTexture(b,targets,'KTX2',reserve)
}
