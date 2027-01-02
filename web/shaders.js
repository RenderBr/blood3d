import { acquireTexture } from './textures.js'

// A single linked program handles color, ID and depth. Running the user
// fragment main first preserves discard, early returns and gl_FragDepth.
const shaderInputs = {
  modelMatrix:'FLOAT_MAT4',viewMatrix:'FLOAT_MAT4',projectionMatrix:'FLOAT_MAT4',
  time:'FLOAT',tint:'FLOAT_VEC3',ids:'BOOL',baseColor:'FLOAT_VEC3',opacity:'FLOAT',
  ignoreAlpha:'BOOL',alphaTest:'FLOAT',planeCount:'INT',planes:'FLOAT_VEC4',
  intensity:'FLOAT_VEC2',towardLight:'FLOAT_VEC3',blood3dId:'FLOAT_VEC3',blood3dPick:'BOOL'
}

function shaderCheck(ok,message) {
  if (!ok) throw Error(message)
}

export function shaderError(error,code,shader) {
  const stage=error.stage??'binding'
  const parts=stage==='link'?['vertex','fragment']:error.stage?[stage]:[]
  const listing=parts.map(k=>k+'\n'+shader[k].split(/\r?\n/).map((line,i)=>(i+1)+' | '+line).join('\n'))
  const msg=['Object '+code+' (0x'+code.toString(16).padStart(6,'0')+') · '+stage+' · '+error.message,...listing]
  return Object.assign(new Error(msg.join('\n'),{cause:error}),{code:'shader.'+stage,object:code,stage})
}

export function shaderSource(shader,layout) {
  const {raw,defines=[],vertex,fragment,output='pixel'}=shader
  const names=new Set(Object.keys(shaderInputs).concat('main'))
  for (const group of [[{name:output}],defines,shader.uniforms,shader.blocks,shader.samplers]) {
    for (const {name} of group??[]) {
      shaderCheck(typeof name==='string' && /^(?!blood3d|gl_)[A-Za-z_]\w*$/.test(name) && !names.has(name),
        'Duplicate, invalid or reserved name '+name)
      names.add(name)
    }
  }
  const prefix=defines.map(({name,value='1'})=>{
    shaderCheck(String(value).trim() && !/[\r\n\\]/.test(value),'Invalid define '+name)
    return '#define '+name+' '+value+'\n'
  }).sort().join('')
  const attributes=[]
  if (!raw) for (const [name,a] of layout) {
    if (!['position','normal','tangent','color','offset'].includes(name) && !/^uv\d*$/.test(name)) continue
    attributes.push('in '+(a.integer?a.type[0]:'')+'vec'+a.size+' '+name+';')
  }
  const common=prefix+(raw?'':'precision highp float;\nprecision highp int;\nuniform mat4 modelMatrix, viewMatrix, projectionMatrix;\nuniform float time;\n')
  function body(text) {
    shaderCheck(typeof text==='string' && text.trim(),'Provide both vertex and fragment GLSL')
    return '#line 1\n'+text.replace(/^[ \t]*#version[ \t]+300[ \t]+es[ \t]*(?=\r?\n)/m,'')+'\n'
  }
  return {
    vertexShader:common+attributes.join('\n')+'\n'+body(vertex),
    fragmentShader:common+(raw?'':'uniform vec3 tint, baseColor, towardLight;\nuniform vec2 intensity;\n'+
      'uniform float opacity, alphaTest;\nuniform bool ignoreAlpha;\nuniform int planeCount;\nuniform vec4 planes[6];\nout vec4 '+output+';\n')+
      'uniform highp vec3 blood3dId;\nuniform bool blood3dPick;\n#define main blood3dSurface\n'+body(fragment)+
      '#undef main\nvoid main(){blood3dSurface(); if(blood3dPick) '+output+'=vec4(blood3dId,1.);}\n'
  }
}

function shaderType(gl,type) {
  for (const [base,kind,Ctor] of [['FLOAT','f',Float32Array],['INT','i',Int32Array],
    ['UNSIGNED_INT','ui',Uint32Array],['BOOL','i',Int32Array]]) {
    for (let n=1;n<=4;n++) if (type===gl[base+(n===1?'':'_VEC'+n)]) {
      return {Ctor,n,method:'uniform'+n+kind+'v',bool:base==='BOOL'}
    }
  }
  for (let c=2;c<=4;c++) for (let r=2;r<=4;r++) {
    const dim=c===r?String(c):c+'x'+r
    if (type===gl['FLOAT_MAT'+dim]) return {Ctor:Float32Array,n:r*c,method:'uniformMatrix'+dim+'fv',matrix:true}
  }
  throw Error('Unsupported uniform type '+type)
}

function shaderValues(values,{Ctor,n,bool},name) {
  shaderCheck(values?.length===n,name+' needs '+n+' values')
  const data=new Ctor(values)
  for (let i=0;i<n;i++) {
    shaderCheck(Number.isFinite(values[i]) && Number.isFinite(data[i]) &&
      (Ctor===Float32Array || data[i]===values[i]) && (!bool || data[i]===0 || data[i]===1),'Invalid value for '+name)
  }
  return data
}

export function bindShader(gl,scope,program,shader) {
  shaderCheck(gl.getFragDataLocation(program,shader.output??'pixel')===0,'Bind the fragment output at location 0')
  const {uniforms=[],blocks=[],samplers=[]}=shader
  const location=name=>gl.getUniformLocation(program,name)
  const active=new Map()
  for (let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++) {
    const u=gl.getActiveUniform(program,i)
    if (location(u.name)===null) continue // named block member
    const name=u.name.replace(/\[0\]$/,'')
    if (Object.hasOwn(shaderInputs,name)) {
      shaderCheck(u.type===gl[shaderInputs[name]] && (name==='planes'?u.size===6:u.size===1),'Invalid built-in '+name)
    } else active.set(name,u)
  }
  function take(name) {
    const item=active.get(name)
    shaderCheck(item,'Unknown or inactive uniform '+name)
    active.delete(name)
    return item
  }
  const bindings=new Map()
  for (const u of uniforms) {
    const {name,rate=[]}=u,info=take(name),format=shaderType(gl,info.type)
    format.n*=info.size
    const loc=location(info.name)
    const data=shaderValues(u.values,format,name)
    if (rate.length) {
      shaderCheck(format.Ctor===Float32Array,'Rates require floating point values')
      shaderValues(rate,format,name)
    }
    bindings.set(name,{
      set(values) {
        const next=shaderValues(values,format,name)
        data.set(next)
        u.values=Array.from(values)
      },
      bind(time) {
        for (let i=0;i<rate.length;i++) {
          data[i]=u.values[i]+time*rate[i]
          shaderCheck(Number.isFinite(data[i]),'Rate overflow for '+name)
        }
        if (format.matrix) gl[format.method](loc,false,data)
        else gl[format.method](loc,data)
      }
    })
  }
  const targets=new Map([[gl.SAMPLER_2D,'2d'],[gl.SAMPLER_3D,'3d'],[gl.SAMPLER_CUBE,'cube'],[gl.SAMPLER_2D_ARRAY,'array']])
  const textures=[]
  const units=gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)
  const groups=samplers.map(({name,textures:descriptors})=>{
    const info=take(name),target=targets.get(info.type)
    shaderCheck(target && descriptors?.length===info.size && textures.length+info.size<=units,'Invalid sampler count or type for '+name)
    const slots=Int32Array.from(descriptors,descriptor=>{
      shaderCheck((descriptor.target??'2d')===target,'Wrong texture target for '+name)
      return textures.push(acquireTexture(gl,scope,descriptor))-1
    })
    return {slots,loc:location(info.name)}
  })
  shaderCheck(!active.size,'Missing uniform '+[...active.keys()].join(', '))
  const buffers=new Map()
  shaderCheck(blocks.length===gl.getProgramParameter(program,gl.ACTIVE_UNIFORM_BLOCKS),'Expected a binding for each active uniform block')
  for (const b of blocks) {
    const index=gl.getUniformBlockIndex(program,b.name)
    shaderCheck(index!==gl.INVALID_INDEX,'Unknown uniform block '+b.name)
    const n=gl.getActiveUniformBlockParameter(program,index,gl.UNIFORM_BLOCK_DATA_SIZE)/4
    const format={Ctor:Float32Array,n}
    const data=shaderValues(b.data,format,b.name)
    const buffer=scope.buffer()
    gl.uniformBlockBinding(program,index,index)
    const previous=gl.getParameter(gl.UNIFORM_BUFFER_BINDING)
    try {
      gl.bindBuffer(gl.UNIFORM_BUFFER,buffer)
      gl.bufferData(gl.UNIFORM_BUFFER,data,gl.DYNAMIC_DRAW)
    } finally { gl.bindBuffer(gl.UNIFORM_BUFFER,previous) }
    buffers.set(b.name,{index,buffer,data,dirty:false,set(values) {
      data.set(shaderValues(values,format,b.name))
      b.data=Array.from(values)
      this.dirty=true
    }})
  }
  const clock=location('time'),pick=location('blood3dPick'),id=location('blood3dId')
  return {
    units:textures.length,blocks:blocks.length,
    setUniform(name,values) {
      shaderCheck(bindings.has(name),'Unknown uniform '+name)
      bindings.get(name).set(values)
    },
    setBlock(name,values) {
      shaderCheck(buffers.has(name),'Unknown uniform block '+name)
      buffers.get(name).set(values)
    },
    bind(time,ids,identifier) {
      gl.uniform1f(clock,time)
      gl.uniform1i(pick,ids)
      gl.uniform3fv(id,identifier)
      for (const binding of bindings.values()) binding.bind(time)
      for (const b of buffers.values()) {
        gl.bindBufferBase(gl.UNIFORM_BUFFER,b.index,b.buffer)
        if (b.dirty) {
          gl.bufferSubData(gl.UNIFORM_BUFFER,0,b.data)
          b.dirty=false
        }
      }
      for (const {loc,slots} of groups) gl.uniform1iv(loc,slots)
      textures.forEach((texture,i)=>texture.bind(i))
    }
  }
}
