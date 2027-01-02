import { createResources } from './resources.js'

// Only advertise formats reported by this particular WebGL context. Recheck
// after restoration because a fallback adapter may support different blocks.
function formats(gl,srgb,allowLossy) {
  const choices=[]
  for(const [name,extension,linear,gamma] of [
    ['astc','WEBGL_compressed_texture_astc','COMPRESSED_RGBA_ASTC_4x4_KHR','COMPRESSED_SRGB8_ALPHA8_ASTC_4x4_KHR'],
    ['bc7','EXT_texture_compression_bptc','COMPRESSED_RGBA_BPTC_UNORM_EXT','COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT'],
    ['bc3',srgb?'WEBGL_compressed_texture_s3tc_srgb':'WEBGL_compressed_texture_s3tc',
      'COMPRESSED_RGBA_S3TC_DXT5_EXT','COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT'],
    ['etc2','WEBGL_compressed_texture_etc','COMPRESSED_RGBA8_ETC2_EAC','COMPRESSED_SRGB8_ALPHA8_ETC2_EAC']
  ]) {
    // BC3/ETC2 can substantially change the small, high-contrast tail mips.
    if(!allowLossy && (name==='bc3'||name==='etc2')) continue
    const ext=gl.getExtension(extension)
    const format=ext?.[srgb?gamma:linear]
    if(format && gl.getParameter(gl.COMPRESSED_TEXTURE_FORMATS).includes(format)) {
      choices.push([name,format])
    }
  }
  return choices
}

export function textureTargets(gl,{srgb=false,allowLossy=false}={}) {
  return formats(gl,srgb,allowLossy).map(([name])=>name)
}

function upload(gl,handle,format,key,levels) {
  const target=gl.TEXTURE_2D,previous=gl.getParameter(gl.TEXTURE_BINDING_2D)
  const buffer=gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING)
  const flags=[
    [gl.UNPACK_ALIGNMENT,1],[gl.UNPACK_FLIP_Y_WEBGL,false],[gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false],
    [gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE],[gl.UNPACK_ROW_LENGTH,0],[gl.UNPACK_IMAGE_HEIGHT,0],
    [gl.UNPACK_SKIP_ROWS,0],[gl.UNPACK_SKIP_PIXELS,0],[gl.UNPACK_SKIP_IMAGES,0]
  ].map(([p,v])=>[p,v,gl.getParameter(p)])
  try {
    if(buffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,null)
    gl.bindTexture(target,handle)
    for(const [p,v] of flags) gl.pixelStorei(p,v)
    for(const [i,{width,height,data}] of levels.entries()) {
      if(key==='rgba8' || key==='rgba32f') {
        gl.texImage2D(target,i,format,width,height,0,gl.RGBA,key==='rgba8'?gl.UNSIGNED_BYTE:gl.FLOAT,data)
      } else gl.compressedTexImage2D(target,i,format,width,height,0,data)
    }
    const linear=key!=='rgba32f'||gl.getExtension('OES_texture_float_linear')
    gl.texParameteri(target,gl.TEXTURE_BASE_LEVEL,0)
    gl.texParameteri(target,gl.TEXTURE_MAX_LEVEL,levels.length-1)
    gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,linear?gl.LINEAR:gl.NEAREST)
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,linear?(levels.length>1?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR):gl.NEAREST)
    gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    const error=gl.getError()
    if(error!==gl.NO_ERROR) throw Error('Texture upload failed for '+key+' ('+error+').')
  } finally {
    for(const [p,,v] of flags) gl.pixelStorei(p,v)
    gl.bindTexture(target,previous)
    if(buffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,buffer)
  }
}

function validate(levels,width,height,key) {
  if(!Array.isArray(levels) || !levels.length || levels.length>1+Math.floor(Math.log2(Math.max(width,height)))) {
    throw Error('Invalid mip level count.')
  }
  for(const mip of levels) {
    const expected=key==='rgba8'||key==='rgba32f'?width*height*4:Math.ceil(width/4)*Math.ceil(height/4)*16
    if(mip.width!==width || mip.height!==height || !(mip.data instanceof (key==='rgba32f'?Float32Array:Uint8Array)) ||
      mip.data.length!==expected) throw Error('Invalid '+key+' mip data or dimensions.')
    width=Math.max(1,width>>1)
    height=Math.max(1,height>>1)
  }
}

// Read the standalone JSON produced by tools/codecs.mjs. Check the encoded
// footprint before decoding. Float32 data uses the writer's little-endian order.
export function unpackTexture(text) {
  if(typeof text!=='string' || text.length>96*1024*1024) throw Error('Expected a texture bundle up to 96 MiB.')
  const result=JSON.parse(text)
  const {width,height,chains}=result
  if(![width,height].every(x=>Number.isInteger(x) && x>0 && x<=4096) ||
    width*height>4194304 || typeof result.srgb!=='boolean' || !chains ||
    Boolean(chains.rgba8)===Boolean(chains.rgba32f)) throw Error('Invalid texture bundle header.')
  let remaining=64*1024*1024
  for(const [key,levels] of Object.entries(chains)) {
    if(!['rgba8','rgba32f','bc3','bc7','astc','etc2'].includes(key) ||
      !Array.isArray(levels) || levels.length>13) throw Error('Unknown texture format or mip count.')
    for(const level of levels) {
      if(typeof level.data!=='string'||level.data.length>Math.ceil(remaining/3)*4) throw Error('Encoded mip too large.')
      const decoded=atob(level.data)
      remaining-=decoded.length
      if(remaining<0) throw Error('Texture bundle exceeds 64 MiB.')
      const bytes=new Uint8Array(decoded.length)
      for(let i=0;i<bytes.length;i++) bytes[i]=decoded.charCodeAt(i)
      level.data=key==='rgba32f'?new Float32Array(bytes.buffer):bytes
    }
    validate(levels,width,height,key)
  }
  return result
}

export function createPreparedTexture(gl,prepared,{srgb=prepared.srgb,allowLossy=false}={}) {
  const {width,height,chains}=prepared
  const fallback=chains.rgba32f?'rgba32f':'rgba8'
  if(![width,height].every(x=>Number.isInteger(x) && x>0 && x<=4096) ||
    width*height>4194304 || (srgb && fallback==='rgba32f')) throw Error('Invalid image dimensions or HDR color space.')
  validate(chains[fallback],width,height,fallback)
  const resources=createResources(gl,scope=>{
    if(Math.max(width,height)>gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw Error('Texture exceeds the adapter limit.')
    const selected=formats(gl,srgb,allowLossy).find(([key])=>chains[key] &&
      (key!=='bc3' || chains[key].every(m=>[m.width,m.height].every(x=>x<=2 || x%4===0))))
    const [key,format]=selected??[fallback,fallback==='rgba32f'?gl.RGBA32F:srgb?gl.SRGB8_ALPHA8:gl.RGBA8]
    const levels=chains[key]
    validate(levels,width,height,key)
    if(levels.length!==chains[fallback].length) throw Error('Mismatched mip chains.')
    const handle=scope.texture(undefined,t=>upload(gl,t,format,key,levels))
    return {key,handle,levels:levels.length}
  })
  const units=gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)
  const source={
    gl,
    bind(unit,attachment=0,depth=false) {
      if(attachment!==0 || depth || !Number.isInteger(unit) || unit<0 || unit>=units) throw Error('Invalid prepared texture binding.')
      const texture=resources.current.handle
      gl.activeTexture(gl.TEXTURE0+unit)
      gl.bindTexture(gl.TEXTURE_2D,texture)
    }
  }
  return {
    descriptor:{target:'2d',format:fallback,colorSpace:srgb?'srgb':'linear',renderTarget:source},
    bind:source.bind,dispose:resources.dispose,
    get state(){return resources.state},
    get format(){return resources.current.key},
    get levels(){return resources.current.levels}
  }
}
