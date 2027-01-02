// Portable opaque triangle passes. Both paths take Blood's column-major
// matrices, right-handed camera, OpenGL clip range and sRGB display colors.
const dualWhite = {width:1,height:1,data:new Uint8Array([255,255,255,255])}
function dualCheck(condition,message) {
  if (!condition) throw Error('blood3d backend: '+message)
}
function dualFields(value,keys) {
  dualCheck(value && typeof value==='object','expected a descriptor')
  for (const k of Object.keys(value)) dualCheck(keys.includes(k),'unsupported parameter '+k)
}
const dualFinite = (v,n)=>v?.length===n && v.every(x=>typeof x==='number' && Number.isFinite(Math.fround(x)))
function dualMesh(mesh) {
  dualFields(mesh,['vertices','indices','halfExtent','uv'])
  const {vertices,indices,uv}=mesh
  const count=vertices?.length/6
  dualCheck(vertices instanceof Float32Array && Number.isInteger(count) && count && vertices.every(Number.isFinite),
    'use interleaved float32 position and normal triples')
  dualCheck((indices instanceof Uint16Array || indices instanceof Uint32Array) && indices.length &&
    indices.length%3===0 && indices.every(x=>x<count),'use in-range unsigned triangle indices')
  dualCheck(uv===undefined || dualFinite(uv,count*2),'supply two UV components per vertex')
  const data=new Float32Array(count*8)
  for(let i=0;i<count;i++) {
    data.set(vertices.subarray(i*6,i*6+6),8*i)
    if(uv) data.set([uv[i*2],uv[i*2+1]],8*i+6)
  }
  return {data,indices}
}
function dualTexture(texture,maxSize) {
  dualFields(texture,['width','height','data','space'])
  const {width,height,data,space='srgb'}=texture
  dualCheck([width,height].every(x=>Number.isInteger(x)&&x>0&&x<=maxSize) &&
    data instanceof Uint8Array && data.length===4*width*height,'expected tightly packed RGBA8 texture')
  dualCheck(space==='srgb'||space==='linear','texture space must be srgb or linear')
  return texture
}
function dualPacket(world,draws,maxSize) {
  const lighting=world.scene?.lighting
  dualCheck(lighting && dualFinite(lighting.toward_light,3) &&
    dualFinite([lighting.directional,lighting.ambient],2),'expected Blood lighting')
  const clear=lighting.background
  dualCheck(Number.isInteger(clear) && clear>=0 && clear<=0xffffff,'expected RGB24 background')
  const background=[(clear>>16)/255,((clear>>8)&255)/255,(clear&255)/255,1]
  const geometry=new Map(),textures=new Set(),codes=new Set()
  for(const d of draws) {
    dualFields(d,['id','code','idColor','matrix','shape','color','unlit','texture'])
    dualCheck(Number.isInteger(d.code)&&d.code>0&&d.code<=0xffffff&&!codes.has(d.code),'expected unique nonzero RGB24 codes')
    codes.add(d.code)
    if(!geometry.has(d.shape)) geometry.set(d.shape,dualMesh(world.geometry.get(d.shape)))
    textures.add(dualTexture(d.texture??dualWhite,maxSize))
  }
  return {geometry,textures,draws,lighting,background}
}
// 3 matrices and 4 vec4s match a 256-byte slot in WGSL and std140.
function dualUniforms(data,step,packet,frame,ids) {
  dualCheck(dualFinite(frame?.view,16)&&dualFinite(frame.projection,16),'invalid camera matrices')
  let offset=0
  for(const d of packet.draws) {
    const {matrix:m,code}=d
    dualCheck(packet.geometry.has(d.shape) && packet.textures.has(d.texture??dualWhite),
      'prepare changed geometry or textures before drawing')
    dualCheck(dualFinite(m,16)&&dualFinite(d.color,3),'invalid model or tint')
    const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[4]*(m[1]*m[10]-m[2]*m[9])+m[8]*(m[1]*m[6]-m[2]*m[5])
    dualCheck(det && Number.isFinite(Math.fround(det)),'singular model')
    data.set(frame.projection,offset)
    data.set(frame.view,offset+16)
    data.set(m,offset+32)
    data.set(ids?[(code>>16)/255,((code>>8)&255)/255,(code&255)/255]:d.color,offset+48)
    data[offset+51]=ids||d.unlit?1:0
    data.set(packet.lighting.toward_light,offset+52)
    data[offset+55]=packet.lighting.ambient
    data[offset+56]=packet.lighting.directional
    data[offset+57]=ids?1:0
    data[offset+58]=Math.sign(det)
    offset+=step
  }
}
const dualWGSL=`
struct Uniforms {
  projection: mat4x4f, view: mat4x4f, model: mat4x4f,
  tint: vec4f, light: vec4f, flags: vec4f, pad: vec4f
}
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var texSampler: sampler;
struct Vertex { @builtin(position) position: vec4f, @location(0) n: vec3f, @location(1) uv: vec2f }
@vertex fn vs(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) uv:vec2f)->Vertex {
  let m=u.model;
  let a=m[0].xyz; let b=m[1].xyz; let c=m[2].xyz;
  let cofactor=mat3x3f(cross(b,c),cross(c,a),cross(a,b));
  let q=u.projection*u.view*m*vec4f(p,1.);
  return Vertex(vec4f(q.xy,(q.z+q.w)*0.5,q.w),cofactor*n*u.flags.z,uv);
}
@fragment fn fs(v:Vertex)->@location(0) vec4f {
  let linearColor=textureSample(image,texSampler,v.uv).rgb;
  let display=select(1.055*pow(linearColor,vec3f(1./2.4))-0.055,12.92*linearColor,linearColor<=vec3f(0.0031308));
  let irradiance=u.light.w+u.flags.x*max(0.,dot(normalize(v.n),u.light.xyz));
  let exposure=select(pow(irradiance,1./2.2),1.,u.tint.a>0.5);
  return vec4f(select(u.tint.rgb*display*exposure,u.tint.rgb,u.flags.y>0.5),1.);
}`
const dualBlock=`#version 300 es
precision highp float;
layout(std140) uniform Uniforms {
  mat4 projection, view, model;
  vec4 tint, light, flags, pad;
};
`
const dualVS=dualBlock+`
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 coord;
out vec3 n;
out vec2 uv;
void main(){
  n=transpose(inverse(mat3(model)))*normal;
  uv=coord;
  gl_Position=projection*view*model*vec4(position,1.);
}`
const dualFS=dualBlock+`
in vec3 n;
in vec2 uv;
uniform sampler2D image;
out vec4 pixel;
void main(){
  vec3 c=texture(image,uv).rgb;
  vec3 display=mix(1.055*pow(c,vec3(1./2.4))-0.055,12.92*c,lessThanEqual(c,vec3(0.0031308)));
  float energy=light.w+flags.x*max(0.,dot(normalize(n),light.xyz));
  float exposure=tint.a>0.5 ? 1. : pow(energy,1./2.2);
  pixel=vec4(flags.y>0.5 ? tint.rgb : tint.rgb*display*exposure,1.);
}`

// No canvas type is reserved on the WebGPU path until a render pass is prepared.
// Compute-only callers can use device directly.
export async function createBackend(options={}) {
  dualFields(options,['backend','gpu','canvas','samples','cull','onLost'])
  const {backend='auto',gpu=navigator.gpu,canvas=document.createElement('canvas'),samples=1,cull='none',onLost}=options
  dualCheck(['auto','webgpu','webgl2'].includes(backend),'choose auto, webgpu or webgl2')
  dualCheck([1,4].includes(samples),'only 1x or 4x MSAA is supported')
  dualCheck(['none','front','back'].includes(cull),'unsupported cull mode')
  let adapter,device,gl,fallback=null,context,driver,prepared,state='ready'
  if(backend!=='webgl2') {
    try {
      adapter=await gpu?.requestAdapter()
      dualCheck(adapter,'no WebGPU adapter available')
      const requiredFeatures=adapter.features.has('timestamp-query')?['timestamp-query']:[]
      device=await adapter.requestDevice({requiredFeatures})
    } catch(error) {
      if(backend==='webgpu') throw error
      fallback=error.message
    }
  }
  if(!device) {
    gl=canvas.getContext('webgl2',{alpha:false,antialias:false})
    dualCheck(gl,'WebGL2 unavailable. Use a fresh canvas when switching backends.')
  }
  const kind=device?'webgpu':'webgl2'
  const debug=gl?.getExtension('WEBGL_debug_renderer_info')
  const timer=gl?.getExtension('EXT_disjoint_timer_query_webgl2')
  const info=adapter?.info
  const capabilities={
    backend:kind,fallback,compute:!!device,
    adapter:device ? {vendor:info?.vendor,architecture:info?.architecture,device:info?.device,
      description:info?.description,isFallbackAdapter:info?.isFallbackAdapter} :
      {renderer:gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)},
    maxTextureSize:device?.limits.maxTextureDimension2D??gl.getParameter(gl.MAX_TEXTURE_SIZE),
    uniformAlignment:device?.limits.minUniformBufferOffsetAlignment??gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT),
    gpuTimer:device?device.features.has('timestamp-query'):!!timer,
    samples:device || [gl.RGBA8,gl.DEPTH_COMPONENT24].every(f=>gl.getInternalformatParameter(gl.RENDERBUFFER,f,gl.SAMPLES).includes(4))?[1,4]:[1],
    readback:'rgba8-top-left',depth:'less',formats:['rgba8','srgb8-alpha8']
  }
  if(!capabilities.samples.includes(samples)) {
    device?.destroy()
    throw Error(kind+' does not support '+samples+' samples')
  }
  function lost(reason) {
    if(state==='disposed'||state==='lost') return
    state='lost'
    onLost?.(reason)
  }
  function glLost(e) { e.preventDefault();lost('WebGL context lost') }
  function glRestored() { if(state==='lost')state='restorable' }
  if(device) device.lost.then(info=>lost(info.message||info.reason))
  else {
    canvas.addEventListener('webglcontextlost',glLost)
    canvas.addEventListener('webglcontextrestored',glRestored)
  }
  function ready() { dualCheck(state==='ready','backend is '+state) }
  function drawable() { ready();dualCheck(driver,'prepare geometry first') }
  function dispose() {
    if(state==='disposed') return
    // The browser reclaimed all WebGL handles on loss. Deleting stale
    // objects against the restored context would set INVALID_OPERATION.
    const stale=gl&&(state==='lost'||state==='restorable')
    state='disposed'
    canvas.removeEventListener('webglcontextlost',glLost)
    canvas.removeEventListener('webglcontextrestored',glRestored)
    if(!stale)driver?.dispose()
    context?.unconfigure()
    device?.destroy()
    prepared=null
    driver=null
  }
  const api={
    kind,device:device??null,gl:gl??null,canvas,capabilities,dispose,
    get state(){return state},
    async prepare(world,draws) {
      ready()
      const packet=dualPacket(world,draws,capabilities.maxTextureSize)
      state='preparing'
      try {
        if(device&&!context) {
          context=canvas.getContext('webgpu')
          dualCheck(context,'use a fresh WebGPU canvas')
          context.configure({device,format:'rgba8unorm',usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT,alphaMode:'opaque'})
        }
        const config={canvas,context,gl,device,packet,cull,samples,timer,capabilities}
        const next=device ? await dualGpu(config) : dualGl(config)
        if(state!=='preparing') {next.dispose();throw Error('Backend '+state)}
        driver?.dispose()
        driver=next
        prepared=[world,draws]
      } finally {if(state==='preparing')state='ready'}
    },
    draw(frame,pass={}) {
      drawable()
      dualFields(pass,['ids'])
      dualCheck(pass.ids===undefined||typeof pass.ids==='boolean','ids must be boolean')
      driver.submit(frame,!!pass.ids)
    },
    async readPixels() {drawable();return driver.read()},
    async profile(frame) {
      drawable()
      const start=performance.now()
      const gpuTime=driver.submit(frame,false,true)
      const submitted=performance.now()
      const pixels=await driver.read()
      const end=performance.now()
      return {submission_ms:submitted-start,synchronized_ms:end-start,gpu_ms:await gpuTime,pixels}
    },
    async recover(overrides={}) {
      dualCheck(state==='lost'||state==='restorable','recover only after loss')
      const scene=prepared
      const destination=overrides.canvas??(state==='restorable'?canvas:document.createElement('canvas'))
      destination.width=canvas.width;destination.height=canvas.height
      dispose()
      const next=await createBackend({...options,...overrides,canvas:destination})
      try {if(scene)await next.prepare(...scene);return next}
      catch(error){next.dispose();throw error}
    }
  }
  return api
}

const dualAlign=(n,m)=>Math.ceil(n/m)*m
async function dualGpu({canvas,context,device:d,packet,cull,samples,capabilities}) {
  const owned=[]
  const own=obj=>(owned.push(obj),obj)
  const B=GPUBufferUsage,T=GPUTextureUsage
  const meshes=new Map(),bind=new Map()
  const step=dualAlign(256,capabilities.uniformAlignment)
  const data=new Float32Array(step/4*Math.max(1,packet.draws.length))
  dualCheck(data.byteLength<=d.limits.maxBufferSize,'draw list exceeds device uniform allocation limit')
  let w,h,color,depth,msaa,lastSamples
  function releaseTargets() {
    for(const target of [color,depth,msaa]) target?.destroy()
    color=depth=msaa=null
  }
  function dispose() {
    releaseTargets()
    for(const r of owned.splice(0))r.destroy()
  }
  function createBuffer(array,usage) {
    // Uint16 triangles need padding for queue.writeBuffer.
    const bytes=dualAlign(array.byteLength,4)
    const buffer=own(d.createBuffer({size:bytes,usage:usage|B.COPY_DST}))
    if(bytes===array.byteLength) d.queue.writeBuffer(buffer,0,array)
    else {
      const padded=new Uint8Array(bytes)
      padded.set(new Uint8Array(array.buffer,array.byteOffset,array.byteLength))
      d.queue.writeBuffer(buffer,0,padded)
    }
    return buffer
  }
  function targets(count) {
    if(w===canvas.width&&h===canvas.height&&lastSamples===count) return
    w=canvas.width;h=canvas.height
    dualCheck(Math.min(w,h)>0&&Math.max(w,h)<=capabilities.maxTextureSize,'unsupported viewport')
    releaseTargets()
    const size=[w,h]
    color=d.createTexture({size,format:'rgba8unorm',usage:T.RENDER_ATTACHMENT|T.COPY_SRC})
    if(count>1)msaa=d.createTexture({size,format:'rgba8unorm',sampleCount:count,usage:T.RENDER_ATTACHMENT})
    depth=d.createTexture({size,format:'depth24plus',sampleCount:count,usage:T.RENDER_ATTACHMENT})
    lastSamples=count
  }
  async function map(buffer,decode) {
    try {
      await buffer.mapAsync(GPUMapMode.READ)
      const value=decode(buffer.getMappedRange())
      buffer.unmap()
      return value
    } finally {buffer.destroy()}
  }
  function read() {
    dualCheck(color,'submit a frame before readback')
    const row=w*4,pitch=dualAlign(row,256),height=h
    const buffer=d.createBuffer({size:pitch*height,usage:B.COPY_DST|B.MAP_READ})
    const encoder=d.createCommandEncoder()
    encoder.copyTextureToBuffer({texture:color},{buffer,bytesPerRow:pitch},[w,h])
    d.queue.submit([encoder.finish()])
    return map(buffer,raw=>{
      const pixels=new Uint8Array(row*height)
      for(let y=0;y<height;y++)pixels.set(new Uint8Array(raw,y*pitch,row),y*row)
      return pixels
    })
  }
  const pipelines=new Map()
  let uniforms,queries,resolved
  d.pushErrorScope('validation')
  try {
    for(const [id,{data,indices}] of packet.geometry) {
      meshes.set(id,{v:createBuffer(data,B.VERTEX),i:createBuffer(indices,B.INDEX),
        format:indices.BYTES_PER_ELEMENT===2?'uint16':'uint32',count:indices.length})
    }
    uniforms=own(d.createBuffer({size:data.byteLength,usage:B.UNIFORM|B.COPY_DST}))
    const module=d.createShaderModule({code:dualWGSL})
    const layout=d.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{hasDynamicOffset:true,minBindingSize:256}},
      {binding:1,visibility:GPUShaderStage.FRAGMENT,texture:{}},
      {binding:2,visibility:GPUShaderStage.FRAGMENT,sampler:{}}
    ]})
    const sampler=d.createSampler()
    for(const tex of packet.textures) {
      const {width,height,data,space}=tex
      const texture=own(d.createTexture({size:[width,height],format:space==='linear'?'rgba8unorm':'rgba8unorm-srgb',
        usage:T.COPY_DST|T.TEXTURE_BINDING}))
      d.queue.writeTexture({texture},data,{bytesPerRow:width*4},[width,height])
      bind.set(tex,d.createBindGroup({layout,entries:[
        {binding:0,resource:{buffer:uniforms,size:256}},{binding:1,resource:texture.createView()},{binding:2,resource:sampler}
      ]}))
    }
    const pipelineLayout=d.createPipelineLayout({bindGroupLayouts:[layout]})
    for(const count of new Set([samples,1])) pipelines.set(count,await d.createRenderPipelineAsync({
      layout:pipelineLayout,
      vertex:{module,entryPoint:'vs',buffers:[{arrayStride:32,attributes:[
        {shaderLocation:0,offset:0,format:'float32x3'},
        {shaderLocation:1,offset:12,format:'float32x3'},
        {shaderLocation:2,offset:24,format:'float32x2'}
      ]}]},
      fragment:{module,entryPoint:'fs',targets:[{format:'rgba8unorm'}]},
      depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'},
      primitive:{topology:'triangle-list',cullMode:cull,frontFace:'ccw'},multisample:{count}
    }))
    if(capabilities.gpuTimer) {
      queries=own(d.createQuerySet({type:'timestamp',count:2}))
      resolved=own(d.createBuffer({size:16,usage:B.QUERY_RESOLVE|B.COPY_SRC}))
    }
  } catch(error) {
    dispose()
    throw error
  } finally {
    const validation=await d.popErrorScope()
    if(validation){dispose();throw Error(validation.message)}
  }
  function submit(frame,ids,measure=false) {
    dualUniforms(data,step/4,packet,frame,ids)
    const count=ids?1:samples
    targets(count)
    d.queue.writeBuffer(uniforms,0,data)
    const encoder=d.createCommandEncoder()
    const timed=measure&&queries
    const pass=encoder.beginRenderPass({
      colorAttachments:[{view:(msaa??color).createView(),resolveTarget:msaa?color.createView():undefined,
        loadOp:'clear',clearValue:ids?[0,0,0,1]:packet.background,storeOp:msaa?'discard':'store'}],
      depthStencilAttachment:{view:depth.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'discard'},
      timestampWrites:timed?{querySet:queries,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}:undefined
    })
    pass.setPipeline(pipelines.get(count))
    for(const [i,item] of packet.draws.entries()) {
      const mesh=meshes.get(item.shape)
      pass.setBindGroup(0,bind.get(item.texture??dualWhite),[i*step])
      pass.setVertexBuffer(0,mesh.v)
      pass.setIndexBuffer(mesh.i,mesh.format)
      pass.drawIndexed(mesh.count)
    }
    pass.end()
    let stamps
    if(timed) {
      stamps=d.createBuffer({size:16,usage:B.COPY_DST|B.MAP_READ})
      encoder.resolveQuerySet(queries,0,2,resolved,0)
      encoder.copyBufferToBuffer(resolved,0,stamps,0,16)
    }
    encoder.copyTextureToTexture({texture:color},{texture:context.getCurrentTexture()},[w,h])
    d.queue.submit([encoder.finish()])
    return stamps?map(stamps,raw=>{
      const [start,end]=new BigUint64Array(raw)
      // Some adapters quantize both timestamps to the same tick.
      return end>start?Number(end-start)/1e6:null
    }).catch(()=>null):null
  }
  return {submit,read,dispose}
}


function dualGl({canvas,gl:g,packet,cull,samples,timer,capabilities}) {
  const owned=[],targets=[]
  const own=(obj,release,group=owned)=>{
    dualCheck(obj,'WebGL allocation failed')
    group.push(()=>release.call(g,obj))
    return obj
  }
  function dispose() {
    for(const release of [...targets.splice(0),...owned.splice(0)].reverse())release()
  }
  function checkError() {
    const code=g.getError()
    dualCheck(code===g.NO_ERROR&&!g.isContextLost(),'WebGL error '+code)
  }
  const meshes=new Map(),textures=new Map()
  const step=dualAlign(256,capabilities.uniformAlignment)
  const data=new Float32Array(step/4*Math.max(1,packet.draws.length))
  let program,uniforms,w,h,single,multi,lastSamples
  function loadBuffer(target,data) {
    const b=own(g.createBuffer(),g.deleteBuffer)
    g.bindBuffer(target,b)
    g.bufferData(target,data,g.STATIC_DRAW)
  }
  try {
    program=own(g.createProgram(),g.deleteProgram)
    for(const [type,source] of [[g.VERTEX_SHADER,dualVS],[g.FRAGMENT_SHADER,dualFS]]) {
      const shader=own(g.createShader(type),g.deleteShader)
      g.shaderSource(shader,source)
      g.compileShader(shader)
      dualCheck(g.getShaderParameter(shader,g.COMPILE_STATUS),g.getShaderInfoLog(shader))
      g.attachShader(program,shader)
    }
    g.linkProgram(program)
    dualCheck(g.getProgramParameter(program,g.LINK_STATUS),g.getProgramInfoLog(program))
    g.uniformBlockBinding(program,g.getUniformBlockIndex(program,'Uniforms'),0)
    uniforms=own(g.createBuffer(),g.deleteBuffer)
    g.bindBuffer(g.UNIFORM_BUFFER,uniforms)
    g.bufferData(g.UNIFORM_BUFFER,data.byteLength,g.DYNAMIC_DRAW)
    for(const [id,{data,indices}] of packet.geometry) {
      const vao=own(g.createVertexArray(),g.deleteVertexArray)
      g.bindVertexArray(vao)
      loadBuffer(g.ARRAY_BUFFER,data)
      loadBuffer(g.ELEMENT_ARRAY_BUFFER,indices)
      for(let i=0;i<3;i++) {
        g.enableVertexAttribArray(i)
        g.vertexAttribPointer(i,i===2?2:3,g.FLOAT,false,32,i*12)
      }
      meshes.set(id,{vao,count:indices.length,format:indices.BYTES_PER_ELEMENT===2?g.UNSIGNED_SHORT:g.UNSIGNED_INT})
    }
    g.bindVertexArray(null)
    g.activeTexture(g.TEXTURE0)
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL,false)
    for(const tex of packet.textures) {
      const texture=own(g.createTexture(),g.deleteTexture)
      g.bindTexture(g.TEXTURE_2D,texture)
      g.texImage2D(g.TEXTURE_2D,0,tex.space==='linear'?g.RGBA8:g.SRGB8_ALPHA8,
        tex.width,tex.height,0,g.RGBA,g.UNSIGNED_BYTE,tex.data)
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.NEAREST)
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.NEAREST)
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE)
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE)
      textures.set(tex,texture)
    }
    checkError()
  } catch(error){dispose();throw error}
  function framebuffer(count) {
    const fb=own(g.createFramebuffer(),g.deleteFramebuffer,targets)
    g.bindFramebuffer(g.FRAMEBUFFER,fb)
    for(const [point,format] of [[g.COLOR_ATTACHMENT0,g.RGBA8],[g.DEPTH_ATTACHMENT,g.DEPTH_COMPONENT24]]) {
      const rb=own(g.createRenderbuffer(),g.deleteRenderbuffer,targets)
      g.bindRenderbuffer(g.RENDERBUFFER,rb)
      g.renderbufferStorageMultisample(g.RENDERBUFFER,count===1?0:count,format,w,h)
      g.framebufferRenderbuffer(g.FRAMEBUFFER,point,g.RENDERBUFFER,rb)
    }
    dualCheck(g.checkFramebufferStatus(g.FRAMEBUFFER)===g.FRAMEBUFFER_COMPLETE,'incomplete framebuffer')
    return fb
  }
  function resize(count) {
    if(w===canvas.width&&h===canvas.height&&lastSamples===count)return
    w=canvas.width;h=canvas.height
    dualCheck(Math.min(w,h)>0&&Math.max(w,h)<=capabilities.maxTextureSize,'unsupported viewport')
    for(const release of targets.splice(0)) release()
    single=framebuffer(1)
    multi=count===1?null:framebuffer(count)
    lastSamples=count
  }
  function read() {
    dualCheck(single,'submit a frame before readback')
    const bottom=new Uint8Array(w*h*4),pixels=new Uint8Array(w*h*4)
    g.bindFramebuffer(g.READ_FRAMEBUFFER,single)
    g.readPixels(0,0,w,h,g.RGBA,g.UNSIGNED_BYTE,bottom)
    checkError()
    for(let y=0;y<h;y++) pixels.set(bottom.subarray(y*w*4,(y+1)*w*4),(h-y-1)*w*4)
    return pixels
  }
  async function gpuTime(q) {
    try {
      for(let i=0;i<250&&!g.isContextLost();i++) {
        await new Promise(resolve=>setTimeout(resolve,4))
        const available=g.getQueryParameter(q,g.QUERY_RESULT_AVAILABLE)
        if(g.getParameter(timer.GPU_DISJOINT_EXT)) return null
        if(available)return g.getQueryParameter(q,g.QUERY_RESULT)/1e6||null
      }
      return null
    } finally { g.deleteQuery(q) }
  }
  function submit(frame,ids,measure=false) {
    dualUniforms(data,step/4,packet,frame,ids)
    resize(ids?1:samples)
    const query=measure&&timer?g.createQuery():null
    g.disable(g.DITHER)
    g.disable(g.BLEND)
    g.disable(g.SCISSOR_TEST)
    if(cull==='none')g.disable(g.CULL_FACE)
    else {
      g.enable(g.CULL_FACE)
      g.frontFace(g.CCW)
      g.cullFace(cull==='back'?g.BACK:g.FRONT)
    }
    g.enable(g.DEPTH_TEST)
    g.depthFunc(g.LESS)
    g.depthMask(true)
    g.viewport(0,0,w,h)
    g.useProgram(program)
    g.bindBuffer(g.UNIFORM_BUFFER,uniforms)
    g.bufferSubData(g.UNIFORM_BUFFER,0,data)
    g.bindFramebuffer(g.FRAMEBUFFER,multi??single)
    if(query)g.beginQuery(timer.TIME_ELAPSED_EXT,query)
    g.clearColor(...(ids?[0,0,0,1]:packet.background))
    g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT)
    for(const [i,item] of packet.draws.entries()) {
      const {vao,count,format}=meshes.get(item.shape)
      g.bindVertexArray(vao)
      g.bindTexture(g.TEXTURE_2D,textures.get(item.texture??dualWhite))
      g.bindBufferRange(g.UNIFORM_BUFFER,0,uniforms,i*step,256)
      g.drawElements(g.TRIANGLES,count,format,0)
    }
    const blit=dest=>{
      g.bindFramebuffer(g.DRAW_FRAMEBUFFER,dest)
      g.blitFramebuffer(0,0,w,h,0,0,w,h,g.COLOR_BUFFER_BIT,g.NEAREST)
    }
    if(multi) {
      blit(single)
      g.bindFramebuffer(g.READ_FRAMEBUFFER,single)
    }
    if(query)g.endQuery(timer.TIME_ELAPSED_EXT)
    blit(null)
    g.bindFramebuffer(g.FRAMEBUFFER,null)
    checkError()
    return query?gpuTime(query):null
  }
  return {submit,read,dispose}
}
