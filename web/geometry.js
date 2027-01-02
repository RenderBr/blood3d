import { prepareMapping } from './mapping.js'
import { context, programFor, rgb } from './world.js'
import { createResources, resourceCounts } from './resources.js'
import { shaderSource, bindShader, shaderError } from './shaders.js'

// A stream contains one scalar type. Attribute offsets, strides and update
// ranges are scalar counts, converted to bytes only at the WebGL boundary.
const geometryTypes = new Map([
  ['f32',[Float32Array,'FLOAT']],
  ['u8',[Uint8Array,'UNSIGNED_BYTE']], ['i8',[Int8Array,'BYTE']],
  ['u16',[Uint16Array,'UNSIGNED_SHORT']], ['i16',[Int16Array,'SHORT']],
  ['u32',[Uint32Array,'UNSIGNED_INT']], ['i32',[Int32Array,'INT']]
])

function geometryCheck(ok, message) {
  if (!ok) throw Error('Geometry: '+message)
}
const geometryInt = (x,max=0x7fffffff) => Number.isInteger(x) && x>=0 && x<=max

// Check the original numbers before TypedArray conversion can silently wrap,
// truncate, replace a hole by zero or turn a finite value into infinity.
function geometryData(type, values, label, maxIndex) {
  const format = geometryTypes.get(type)
  geometryCheck(format, label+' has an unsupported scalar type')
  geometryCheck((Array.isArray(values) || ArrayBuffer.isView(values)) &&
    geometryInt(values.length) && values.length>0, label+' needs a numeric array')
  const [ArrayType] = format
  const data = new ArrayType(values.length)
  for (let i=0; i<values.length; i++) {
    const v = values[i]
    if (Number.isFinite(v)) data[i] = v
    if (!Number.isFinite(v) || (type==='f32' ? Math.abs(v)>3.4028234663852886e38 : data[i]!==v) ||
        (maxIndex!==undefined && v>maxIndex)) {
      throw Error('Geometry: '+label+'['+i+'] is out of range for '+type)
    }
  }
  return data
}

function geometryRange(start, count, length, label) {
  geometryCheck(geometryInt(start) && geometryInt(count) && start%3===0 &&
    count%3===0 && start+count<=length, label+' must cover whole triangles inside the draw stream')
  return {start,count}
}

function geometryPlan({buffers, attributes, indices=[], groups=[], materials=[0xffffff],
                       start=0, count=0, instances=1}) {
  geometryCheck(Array.isArray(buffers) && Array.isArray(attributes), 'buffers and attributes are required')
  geometryCheck(geometryInt(instances) && instances>0, 'invalid instance count')
  const streams = buffers.map(({type='f32',data},i) => ({
    type, data:geometryData(type,data,'buffer '+i)
  }))
  const layout = new Map()
  for (const {name,buffer,size,stride=0,offset=0,normalized=false,integer=false,divisor=0} of attributes) {
    geometryCheck(typeof name==='string' && name.trim() && !layout.has(name), 'invalid or duplicate attribute '+name)
    geometryCheck(geometryInt(buffer) && buffer<streams.length, name+' references a missing buffer')
    const {type,data} = streams[buffer]
    const step = stride===0 ? size : stride
    geometryCheck(geometryInt(size,4) && size>0 && geometryInt(offset) && geometryInt(step) &&
      offset+size<=step && step*data.BYTES_PER_ELEMENT<=255 && data.length%step===0,
      name+' has an invalid stride, offset, size or buffer length')
    geometryCheck(typeof normalized==='boolean' && typeof integer==='boolean' &&
      !(normalized && integer) && (type!=='f32' || (!integer && !normalized)),
      name+' has an incompatible integer or normalized format')
    geometryCheck(geometryInt(divisor), name+' has an invalid divisor')
    if (name==='color') geometryCheck(size>=3, 'color needs RGB or RGBA')
    if (name==='offset') geometryCheck(size===3 && divisor>0, 'offset needs an instanced vec3')
    if (name==='position' || name==='normal' || name==='tangent' || /^uv\d*$/.test(name)) {
      const width = name==='tangent' ? 4 : name.startsWith('uv') ? 2 : 3
      geometryCheck(size===width && !divisor, name+' needs '+width+' components per vertex')
    }
    layout.set(name,{name,buffer,size,step,offset,normalized,integer,divisor,type,length:data.length/step})
  }
  const vertices = layout.get('position')?.length
  geometryCheck(vertices, 'missing position attribute')
  for (const a of layout.values()) {
    geometryCheck(a.divisor ? a.length>=Math.ceil(instances/a.divisor) : a.length===vertices,
      a.name+' length does not match '+(a.divisor ? 'instances' : 'position'))
  }
  geometryCheck(Array.isArray(indices) || (ArrayBuffer.isView(indices) && indices.length!==undefined),
    'indices must be an array')
  // WebGL2 always reserves 0xffff for primitive restart on UNSIGNED_SHORT.
  const indexType = vertices>=65536 || indices instanceof Uint32Array ? 'u32' : 'u16'
  const elements = indices.length ? geometryData(indexType,indices,'indices',vertices-1) : null
  const length = elements?.length ?? vertices
  geometryCheck(length%3===0, 'draw stream must contain whole triangles')
  const range = geometryRange(start,count===0 ? length-start : count,length,'draw range')
  geometryCheck(Array.isArray(materials) && materials.length>0 &&
    materials.every(x => geometryInt(x,0xffffff)), 'materials must be RGB24 integers')
  geometryCheck(Array.isArray(groups), 'groups must be an array')
  const batches = (groups.length ? groups : [{start:0,count:length,material:0}]).map(g => {
    const material = g.material ?? 0
    geometryCheck(geometryInt(material,materials.length-1), 'missing group material')
    const span = geometryRange(g.start,g.count,length,'group')
    geometryCheck(span.count>0,'empty group')
    return {...span,tint:rgb(materials[material])}
  })
  return {streams,layout,vertices,elements,indexType,instances,batches,range,length}
}

function geometryShaders(layout,mapping,pass,copies) {
  // Declare only known semantics. Arbitrary application names are never
  // interpolated into the built-in shader text.
  const declarations = []
  for (const name of ['position','normal','color','offset',...(mapping?.attributes??[])]) {
    const a = layout.get(name)
    if (a) {
      const prefix = a.integer ? a.type[0] : ''
      declarations.push('in '+prefix+'vec'+a.size+' '+name+';')
    }
  }
  return {
    vertexShader:`
precision highp float;
precision highp int;
${declarations.join('\n')}
${mapping?.vertex??''}
uniform mat4 viewMatrix, projectionMatrix;
out vec3 worldNormal, paint;
${pass?'out vec3 worldPoint; out float vertexAlpha;':''}
${copies?`in vec4 copyX, copyY, copyZ, copyOrigin;
in vec3 copyColor, copyID;
flat out vec3 objectID;`:pass?'uniform mat4 modelMatrix;':''}
void main() {
  ${copies?'mat4 modelMatrix=mat4(copyX,copyY,copyZ,copyOrigin); objectID=copyID;':''}
  vec3 point = vec3(position);
  ${layout.has('offset') ? 'point += vec3(offset);' : ''}
  worldNormal = ${layout.has('normal') ? 'vec3(normal)' : 'vec3(0.)'};
  ${pass ? `
  point = (modelMatrix * vec4(point,1.)).xyz;
  worldPoint = point;
  worldNormal = transpose(inverse(mat3(modelMatrix))) * worldNormal;
  vertexAlpha = ${layout.get('color')?.size===4?'float(color.a)':'1.'};` : ''}
  paint = ${layout.has('color') ? 'vec3(color.rgb)' : 'vec3(1.)'};
  ${copies?'paint *= copyColor;':''}
  ${mapping?.assign??''}
  gl_Position = projectionMatrix * viewMatrix * vec4(point,1.);
}`,
    fragmentShader:`
precision highp float;
uniform vec3 tint, towardLight;
uniform vec2 intensity;
uniform bool ids;
in vec3 worldNormal, paint;
${copies?'flat in vec3 objectID;':''}
out vec4 pixel;
${pass ? `
uniform vec4 planes[6];
uniform int planeCount;
uniform vec3 baseColor;
uniform float opacity, alphaTest;
uniform bool ignoreAlpha;
in vec3 worldPoint;
in float vertexAlpha;` : ''}
${mapping?.fragment??''}
void main() {
  ${pass?'for (int i=0; i<planeCount; i++) if (dot(planes[i],vec4(worldPoint,1.))<0.) discard;':''}
  ${mapping?.shade??`
  float light = 1.;
  if (dot(worldNormal,worldNormal)>0.) {
    light = intensity.x + intensity.y * max(0., dot(normalize(worldNormal), towardLight));
  }
  pixel = vec4(ids ? tint : tint * paint * pow(light,1./2.2),1.);`}
}`
  }
}

// Link and reflect before allocating any vertex or index buffer. An integer
// shader input requires a matching signedness and vertexAttribIPointer.
function geometryBindings(gl, program, layout) {
  const types = {
    f:[gl.FLOAT,gl.FLOAT_VEC2,gl.FLOAT_VEC3,gl.FLOAT_VEC4],
    i:[gl.INT,gl.INT_VEC2,gl.INT_VEC3,gl.INT_VEC4],
    u:[gl.UNSIGNED_INT,gl.UNSIGNED_INT_VEC2,gl.UNSIGNED_INT_VEC3,gl.UNSIGNED_INT_VEC4]
  }
  const bindings = []
  for (let i=0; i<gl.getProgramParameter(program,gl.ACTIVE_ATTRIBUTES); i++) {
    const {name,type,size} = gl.getActiveAttrib(program,i)
    if (name.startsWith('gl_')) continue
    const attr = layout.get(name)
    geometryCheck(attr, 'missing shader attribute '+name)
    const family = attr.integer ? attr.type[0] : 'f'
    geometryCheck(size===1 && types[family][attr.size-1]===type, 'incompatible shader attribute '+name)
    bindings.push({...attr,location:gl.getAttribLocation(program,name)})
  }
  return bindings
}

export function makeGeometryRenderer(canvas, mesh, {lighting,shaders,maps,pass=false,shading,shader,code,copies=false}={}) {
  const plan = geometryPlan(mesh)
  const {streams,layout,elements,indexType,vertices,instances,batches,length} = plan
  const gl = context(canvas)
  if (maps && shaders) throw Error('Choose built-in texture maps or a custom shader')
  geometryCheck(!shader || (pass && !maps && !shaders && !shading),'shader requires a dedicated pass draw')
  const mapping = !shaders && !shader && (maps || pass) ? prepareMapping(layout,maps??{},pass,shading,copies) : null
  const builtin = shader ? null : shaders ? {...shaders} : geometryShaders(layout,mapping,pass,copies)
  const background = rgb(lighting?.background ?? 0x151728)
  const clear = maps?.output==='linear'
    ? background.map(c=>c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
    : background
  const identifier = rgb(0x9e3779)
  const instanced = instances>1 || [...layout.values()].some(a=>a.divisor)
  let lastCamera, lastIds
  function build(descriptor) {
    // Snapshot mutable bindings per draw. Retain the same texture source
    // objects so the resource pool can share immutable uploads.
    const custom=descriptor && {...structuredClone({...descriptor,samplers:undefined}),samplers:descriptor.samplers}
    return createResources(gl,scope=>initialize(scope,custom))
  }
  function initialize(scope,custom) {
    let program,attributes,bindings
    try {
      const source = custom ? shaderSource(custom,layout) : builtin
      program = programFor(gl,source,scope,pass ? JSON.stringify([source.vertexShader,source.fragmentShader]) : undefined)
      attributes = geometryBindings(gl,program,layout)
      if (custom) bindings=bindShader(gl,scope,program,custom)
    } catch (error) {
      throw custom ? shaderError(error,code,custom) : error
    }
    const mapped = mapping?.build(gl,scope,program,background)
    const vao = scope.vertexArray()
    gl.bindVertexArray(vao)
    function upload(target,data) {
      const handle = scope.buffer()
      gl.bindBuffer(target,handle)
      gl.bufferData(target,data,gl.DYNAMIC_DRAW)
      return handle
    }
    const buffers = streams.map(s=>upload(gl.ARRAY_BUFFER,s.data))
    if (elements) upload(gl.ELEMENT_ARRAY_BUFFER,elements)
    for (const a of attributes) {
      const bytes = streams[a.buffer].data.BYTES_PER_ELEMENT
      const type = gl[geometryTypes.get(a.type)[1]]
      gl.bindBuffer(gl.ARRAY_BUFFER,buffers[a.buffer])
      gl.enableVertexAttribArray(a.location)
      if (a.integer) gl.vertexAttribIPointer(a.location,a.size,type,a.step*bytes,a.offset*bytes)
      else gl.vertexAttribPointer(a.location,a.size,type,a.normalized,a.step*bytes,a.offset*bytes)
      gl.vertexAttribDivisor(a.location,a.divisor)
    }
    gl.bindVertexArray(null)
    scope.onDispose(() => {
      if (gl.getParameter(gl.CURRENT_PROGRAM)===program) gl.useProgram(null)
      if (gl.getParameter(gl.VERTEX_ARRAY_BINDING)===vao) gl.bindVertexArray(null)
    })
    const uniform = name => gl.getUniformLocation(program,name)
    const view = uniform('viewMatrix'), projection = uniform('projectionMatrix')
    const tint = uniform('tint'), idsPass = uniform('ids')
    const direction = uniform('towardLight'), intensity = uniform('intensity')
    const material = pass && Object.fromEntries(['modelMatrix','baseColor','opacity','alphaTest','ignoreAlpha','planes[0]','planeCount']
      .map(name=>[name,uniform(name)]))
    const indexGL = gl[geometryTypes.get(indexType)[1]]
    function activate() {
      gl.disable(gl.DITHER)
      gl.disable(gl.BLEND)
      gl.disable(gl.CULL_FACE)
      gl.enable(gl.DEPTH_TEST)
      gl.depthMask(true)
      gl.depthFunc(gl.LEQUAL)
      gl.useProgram(program)
      mapped?.activate()
      gl.uniform3fv(direction,lighting?.toward_light ?? [0,0,1])
      gl.uniform2f(intensity,lighting?.ambient ?? 1,lighting?.directional ?? 0)
    }
    let base=0
    function render(camera,ids,draw) {
      mapped?.bind(camera,draw,ids)
      bindings?.bind(draw.time,ids,draw.identifier)
      if (draw) {
        const s = draw.state
        gl.uniformMatrix4fv(material.modelMatrix,false,draw.model)
        gl.uniform3fv(material.baseColor,s.base_color)
        gl.uniform1f(material.opacity,s.opacity)
        gl.uniform1f(material.alphaTest,s.alpha_test)
        gl.uniform1i(material.ignoreAlpha,s.ignore_alpha)
        gl.uniform1i(material.planeCount,s.planes.length/4)
        if (s.planes.length) gl.uniform4fv(material['planes[0]'],s.planes)
      } else {
        gl.viewport(0,0,canvas.width,canvas.height)
        gl.clearColor(...(ids ? [0,0,0] : clear),1)
        gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      }
      gl.uniformMatrix4fv(view,false,camera.view)
      gl.uniformMatrix4fv(projection,false,camera.projection)
      gl.uniform1i(idsPass,ids)
      gl.bindVertexArray(vao)
      // WebGL2 has no baseInstance argument. Only rebase at a state break
      // (for example, an intervening transparent draw from another mesh).
      const n=copies?draw.count:instances
      if (copies && draw.first!==base) {
        base=draw.first
        for (const a of attributes) if (a.divisor) {
          gl.bindBuffer(gl.ARRAY_BUFFER,buffers[a.buffer])
          gl.vertexAttribPointer(a.location,a.size,gl.FLOAT,false,a.step*4,(base*a.step+a.offset)*4)
        }
      }
      const range = plan.range
      for (const batch of batches) {
        const start = Math.max(batch.start,range.start)
        const count = Math.min(batch.start+batch.count,range.start+range.count)-start
        if (count<=0) continue
        gl.uniform3fv(tint,ids && !bindings ? (draw?.identifier??identifier) : batch.tint)
        if (elements) {
          const offset = start*elements.BYTES_PER_ELEMENT
          if (instanced) gl.drawElementsInstanced(gl.TRIANGLES,count,indexGL,offset,n)
          else gl.drawElements(gl.TRIANGLES,count,indexGL,offset)
        } else if (instanced) gl.drawArraysInstanced(gl.TRIANGLES,start,count,n)
        else gl.drawArrays(gl.TRIANGLES,start,count)
      }
    }
    // Pass submissions inherit the active viewport, scissor and framebuffer.
    // The list owns state isolation and restores the previous renderer.
    function submit(camera,ids,draw) {
      const info=(draw.beforeDraw || draw.afterDraw) && {camera,renderer,time:draw.time,code:draw.code,
        pass:draw.shadow?'shadow':ids?'id':'color'}
      draw.beforeDraw?.(info)
      activate()
      draw.apply(gl,ids)
      render(camera,ids,draw)
      draw.afterDraw?.(info)
    }
    return {activate,render,submit,buffers,vao,mapped,bindings,animated:!!custom?.animate,redraw() {
      if (lastCamera) renderer.draw(lastCamera,lastIds)
    }}
  }
  let resources=build(shader)
  function update(stream,start,values,index=false) {
    const owner = resources.current
    geometryCheck(stream && geometryInt(start) && start+values.length<=stream.data.length,
      'invalid '+(index ? 'index' : 'buffer')+' update range')
    const patch = geometryData(stream.type,values,'update',index ? vertices-1 : undefined)
    if (!patch.length) return
    if (index) gl.bindVertexArray(owner.vao)
    else gl.bindBuffer(gl.ARRAY_BUFFER,owner.buffers[stream.slot])
    gl.bufferSubData(index ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER,start*patch.BYTES_PER_ELEMENT,patch)
    stream.data.set(patch,start)
  }
  function editMap(slot,op,value) {
    const {mapped} = resources.current
    geometryCheck(mapped,'renderer has no texture maps')
    mapped.edit(slot,op,value)
  }
  const renderer = {
    gl,
    // Decode the same values fetched by vertexAttribPointer, including
    // normalized integer positions and interleaved geometry.
    inspectMaps() { return resources.current.mapped?.inspectMaps()??[] },
    inspectNormals(limit=48) {
      const p=layout.get('position'), n=layout.get('normal')
      if (!n) return []
      function read(a,i) {
        const data=streams[a.buffer].data, start=a.offset+i*a.step
        const scale=2**(data.BYTES_PER_ELEMENT*8-(a.type[0]==='i'?1:0))-1
        return [0,1,2].map(k=>a.normalized?Math.max(-1,data[start+k]/scale):data[start+k])
      }
      const count=Math.ceil((streams[p.buffer].data.length-p.offset)/p.step), samples=[]
      for(let i=0;i<count;i+=Math.max(1,Math.ceil(count/limit))) samples.push([read(p,i),read(n,i)])
      return samples
    },
    positionBounds() {
      const a=layout.get('position'), data=streams[a.buffer].data
      const bits=data.BYTES_PER_ELEMENT*8
      const scale=a.normalized ? 2**(bits-(a.type[0]==='i'?1:0))-1 : 1
      const lo=[Infinity,Infinity,Infinity], hi=[-Infinity,-Infinity,-Infinity]
      for (let i=a.offset;i<data.length;i+=a.step) for (let k=0;k<3;k++) {
        const v=Math.fround(a.normalized ? Math.max(-1,data[i+k]/scale) : data[i+k])
        lo[k]=Math.min(lo[k],v)
        hi[k]=Math.max(hi[k],v)
      }
      return {lo,hi}
    },
    get bufferBytes() { return streams.reduce((n,s)=>n+s.data.byteLength,elements?.byteLength??0) },
    get spans() {
      const {start,count}=plan.range
      return batches.map(b=>Math.min(b.start+b.count,start+count)-Math.max(b.start,start)).filter(n=>n>0)
    },
    get state() { return resources.state },
    get error() { return resources.error },
    get resources() { return resourceCounts(gl) },
    get animated() { return resources.current.animated },
    get shaderUnits() { return resources.current.bindings?.units??0 },
    get shaderBlocks() { return resources.current.bindings?.blocks??0 },
    setUniform(name,values) { resources.current.bindings.setUniform(name,values) },
    setBlock(name,values) { resources.current.bindings.setBlock(name,values) },
    replaceShader(descriptor) {
      geometryCheck(shader && descriptor && resources.state==='ready','replace requires a live shader draw')
      const next=build(descriptor)
      resources.dispose()
      resources=next
    },
    submit(camera,ids,draw) {
      geometryCheck(pass,'submit requires a render pass')
      resources.current.submit(camera,ids,draw)
    },
    draw(camera,ids=false) {
      geometryCheck(!pass,'pass geometry requires submit')
      if (resources.state==='lost') return false
      resources.use().render(camera,ids)
      lastCamera = camera
      lastIds = ids
      return true
    },
    updateTexture(slot,patch) { editMap(slot,'update',patch) },
    replaceTexture(slot,descriptor) { editMap(slot,'replace',descriptor) },
    refreshTexture(slot) { editMap(slot,'refresh') },
    setDrawRange(start,count) {
      plan.range = geometryRange(start,count,length,'draw range')
    },
    updateBuffer(slot,start,values) {
      geometryCheck(geometryInt(slot,streams.length-1),'unknown buffer')
      update({...streams[slot],slot},start,values)
    },
    updateIndices(start,values) {
      geometryCheck(elements,'cannot patch an unindexed mesh')
      update({data:elements,type:indexType},start,values,true)
    },
    dispose() { lastCamera = null; resources.dispose() }
  }
  if (copies) {
    // A dedicated, validated InstancePlan owns this stream. Write compacted
    // records straight into its restoration copy, bypassing scalar conversion.
    const slot=layout.get('copyX').buffer
    const data=streams[slot].data
    renderer.copyStream={data,upload(start,count) {
      const owner=resources.current
      gl.bindBuffer(gl.ARRAY_BUFFER,owner.buffers[slot])
      gl.bufferSubData(gl.ARRAY_BUFFER,start*4,data,start,count)
    }}
  }
  return renderer
}
