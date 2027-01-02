// The graph compiler fixes the ABI. Bindings 0..3 hold the per-dispatch
// uniform, vec4 storage, color input and prior color input respectively.
export function nodeCapabilities(backend) {
  const gpu=backend.kind==='webgpu'
  return {fragment:gpu || backend.kind==='webgl2',compute:gpu,storage:gpu,language:gpu?'wgsl':'glsl'}
}
function nodeRequire(ok,message,code='nodes.binding') {
  if(!ok) throw Object.assign(Error(message),{code})
}
async function nodeRead(device,size,copy) {
  const buffer=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
  try {
    const encoder=device.createCommandEncoder()
    copy(encoder,buffer)
    device.queue.submit([encoder.finish()])
    await buffer.mapAsync(GPUMapMode.READ)
    return buffer.getMappedRange().slice(0)
  } finally {buffer.destroy()}
}

export function nodeStorage(backend,data) {
  const {device}=backend
  nodeRequire(device,'Storage buffers require WebGPU.','nodes.unsupported')
  nodeRequire(data instanceof Float32Array && data.length>0 && data.length%4===0 && data.every(Number.isFinite),
    'Supply finite float32 vec4 records.')
  nodeRequire(data.byteLength<=Math.min(device.limits.maxStorageBufferBindingSize,device.limits.maxBufferSize) &&
    Math.ceil(data.length/256)<=device.limits.maxComputeWorkgroupsPerDimension,'Storage exceeds device limits.')
  const usage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC
  const buffer=device.createBuffer({size:data.byteLength,usage})
  device.queue.writeBuffer(buffer,0,data)
  let disposed=false
  return {
    count:data.length/4,device,buffer,
    get disposed(){return disposed},
    async read(){
      nodeRequire(!disposed,'Storage released.')
      return new Float32Array(await nodeRead(device,buffer.size,(encoder,out)=>encoder.copyBufferToBuffer(buffer,0,out,0,buffer.size)))
    },
    dispose(){disposed=true;buffer.destroy()}
  }
}

export async function createNodePass(backend,program,resources={}) {
  const {stage,bindings}=program
  const compute=stage==='compute'
  const {device,gl,canvas}=backend
  const store=resources.storage
  nodeRequire(program.schema_version===1 && Array.isArray(bindings) && (compute||stage==='fragment'),
    'Expected a compiled fragment or compute graph. Use NodeGraph.material for meshes.','nodes.program')
  nodeRequire(device?program.wgsl:gl && program.glsl && !compute && !bindings.includes('storage'),
    'The requested graph has no implementation on this backend. Storage and compute require WebGPU.','nodes.unsupported')
  nodeRequire(Object.keys(resources).every(k=>bindings.includes(k)),'Unexpected binding.')
  for(const key of bindings){
    if(key==='storage') nodeRequire(store?.device===device && !store?.disposed,'Provide a live buffer on this device.')
    else {
      const {width:w,height:h,data}=resources[key]??{}
      nodeRequire(['image','history'].includes(key) && Number.isInteger(w) && Number.isInteger(h) && w>0 && h>0 &&
        Math.max(w,h)<=backend.capabilities.maxTextureSize && data instanceof Uint8Array && data.length===w*h*4,
        'Provide an RGBA8 image for '+key+'.')
    }
  }
  const release=[]
  let disposed=false
  function dispose(){if(!disposed){disposed=true;for(const drop of release.reverse())drop()}}
  try {
    const execute=device?await gpuNodes(device,canvas,program,resources,release):glNodes(gl,program,resources,release)
    return {dispose,async run({time=0,control=0,read=false}={}){
      nodeRequire(!disposed && !store?.disposed && (!backend.state || backend.state==='ready'),'Rebuild the pass after disposal or device loss.')
      const values=new Float32Array([time,canvas.width,canvas.height,control])
      nodeRequire(values.every(Number.isFinite) && canvas.width && canvas.height,'Expected finite uniforms and a nonempty viewport.')
      return execute(values,read)
    }}
  } catch(error){dispose();throw error}
}

function glNodes(gl,program,resources,release) {
  const pipeline=gl.createProgram()
  release.push(()=>gl.deleteProgram(pipeline))
  function attach(kind,text) {
    const s=gl.createShader(kind)
    try {
      gl.shaderSource(s,text)
      gl.compileShader(s)
      nodeRequire(gl.getShaderParameter(s,gl.COMPILE_STATUS),gl.getShaderInfoLog(s),'nodes.compile')
      gl.attachShader(pipeline,s)
    } finally {gl.deleteShader(s)}
  }
  attach(gl.VERTEX_SHADER,'#version 300 es\nvoid main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}')
  attach(gl.FRAGMENT_SHADER,program.glsl)
  gl.linkProgram(pipeline)
  nodeRequire(gl.getProgramParameter(pipeline,gl.LINK_STATUS),gl.getProgramInfoLog(pipeline),'nodes.compile')
  const uniform=gl.getUniformLocation(pipeline,'cfg')
  const images=program.bindings.map(key=>{
    const {width,height,data}=resources[key]
    const image=gl.createTexture()
    release.push(()=>gl.deleteTexture(image))
    gl.bindTexture(gl.TEXTURE_2D,image)
    for(const flag of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,flag,gl.NEAREST)
    for(const flag of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,flag,gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,data)
    return {image,binding:gl.getUniformLocation(pipeline,'t'+key)}
  })
  return (values,read)=>{
    const [,w,h]=values
    gl.bindFramebuffer(gl.FRAMEBUFFER,null)
    gl.bindVertexArray(null)
    gl.viewport(0,0,w,h)
    for(const flag of [gl.DEPTH_TEST,gl.BLEND,gl.CULL_FACE,gl.SCISSOR_TEST,gl.DITHER,gl.STENCIL_TEST])gl.disable(flag)
    gl.colorMask(true,true,true,true)
    gl.useProgram(pipeline)
    gl.uniform4fv(uniform,values)
    images.forEach(({image,binding},i)=>{
      gl.activeTexture(gl.TEXTURE0+i)
      gl.bindTexture(gl.TEXTURE_2D,image)
      gl.uniform1i(binding,i)
    })
    gl.drawArrays(gl.TRIANGLES,0,3)
    nodeRequire(!gl.getError() && !gl.isContextLost(),'GL draw failed.','nodes.draw')
    if(read){
      const pixels=new Uint8Array(w*h*4),out=pixels.slice()
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      for(let i=0;i<h;i++)out.set(pixels.subarray(i*w*4,(i+1)*w*4),(h-1-i)*w*4)
      return out
    }
  }
}

async function gpuNodes(device,canvas,program,resources,release){
  const compute=program.stage==='compute'
  const visibility=compute?GPUShaderStage.COMPUTE:GPUShaderStage.FRAGMENT
  const uniform=device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  release.push(()=>uniform.destroy())
  const entries=[{binding:0,visibility,buffer:{type:'uniform'}}]
  const slots=[{binding:0,resource:{buffer:uniform}}]
  for(const key of program.bindings) {
    if(key==='storage'){
      entries.push({binding:1,visibility,buffer:{type:compute?'storage':'read-only-storage'}})
      slots.push({binding:1,resource:{buffer:resources.storage.buffer}})
    } else {
      const binding=key==='image'?2:3
      const {width,height,data}=resources[key]
      const size={width,height}
      const tex=device.createTexture({size,format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
      release.push(()=>tex.destroy())
      device.queue.writeTexture({texture:tex},data,{bytesPerRow:4*width},size)
      entries.push({binding,visibility,texture:{}})
      slots.push({binding,resource:tex.createView()})
    }
  }
  const group=device.createBindGroupLayout({entries})
  const layout=device.createPipelineLayout({bindGroupLayouts:[group]})
  const binding=device.createBindGroup({layout:group,entries:slots})
  const module=device.createShaderModule({code:program.wgsl})
  const format=navigator.gpu.getPreferredCanvasFormat()
  let pipeline,ctx
  if(compute) pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:'main'}})
  else {
    const vertex=device.createShaderModule({code:'@vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{return vec4f(select(-1.,3.,i==1u),select(-1.,3.,i==2u),0.,1.);}'})
    pipeline=await device.createRenderPipelineAsync({layout,vertex:{module:vertex,entryPoint:'vs'},
      fragment:{module,entryPoint:'main',targets:[{format}]}})
    ctx=canvas.getContext('webgpu')
    nodeRequire(ctx,'Choose a fresh WebGPU canvas.')
    ctx.configure({device,format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC})
  }
  return async (values,read)=>{
    const [,w,h]=values
    device.queue.writeBuffer(uniform,0,values)
    const encoder=device.createCommandEncoder()
    const texture=ctx?.getCurrentTexture()
    const pass=compute?encoder.beginComputePass():encoder.beginRenderPass({colorAttachments:[{
      view:texture.createView(),loadOp:'clear',storeOp:'store',clearValue:[0,0,0,1]}]})
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,binding)
    if(compute)pass.dispatchWorkgroups(Math.ceil(resources.storage.count/64))
    else pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
    if(!read)return
    if(compute)return resources.storage.read()
    const stride=Math.ceil(w/64)*256
    const pixels=new Uint8Array(await nodeRead(device,h*stride,(copy,out)=>
      copy.copyTextureToBuffer({texture},{buffer:out,bytesPerRow:stride},[w,h])))
    const result=new Uint8Array(4*w*h)
    for(let i=0;i<h;i++)result.set(pixels.subarray(stride*i,stride*i+4*w),i*4*w)
    if(format==='bgra8unorm')for(let i=0;i<result.length;i+=4){
      const b=result[i];result[i]=result[i+2];result[i+2]=b
    }
    return result
  }
}
