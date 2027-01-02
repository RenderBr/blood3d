import { createResources } from './resources.js'

// Only the currently executing pass needs to remember touched sampler units.
// Nested passes can use different targets on the same WebGL2 context.
const targetScopes = new WeakMap()
function targetCheck(ok,message) {
  if (!ok) throw Error('Render target: '+message)
}
function targetRect(rect,width,height,label) {
  targetCheck(Array.isArray(rect) || ArrayBuffer.isView(rect) && rect.length===4,'invalid '+label)
  const [x,y,w,h] = rect
  targetCheck(rect.length===4 && [x,y,w,h].every(Number.isInteger) &&
    x>=0 && y>=0 && w>0 && h>0 && x+w<=width && y+h<=height,'invalid '+label)
  return rect
}
function targetComplete(gl) {
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
  targetCheck(status===gl.FRAMEBUFFER_COMPLETE,'incomplete framebuffer (0x'+status.toString(16)+')')
}
function targetFramebuffers(gl,run) {
  const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)
  const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)
  try { return run() }
  finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw)
  }
}

// clearBuffer* honors write masks and scissor. Keep the pass scissor, but
// never inherit an earlier material's masks or change the GL clear values.
function targetClear(gl,clear,count,depth,stencil) {
  if (clear===undefined) return
  targetCheck(clear && typeof clear==='object' && !Array.isArray(clear),'expected clear options')
  const rgba = c => (Array.isArray(c) || ArrayBuffer.isView(c)) &&
    c.length===4 && Array.from(c).every(v=>Number.isFinite(v) && Number.isFinite(Math.fround(v)))
  const colors = clear.color===undefined ? clear.colors : Array(count).fill(clear.color)
  if (colors!==undefined) {
    targetCheck(count>0 && !(clear.color!==undefined && clear.colors!==undefined) &&
      Array.isArray(colors) && colors.length===count && colors.every(c=>c===null||rgba(c)),
    'supply a color or one RGBA tuple per color attachment')
  }
  if (clear.depth!==undefined) targetCheck(depth && Number.isFinite(clear.depth) &&
    clear.depth>=0 && clear.depth<=1,'invalid depth clear or missing depth attachment')
  if (clear.stencil!==undefined) targetCheck(stencil && Number.isInteger(clear.stencil) &&
    clear.stencil>=0 && clear.stencil<=255,'invalid stencil clear or missing stencil attachment')
  if (colors) {
    const mask = gl.getParameter(gl.COLOR_WRITEMASK)
    gl.colorMask(true,true,true,true)
    try { colors.forEach((c,i)=>{ if (c) gl.clearBufferfv(gl.COLOR,i,c) }) }
    finally { gl.colorMask(...mask) }
  }
  if (clear.depth!==undefined) {
    const mask = gl.getParameter(gl.DEPTH_WRITEMASK)
    gl.depthMask(true)
    try { gl.clearBufferfv(gl.DEPTH,0,[clear.depth]) }
    finally { gl.depthMask(mask) }
  }
  if (clear.stencil!==undefined) {
    const front = gl.getParameter(gl.STENCIL_WRITEMASK), back = gl.getParameter(gl.STENCIL_BACK_WRITEMASK)
    gl.stencilMask(255)
    try { gl.clearBufferiv(gl.STENCIL,0,[clear.stencil]) }
    finally {
      gl.stencilMaskSeparate(gl.FRONT,front)
      gl.stencilMaskSeparate(gl.BACK,back)
    }
  }
}

// RGBA8 or RGBA16F outputs and optional sampleable depth. Multisample storage is kept
// separately, then resolved into single-sample textures on pass completion.
export function makeRenderTarget(gl,{
  width,height,colors=1,depth=true,stencil=false,samples=0,cube=false,levels=1,format='rgba8'
}={}) {
  const textureType = cube ? gl.TEXTURE_CUBE_MAP : gl.TEXTURE_2D
  const textureBinding = cube ? gl.TEXTURE_BINDING_CUBE_MAP : gl.TEXTURE_BINDING_2D
  const depthFormat = stencil ? gl.DEPTH24_STENCIL8 : gl.DEPTH_COMPONENT24
  const depthSlot = stencil ? gl.DEPTH_STENCIL_ATTACHMENT : gl.DEPTH_ATTACHMENT
  const units = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)
  targetCheck(format==='rgba8'||format==='rgba16f','expected rgba8 or rgba16f color outputs')
  const hdr = format==='rgba16f'
  targetCheck([depth,stencil,cube].every(v=>typeof v==='boolean'),'depth, stencil and cube must be booleans')
  targetCheck(!stencil || depth,'stencil requires depth')
  targetCheck(Number.isInteger(colors) && colors>=0 && (colors>0 || depth) &&
    colors<=Math.min(gl.getParameter(gl.MAX_COLOR_ATTACHMENTS),gl.getParameter(gl.MAX_DRAW_BUFFERS)),
    'unsupported color count or no attachments')
  targetCheck(Number.isInteger(samples) && (samples===0 || samples>=2) &&
    (!samples || (!cube && levels===1)),'multisampling requires a 2D target with one level and at least two samples')
  const outputs = Array.from({length:colors},(_,i)=>gl.COLOR_ATTACHMENT0+i)
  const slots = depth ? [...outputs,depthSlot] : outputs
  const formats = slots.map(slot=>slot===depthSlot ? depthFormat : hdr ? gl.RGBA16F : gl.RGBA8)
  const drawBuffers = colors ? outputs : [gl.NONE]
  const readBuffer = colors ? outputs[0] : gl.NONE

  function select(storage,face,level) {
    gl.bindFramebuffer(gl.FRAMEBUFFER,storage.framebuffer)
    if (storage.face!==face || storage.level!==level) {
      // Leave the cache invalid if reattaching any subresource fails.
      storage.face = storage.level = -1
      const side = cube ? gl.TEXTURE_CUBE_MAP_POSITIVE_X+face : gl.TEXTURE_2D
      slots.forEach((slot,i)=>gl.framebufferTexture2D(gl.FRAMEBUFFER,slot,side,storage.textures[i],level))
      gl.drawBuffers(drawBuffers)
      gl.readBuffer(readBuffer)
      targetComplete(gl)
      storage.face=face
      storage.level=level
    }
  }
  function allocate(w,h) {
    return createResources(gl,scope=>targetFramebuffers(gl,()=>{
      if (hdr) targetCheck(gl.getExtension('EXT_color_buffer_float'),'rgba16f requires EXT_color_buffer_float')
      const limit = gl.getParameter(cube ? gl.MAX_CUBE_MAP_TEXTURE_SIZE : gl.MAX_TEXTURE_SIZE)
      targetCheck([w,h].every(n=>Number.isInteger(n)&&n>0&&n<=limit) && (!cube || w===h),
        'invalid dimensions or non-square cube')
      targetCheck(Number.isInteger(levels) && levels>=1 && levels<=1+Math.floor(Math.log2(Math.max(w,h))),
        'invalid mip level count')
      if (samples) {
        targetCheck(Math.max(w,h)<=gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),'multisample dimensions too large')
        for (const format of new Set(formats)) {
          const supported = gl.getInternalformatParameter(gl.RENDERBUFFER,format,gl.SAMPLES)
          targetCheck(supported.includes(samples),'unsupported sample count '+samples)
        }
      }
      const previousTexture = gl.getParameter(textureBinding)
      const previousBuffer = gl.getParameter(gl.RENDERBUFFER_BINDING)
      try {
        const textures = formats.map(format=>scope.texture(undefined,texture=>{
          gl.bindTexture(textureType,texture)
          gl.texStorage2D(textureType,levels,format,w,h)
          gl.texParameteri(textureType,gl.TEXTURE_MIN_FILTER,levels>1 ? gl.NEAREST_MIPMAP_NEAREST : gl.NEAREST)
          gl.texParameteri(textureType,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
          gl.texParameteri(textureType,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
          gl.texParameteri(textureType,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
          gl.texParameteri(textureType,gl.TEXTURE_MAX_LEVEL,levels-1)
        }))
        const storage = {textures,framebuffer:scope.framebuffer()}
        select(storage,0,0)
        if (samples) {
          storage.multisample = scope.framebuffer()
          gl.bindFramebuffer(gl.FRAMEBUFFER,storage.multisample)
          slots.forEach((slot,i)=>{
            const buffer = scope.renderbuffer()
            gl.bindRenderbuffer(gl.RENDERBUFFER,buffer)
            gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,formats[i],w,h)
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER,slot,gl.RENDERBUFFER,buffer)
          })
          gl.drawBuffers(drawBuffers)
          gl.readBuffer(readBuffer)
          targetComplete(gl)
        }
        return storage
      } finally {
        gl.bindTexture(textureType,previousTexture)
        gl.bindRenderbuffer(gl.RENDERBUFFER,previousBuffer)
      }
    }))
  }
  let owner = allocate(width,height), active = false
  function idle() {
    targetCheck(!active,'cannot read, write or replace an active render target')
    return owner.current
  }
  function dimensions(face,level) {
    targetCheck(Number.isInteger(face) && face>=0 && face<(cube?6:1),'invalid cube face')
    targetCheck(Number.isInteger(level) && level>=0 && level<levels,'invalid mip level')
    return [Math.max(1,width>>level),Math.max(1,height>>level)]
  }
  function index(attachment) {
    targetCheck(Number.isInteger(attachment) && attachment>=0 && attachment<colors,'invalid color attachment')
    return attachment
  }
  function resolve(storage) {
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,storage.multisample)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,storage.framebuffer)
    const blit = mask=>gl.blitFramebuffer(0,0,width,height,0,0,width,height,mask,gl.NEAREST)
    try {
      // A single color blit broadcasts to every enabled draw buffer.
      for (const output of outputs) {
        gl.readBuffer(output)
        gl.drawBuffers(outputs.map(slot=>slot===output ? slot : gl.NONE))
        blit(gl.COLOR_BUFFER_BIT)
      }
      if (depth) blit(gl.DEPTH_BUFFER_BIT | (stencil ? gl.STENCIL_BUFFER_BIT : 0))
    } finally {
      gl.drawBuffers(drawBuffers)
      gl.readBuffer(readBuffer)
    }
  }
  function pass({face=0,level=0,viewport,scissor,clear}={},draw=()=>{}) {
    const storage = idle()
    const [w,h] = dimensions(face,level)
    targetCheck(typeof draw==='function','expected a synchronous draw callback')
    const rect = targetRect(viewport??[0,0,w,h],w,h,'viewport')
    if (scissor!=null) targetRect(scissor,w,h,'scissor')
    return targetFramebuffers(gl,()=>{
      const previous = targetScopes.get(gl)
      const saved = new Map()
      const unit = gl.getParameter(gl.ACTIVE_TEXTURE)
      const view = gl.getParameter(gl.VIEWPORT), box = gl.getParameter(gl.SCISSOR_BOX)
      const enabled = gl.isEnabled(gl.SCISSOR_TEST)
      active = true
      targetScopes.set(gl,saved)
      try {
        select(storage,face,level)
        if (samples) gl.bindFramebuffer(gl.FRAMEBUFFER,storage.multisample)
        gl.drawBuffers(drawBuffers)
        gl.readBuffer(readBuffer)
        gl.viewport(...rect)
        if (scissor!=null) {
          gl.enable(gl.SCISSOR_TEST)
          gl.scissor(...scissor)
        } else gl.disable(gl.SCISSOR_TEST)
        targetClear(gl,clear,colors,depth,stencil)
        const result = draw()
        targetCheck(typeof result?.then!=='function','draw callbacks must be synchronous')
        if (samples) resolve(storage)
        return result
      } finally {
        active = false
        if (previous) targetScopes.set(gl,previous)
        else targetScopes.delete(gl)
        gl.viewport(...view)
        gl.scissor(...box)
        if (enabled) gl.enable(gl.SCISSOR_TEST)
        else gl.disable(gl.SCISSOR_TEST)
        for (const [slot,type,texture] of saved.values()) {
          gl.activeTexture(slot)
          gl.bindTexture(type,texture && gl.isTexture(texture) ? texture : null)
        }
        gl.activeTexture(unit)
      }
    })
  }
  function bind(unit,attachment=0,save=true) {
    const storage = idle()
    targetCheck(Number.isInteger(unit) && unit>=0 && unit<units,'invalid texture unit')
    const i = attachment==='depth' && depth ? colors : index(attachment)
    const slot = gl.TEXTURE0+unit
    gl.activeTexture(slot)
    const saved = save && targetScopes.get(gl), key = slot+'/blood3d/'+textureType
    if (saved && !saved.has(key)) saved.set(key,[slot,textureType,gl.getParameter(textureBinding)])
    gl.bindTexture(textureType,storage.textures[i])
  }
  function read({face=0,level=0,attachment=0,x=0,y=0,width:w,height:h}={}) {
    const storage = idle()
    const [maxW,maxH] = dimensions(face,level)
    const rect = targetRect([x,y,w??maxW-x,h??maxH-y],maxW,maxH,'read region')
    const output = outputs[index(attachment)]
    const pixels = new (hdr ? Float32Array : Uint8Array)(rect[2]*rect[3]*4)
    return targetFramebuffers(gl,()=>{
      select(storage,face,level)
      const buffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING)
      const flags = [gl.PACK_ALIGNMENT,gl.PACK_ROW_LENGTH,gl.PACK_SKIP_PIXELS,gl.PACK_SKIP_ROWS]
      const values = flags.map(flag=>gl.getParameter(flag))
      try {
        gl.readBuffer(output)
        if (buffer) gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)
        flags.forEach((flag,i)=>gl.pixelStorei(flag,i===0 ? 1 : 0))
        gl.readPixels(...rect,gl.RGBA,hdr ? gl.FLOAT : gl.UNSIGNED_BYTE,pixels)
        return pixels
      } finally {
        flags.forEach((flag,i)=>gl.pixelStorei(flag,values[i]))
        if (buffer) gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer)
        gl.readBuffer(readBuffer)
      }
    })
  }
  function blit({face=0,level=0,attachment=0,viewport}={}) {
    const storage = idle()
    const [w,h] = dimensions(face,level)
    const output = outputs[index(attachment)]
    const dw = gl.drawingBufferWidth, dh = gl.drawingBufferHeight
    const [x,y,rw,rh] = targetRect(viewport??[0,0,dw,dh],dw,dh,'screen rectangle')
    targetCheck(!gl.getContextAttributes().antialias,'screen blit requires a single-sample canvas')
    targetFramebuffers(gl,()=>{
      select(storage,face,level)
      const enabled = gl.isEnabled(gl.SCISSOR_TEST)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,null)
      const previous = gl.getParameter(gl.DRAW_BUFFER0)
      try {
        gl.readBuffer(output)
        gl.drawBuffers([gl.BACK])
        gl.disable(gl.SCISSOR_TEST)
        gl.blitFramebuffer(0,0,w,h,x,y,x+rw,y+rh,gl.COLOR_BUFFER_BIT,gl.NEAREST)
      } finally {
        if (enabled) gl.enable(gl.SCISSOR_TEST)
        gl.drawBuffers([previous])
        gl.readBuffer(readBuffer)
      }
    })
  }
  function resize(w,h) {
    idle()
    if (width===w && height===h) return
    const replacement = allocate(w,h)
    owner.dispose()
    owner = replacement
    width = w
    height = h
  }
  function dispose() {
    targetCheck(!active,'cannot dispose an active render target')
    owner.dispose()
  }
  return {gl,pass,bind,read,blit,resize,dispose,
    get width() { return width }, get height() { return height },
    get state() { return owner.state }, get error() { return owner.error },
    colors,depth,stencil,samples,cube,levels,format}
}
