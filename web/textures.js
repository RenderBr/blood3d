// One texture per source and storage/sampler configuration, per WebGL context.
// Only the GPU pool owns WebGLTexture handles. Weak keys keep the lookup from
// retaining replaced images or video frames after the last descriptor is gone.
const textureKeys = new WeakMap()
const textureTargets = new Map([
  ['2d',['TEXTURE_2D','TEXTURE_BINDING_2D']],
  ['3d',['TEXTURE_3D','TEXTURE_BINDING_3D']],
  ['array',['TEXTURE_2D_ARRAY','TEXTURE_BINDING_2D_ARRAY']],
  ['cube',['TEXTURE_CUBE_MAP','TEXTURE_BINDING_CUBE_MAP']]
])
const textureFormats = new Map([
  ['rgba8',['RGBA8','RGBA',4,Uint8Array,'UNSIGNED_BYTE']],
  ['rgb8',['RGB8','RGB',3,Uint8Array,'UNSIGNED_BYTE']],
  ['rg8',['RG8','RG',2,Uint8Array,'UNSIGNED_BYTE']],
  ['r8',['R8','RED',1,Uint8Array,'UNSIGNED_BYTE']],
  ['rgba32f',['RGBA32F','RGBA',4,Float32Array,'FLOAT']],
  ['r32f',['R32F','RED',1,Float32Array,'FLOAT']],
  ['depth16',['DEPTH_COMPONENT16','DEPTH_COMPONENT',1,Uint16Array,'UNSIGNED_SHORT']]
])
const textureFilter = new Map([
  ['linear','LINEAR'],['nearest','NEAREST'],
  ['nearest-mipmap-nearest','NEAREST_MIPMAP_NEAREST'],['nearest-mipmap-linear','NEAREST_MIPMAP_LINEAR'],
  ['linear-mipmap-nearest','LINEAR_MIPMAP_NEAREST'],['linear-mipmap-linear','LINEAR_MIPMAP_LINEAR']
])
const textureWrap = new Map([['clamp','CLAMP_TO_EDGE'],['repeat','REPEAT'],['mirror','MIRRORED_REPEAT']])
function textureCheck(condition, reason) {
  if (!condition) throw Error('Texture: '+reason)
}
function textureDimensions(source) {
  return [source.videoWidth ?? source.naturalWidth ?? source.width,source.videoHeight ?? source.naturalHeight ?? source.height]
}
function texturePixels(x) { return Array.isArray(x) || ArrayBuffer.isView(x) }

function texturePlan(gl, descriptor) {
  textureCheck(descriptor && typeof descriptor==='object','missing texture descriptor')
  const {data,target='2d',format='rgba8',colorSpace='linear',flipY=false,premultiplyAlpha=false,
    depth=1,mipmaps=false,wrapS='clamp',wrapT='clamp',wrapR='clamp',anisotropy=1} = descriptor
  textureCheck(textureTargets.has(target),'unsupported target '+target)
  textureCheck(textureFormats.has(format),'unsupported format '+format)
  const [targetName,bindingName] = textureTargets.get(target)
  const [storageName,layout,channels,ArrayType,scalar] = textureFormats.get(format)
  const volume = target==='3d' || target==='array', cube = target==='cube'
  const floating = ArrayType===Float32Array, depthMap = format==='depth16'
  const srgb = colorSpace==='srgb'
  textureCheck(colorSpace==='linear' || srgb,'unsupported color space '+colorSpace)
  textureCheck(!srgb || format==='rgba8' || format==='rgb8','sRGB requires rgb8 or rgba8')
  textureCheck(!depthMap || (target==='2d' && !mipmaps),'depth16 requires a 2D texture without mipmaps')
  textureCheck(!premultiplyAlpha || channels===4,'premultiplyAlpha requires RGBA')
  textureCheck([flipY,premultiplyAlpha,mipmaps].every(v=>typeof v==='boolean'),'flags must be booleans')
  const faces = cube ? data : [data]
  textureCheck(!cube || (Array.isArray(faces) && faces.length===6),'provide six cube faces')
  textureCheck(faces[0] && typeof faces[0]==='object','missing source')
  const dom = !texturePixels(faces[0])
  textureCheck(!dom || (format==='rgba8' && !volume),'image sources require 2d or cube rgba8')
  const [w,h] = dom ? textureDimensions(faces[0]) : []
  const width = descriptor.width ?? w, height = descriptor.height ?? h
  const limit = gl.getParameter(cube ? gl.MAX_CUBE_MAP_TEXTURE_SIZE : target==='3d' ? gl.MAX_3D_TEXTURE_SIZE : gl.MAX_TEXTURE_SIZE)
  const layers = target==='array' ? gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) : target==='3d' ? limit : 1
  textureCheck([width,height].every(n=>Number.isInteger(n) && n>0 && n<=limit) &&
    Number.isInteger(depth) && depth>0 && depth<=layers,'invalid dimensions or source not ready')
  textureCheck(!cube || width===height,'cube faces must be square')
  for (const source of faces) {
    textureCheck(source && typeof source==='object' && dom===!texturePixels(source),'inconsistent image sources')
    if (dom) {
      const [x,y] = textureDimensions(source)
      textureCheck(x===width && y===height,'source dimensions differ from descriptor')
    }
  }

  const linear = !depthMap && (!floating || !!gl.getExtension('OES_texture_float_linear'))
  const {minFilter=mipmaps ? 'linear-mipmap-linear' : linear ? 'linear' : 'nearest',
    magFilter=linear ? 'linear' : 'nearest'} = descriptor
  textureCheck(textureFilter.has(minFilter) && ['linear','nearest'].includes(magFilter),'unsupported filter')
  textureCheck(mipmaps || !minFilter.includes('mipmap'),'enable mipmaps before using a mipmap filter')
  textureCheck(linear || (!minFilter.includes('linear') && magFilter==='nearest'),'linear filtering unavailable for '+format)
  textureCheck(!mipmaps || !floating || (linear && gl.getExtension('EXT_color_buffer_float')),
    'generating floating point mipmaps requires float filtering and render targets')
  // SRGB8 is filterable but not color-renderable for generateMipmap.
  const expand = mipmaps && srgb && channels===3
  textureCheck([wrapS,wrapT,wrapR].every(w=>textureWrap.has(w)),'unsupported wrapping')
  textureCheck(Number.isFinite(anisotropy) && anisotropy>=1,'anisotropy must be at least one')
  const ext = anisotropy>1 && gl.getExtension('EXT_texture_filter_anisotropic')
  textureCheck(anisotropy===1 || (linear && ext && anisotropy<=gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
    'anisotropy is unsupported or exceeds the device limit')
  const levels = mipmaps ? Math.floor(Math.log2(Math.max(width,height,target==='3d' ? depth : 1)))+1 : 1
  const key = [target,format,width,height,depth,srgb,flipY,premultiplyAlpha,mipmaps,minFilter,magFilter,
    wrapS,wrapT,wrapR,anisotropy].join('/')
  let variants = textureKeys.get(data)
  if (!variants) textureKeys.set(data,variants=new Map())
  if (!variants.has(key)) variants.set(key,{})
  return {key:variants.get(key),descriptor,faces,volume,cube,dom,width,height,depth,srgb,flipY,
    premultiplyAlpha,levels,channels,ArrayType,anisotropy,ext,minFilter,magFilter,wrapS,wrapT,wrapR,
    expand,storage:srgb ? (channels===4 || expand ? gl.SRGB8_ALPHA8 : gl.SRGB8) : gl[storageName],
    layout:expand ? gl.RGBA : gl[layout],scalar:gl[scalar],target:gl[targetName],binding:gl[bindingName]}
}

function textureArray(plan, data, length) {
  const {ArrayType} = plan
  textureCheck(texturePixels(data) && data.length===length,'incorrect scalar count')
  textureCheck(Array.isArray(data) || data instanceof ArrayType ||
    (ArrayType===Uint8Array && data instanceof Uint8ClampedArray),'wrong typed array for this format')
  if (data instanceof ArrayType && ArrayType!==Float32Array) return data
  const result = data instanceof ArrayType ? data : new ArrayType(length)
  for (let i=0;i<length;i++) {
    const v = data[i]
    textureCheck(Number.isFinite(v),'non-finite texel')
    if (result!==data) result[i] = v
    textureCheck(ArrayType===Float32Array ? Number.isFinite(result[i]) : result[i]===v,'texel out of range')
  }
  return result
}

// Store linear-premultiplied RGB. SRGB8_ALPHA8 decodes RGB in hardware and
// leaves alpha linear, so perform multiplication between decode and encode.
function texturePremultiply(c,alpha,srgb) {
  if (!srgb) return c*alpha
  const normalized = c/255
  const linear = (normalized<=.04045 ? normalized/12.92 : ((normalized+.055)/1.055)**2.4)*alpha
  return 255*(linear<=.0031308 ? 12.92*linear : 1.055*linear**(1/2.4)-.055)
}
function texturePrepare(plan, data, w, h, d) {
  const {channels,flipY,premultiplyAlpha,srgb,ArrayType} = plan
  if (!flipY && !premultiplyAlpha && !plan.expand) return data
  const stride = plan.expand ? 4 : channels
  const result = new ArrayType(w*h*d*stride)
  for (let z=0;z<d;z++) for (let y=0;y<h;y++) {
    let start = (z*h+y)*w*channels
    let dest = (z*h+(flipY ? h-1-y : y))*w*stride
    if (!plan.expand) result.set(data.subarray(start,start+w*channels),dest)
    else for (let x=0;x<w;x++) {
      result[dest++]=data[start++]
      result[dest++]=data[start++]
      result[dest++]=data[start++]
      result[dest++]=255
    }
  }
  if (premultiplyAlpha) {
    const floating = ArrayType===Float32Array
    for (let i=0;i<result.length;i+=4) {
      const alpha = result[i+3]/(floating ? 1 : 255)
      for (let channel=0;channel<3;channel++) {
        const value = texturePremultiply(result[i+channel],alpha,srgb)
        result[i+channel] = floating ? value : Math.round(value)
      }
    }
  }
  return result
}

// Preserve the caller's binding and pixel unpack layout across uploads.
function textureUpload(gl,plan,texture,fn) {
  const flags = [
    [gl.UNPACK_ALIGNMENT,1],[gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE],
    [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false],[gl.UNPACK_FLIP_Y_WEBGL,false],
    [gl.UNPACK_ROW_LENGTH,0],[gl.UNPACK_IMAGE_HEIGHT,0],[gl.UNPACK_SKIP_ROWS,0],
    [gl.UNPACK_SKIP_PIXELS,0],[gl.UNPACK_SKIP_IMAGES,0]
  ]
  const old = gl.getParameter(plan.binding), buffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING)
  for (const pair of flags) pair.push(gl.getParameter(pair[0]))
  try {
    if (buffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,null)
    gl.bindTexture(plan.target,texture)
    for (const [name,value,previous] of flags) if (value!==previous) gl.pixelStorei(name,value)
    fn()
    if (plan.levels>1) gl.generateMipmap(plan.target)
  } finally {
    gl.bindTexture(plan.target,old)
    if (buffer) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER,buffer)
    for (const [name,,previous] of flags) gl.pixelStorei(name,previous)
  }
}
function textureWrite(gl, plan, face, x, y, z, w, h, d, source) {
  const {target,cube,volume,flipY,layout,scalar} = plan
  const destination = cube ? gl.TEXTURE_CUBE_MAP_POSITIVE_X+face : target
  if (plan.dom) {
    const [width,height] = textureDimensions(source)
    textureCheck(width===w && height===h,'image size changed, replace the descriptor')
    // ImageBitmap ignores WebGL unpack flags. Stage only when conversion
    // is required, and keep ordinary canvas/video frames on the direct path.
    const bitmap = typeof ImageBitmap!=='undefined' && source instanceof ImageBitmap
    if (plan.premultiplyAlpha || (bitmap && flipY)) {
      if (typeof ImageData!=='undefined' && source instanceof ImageData) source = source.data
      else {
        const temp = new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true})
        temp.drawImage(source,0,0)
        source = temp.getImageData(0,0,w,h).data
      }
    } else {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flipY)
      gl.texSubImage2D(destination,0,0,0,layout,scalar,source)
      return
    }
  }
  const data = texturePrepare(plan,source,w,h,d)
  const dy = flipY ? plan.height-h-y : y
  if (volume) gl.texSubImage3D(target,0,x,dy,z,w,h,d,layout,scalar,data)
  else gl.texSubImage2D(destination,0,x,dy,w,h,layout,scalar,data)
}
function textureFull(gl,plan) {
  const {width,height,depth} = plan
  for (const [i,face] of plan.faces.entries()) {
    const data = plan.dom ? face : textureArray(plan,face,width*height*depth*plan.channels)
    textureWrite(gl,plan,i,0,0,0,width,height,depth,data)
  }
}

function textureOpen(gl,scope,descriptor) {
  const plan = texturePlan(gl,descriptor)
  const {target,levels,storage,width,height,depth} = plan
  const lease = scope.textureLease(plan.key, texture => {
    textureUpload(gl,plan,texture,()=>{
      if (plan.volume) gl.texStorage3D(target,levels,storage,width,height,depth)
      else gl.texStorage2D(target,levels,storage,width,height)
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl[textureFilter.get(plan.minFilter)])
      gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl[textureFilter.get(plan.magFilter)])
      gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl[textureWrap.get(plan.wrapS)])
      gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl[textureWrap.get(plan.wrapT)])
      gl.texParameteri(target,gl.TEXTURE_WRAP_R,gl[textureWrap.get(plan.wrapR)])
      if (plan.ext) gl.texParameterf(target,plan.ext.TEXTURE_MAX_ANISOTROPY_EXT,plan.anisotropy)
      textureFull(gl,plan)
    })
  })
  return {plan,lease}
}

export function acquireTexture(gl,scope,descriptor) {
  let {plan,lease} = textureOpen(gl,scope,descriptor)
  const units = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)
  const handle = {
    get descriptor() { return plan.descriptor },
    get target() { return plan.descriptor.target ?? '2d' },
    bind(unit) {
      textureCheck(Number.isInteger(unit) && unit>=0 && unit<units,'invalid texture unit')
      const texture = lease.handle
      gl.activeTexture(gl.TEXTURE0+unit)
      gl.bindTexture(plan.target,texture)
    },
    replace(next) {
      textureCheck(next && (next.target ?? '2d')===handle.target &&
        (next.premultiplyAlpha ?? false)===plan.premultiplyAlpha,'target and alpha convention must stay unchanged')
      const replacement = textureOpen(gl,scope,next)
      lease.release()
      plan = replacement.plan
      lease = replacement.lease
      return handle
    },
    refresh() {
      textureUpload(gl,plan,lease.handle,()=>textureFull(gl,plan))
    },
    update({data,x=0,y=0,z=0,width,height,depth=1,face=0}) {
      const texture = lease.handle
      textureCheck(!plan.dom,'edit the DOM source and refresh it')
      textureCheck([x,y,z,face].every(i=>Number.isInteger(i) && i>=0) &&
        [width,height,depth].every(i=>Number.isInteger(i) && i>0) &&
        x+width<=plan.width && y+height<=plan.height && z+depth<=plan.depth &&
        face<plan.faces.length,'invalid update region')
      const row = width*plan.channels
      const patch = textureArray(plan,data,row*height*depth).slice()
      const source = plan.faces[face]
      textureCheck(!Object.isFrozen(source),'numeric updates need a mutable source')
      textureUpload(gl,plan,texture,()=>textureWrite(gl,plan,face,x,y,z,width,height,depth,patch))
      // Keep the canonical pre-flip source for context restoration.
      for (let k=0;k<depth;k++) for (let j=0;j<height;j++) {
        const start = ((z+k)*plan.height*plan.width+(y+j)*plan.width+x)*plan.channels
        const offset = (k*height+j)*row
        for (let i=0;i<row;i++) source[start+i] = patch[offset+i]
      }
    }
  }
  return handle
}
