// Original, tiny RGBE and OpenEXR scanlines with a known linear value.
import { Buffer } from 'node:buffer'

export function hdr(width=8) {
  const header=Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X '+width+'\n')
  return Buffer.concat([header,width===1 ? Buffer.from([128,64,32,130]):
    Buffer.from([2,2,0,width,128+width,128,128+width,64,128+width,32,128+width,130])])
}

export function exr() {
  const concat=Buffer.concat
  const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
  const float=n=>{const b=Buffer.alloc(4);b.writeFloatLE(n);return b}
  const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b}
  const str=s=>Buffer.from(s+'\0')
  const attr=(name,type,data)=>concat([str(name),str(type),u32(data.length),data])
  const channel=(name,type)=>concat([str(name),u32(type),u32(0),u32(1),u32(1)])
  const header=concat([u32(20000630),u32(2),
    attr('channels','chlist',concat([channel('B',1),channel('G',1),channel('R',2),Buffer.alloc(1)])),
    attr('compression','compression',Buffer.alloc(1)),
    attr('dataWindow','box2i',Buffer.alloc(16)),attr('displayWindow','box2i',Buffer.alloc(16)),
    attr('lineOrder','lineOrder',Buffer.alloc(1)),attr('pixelAspectRatio','float',float(1)),
    attr('screenWindowCenter','v2f',Buffer.alloc(8)),attr('screenWindowWidth','float',float(1)),Buffer.alloc(1)])
  return concat([header,u64(header.length+8),u32(0),u32(8),Buffer.from([0,0x38,0,0x3c]),float(2)])
}
