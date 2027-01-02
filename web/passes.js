import { makeGeometryRenderer } from './geometry.js'
import { pageMaps } from './mapping.js'
import { makeRenderTarget } from './targets.js'
import { context, rgb } from './world.js'
import { makePostChain } from './post.js'
import { makeLightRig } from './lighting.js'

const passIdentity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
const passComparisons = ['never','less','equal','lequal','greater','notequal','gequal','always']
const passStencilOps = ['keep','zero','replace','incr','decr','invert','incr_wrap','decr_wrap']

function passCheck(condition,message) {
  if (!condition) throw Error('Render pass: '+message)
}

export function passState(options={}) {
  const s = {depth_test:true,depth_write:true,depth_func:'lequal',cull:'none',blend:'none',
    color_mask:[true,true,true,true],base_color:[1,1,1],opacity:1,alpha_test:0,ignore_alpha:false,
    polygon_offset:[0,0],planes:[],order:0,center:[0,0,0],...options}
  for (const k of ['depth_test','depth_write','ignore_alpha']) passCheck(typeof s[k]==='boolean',k)
  passCheck(passComparisons.includes(s.depth_func),'depth function')
  passCheck(['none','front','back','front_and_back'].includes(s.cull),'culling')
  passCheck(['none','alpha','add','multiply','subtract'].includes(s.blend),'blend mode')
  passCheck(Number.isSafeInteger(s.order),'draw order')
  const values = (a,n)=>a?.length===n && a.every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v)))
  passCheck(values(s.center,3) && values(s.polygon_offset,2),'center or polygon offset')
  passCheck(values(s.base_color,3) && s.base_color.every(v=>v>=0),'base color')
  passCheck([s.opacity,s.alpha_test].every(v=>Number.isFinite(v)&&v>=0&&v<=1),'alpha')
  passCheck(s.color_mask?.length===4 && s.color_mask.every(v=>typeof v==='boolean'),'write mask')
  passCheck(Array.isArray(s.planes) && s.planes.length<=6 &&
    s.planes.every(p=>values(p,4) && Math.hypot(...p.slice(0,3))>0),'clipping planes')
  s.planes = new Float32Array(s.planes.flatMap(p=>Array.from(p)))
  if (s.stencil) {
    const st = s.stencil = {func:'always',ref:0,read_mask:255,write_mask:255,
      fail_op:'keep',depth_fail:'keep',pass_op:'keep',...s.stencil}
    passCheck([st.ref,st.read_mask,st.write_mask].every(v=>Number.isInteger(v)&&v>=0&&v<=255),'stencil masks or reference')
    passCheck(passComparisons.includes(st.func) && [st.fail_op,st.depth_fail,st.pass_op].every(v=>passStencilOps.includes(v)),
      'stencil comparison or operation')
  }
  return s
}

export function applyDrawState(gl,ids) {
  const {state:s,model:m} = this
  const set = (key,on)=>on ? gl.enable(key) : gl.disable(key)
  const code = key=>gl[key.toUpperCase()]
  const det = m[0]*(m[5]*m[10]-m[6]*m[9])-m[4]*(m[1]*m[10]-m[2]*m[9])+m[8]*(m[1]*m[6]-m[2]*m[5])
  passCheck(Number.isFinite(det) && det!==0,'singular model')
  gl.frontFace(det<0 ? gl.CW : gl.CCW)
  set(gl.CULL_FACE,s.cull!=='none')
  if (s.cull!=='none') gl.cullFace(code(s.cull))
  set(gl.DEPTH_TEST,s.depth_test)
  gl.depthFunc(code(s.depth_func))
  gl.depthMask(s.depth_write)
  const st = s.stencil
  set(gl.STENCIL_TEST,!!st)
  if (st) {
    gl.stencilMask(st.write_mask)
    gl.stencilFunc(code(st.func),st.ref,st.read_mask)
    gl.stencilOp(code(st.fail_op),code(st.depth_fail),code(st.pass_op))
  }
  set(gl.POLYGON_OFFSET_FILL,s.polygon_offset.some(v=>v!==0))
  gl.polygonOffset(...s.polygon_offset)
  // An invisible stencil writer stays invisible. Partial channel masks
  // must never corrupt the exact RGB24 code of a selectable surface.
  if (ids) {
    const visible = s.color_mask.slice(0,3).some(Boolean)
    gl.colorMask(visible,visible,visible,visible)
  } else gl.colorMask(...s.color_mask)
  set(gl.BLEND,!ids && s.blend!=='none')
  if (ids || s.blend==='none') return
  gl.blendEquationSeparate(s.blend==='subtract'?gl.FUNC_REVERSE_SUBTRACT:gl.FUNC_ADD,gl.FUNC_ADD)
  const src = s.blend==='multiply' ? gl.DST_COLOR : gl.SRC_ALPHA
  const dst = s.blend==='alpha' ? gl.ONE_MINUS_SRC_ALPHA : s.blend==='multiply' ? gl.ZERO : gl.ONE
  gl.blendFuncSeparate(src,dst,gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
}

// Capture once per list, including asymmetric stencil state. This lets the
// previous renderer's program cache remain valid even when a pass throws.
function scopedDrawState(gl,draw,units=2,blocks=0) {
  const read = key=>gl.getParameter(gl[key])
  const caps = [gl.DITHER,gl.DEPTH_TEST,gl.STENCIL_TEST,gl.BLEND,gl.CULL_FACE,gl.POLYGON_OFFSET_FILL,
    gl.SAMPLE_ALPHA_TO_COVERAGE,gl.SAMPLE_COVERAGE,gl.RASTERIZER_DISCARD]
  const flags = caps.map(c=>gl.isEnabled(c))
  const program=read('CURRENT_PROGRAM'),vao=read('VERTEX_ARRAY_BINDING'),unit=read('ACTIVE_TEXTURE')
  const depth=read('DEPTH_FUNC'),write=read('DEPTH_WRITEMASK'),mask=read('COLOR_WRITEMASK')
  const face=read('FRONT_FACE'),cull=read('CULL_FACE_MODE')
  const offset=['POLYGON_OFFSET_FACTOR','POLYGON_OFFSET_UNITS'].map(read)
  const blend=['BLEND_SRC_RGB','BLEND_DST_RGB','BLEND_SRC_ALPHA','BLEND_DST_ALPHA'].map(read)
  const equations=['BLEND_EQUATION_RGB','BLEND_EQUATION_ALPHA'].map(read)
  const stencil=['STENCIL_','STENCIL_BACK_'].map(prefix=>
    ['WRITEMASK','FUNC','REF','VALUE_MASK','FAIL','PASS_DEPTH_FAIL','PASS_DEPTH_PASS'].map(k=>read(prefix+k)))
  const targets=[gl.TEXTURE_2D,gl.TEXTURE_CUBE_MAP,gl.TEXTURE_3D,gl.TEXTURE_2D_ARRAY]
  const buffer=blocks && read('UNIFORM_BUFFER_BINDING')
  const ranges=Array.from({length:blocks},(_,i)=>['BINDING','START','SIZE'].map(k=>
    gl.getIndexedParameter(gl['UNIFORM_BUFFER_'+k],i)))
  const bindings=Array.from({length:units},(_,i)=>{
    gl.activeTexture(gl.TEXTURE0+i)
    const textures=['2D','CUBE_MAP','3D','2D_ARRAY'].map(k=>read('TEXTURE_BINDING_'+k))
    const sampler=read('SAMPLER_BINDING')
    gl.bindSampler(i,null)
    return {textures,sampler}
  })
  try {
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)
    gl.disable(gl.SAMPLE_COVERAGE)
    gl.disable(gl.RASTERIZER_DISCARD)
    draw()
  } finally {
    caps.forEach((c,i)=>flags[i]?gl.enable(c):gl.disable(c))
    gl.useProgram(program)
    gl.bindVertexArray(vao)
    gl.depthFunc(depth)
    gl.depthMask(write)
    gl.colorMask(...mask)
    gl.cullFace(cull)
    gl.frontFace(face)
    gl.polygonOffset(...offset)
    gl.blendEquationSeparate(...equations)
    gl.blendFuncSeparate(...blend)
    stencil.forEach(([bits,fn,ref,test,a,b,c],i)=>{
      const side=i?gl.BACK:gl.FRONT
      gl.stencilMaskSeparate(side,bits)
      gl.stencilFuncSeparate(side,fn,ref,test)
      gl.stencilOpSeparate(side,a,b,c)
    })
    bindings.forEach(({textures,sampler},i)=>{
      gl.activeTexture(gl.TEXTURE0+i)
      targets.forEach((t,k)=>gl.bindTexture(t,textures[k]))
      gl.bindSampler(i,sampler)
    })
    gl.activeTexture(unit)
    ranges.forEach(([handle,start,size],i)=>{
      if (handle && size) gl.bindBufferRange(gl.UNIFORM_BUFFER,i,handle,start,size)
      else gl.bindBufferBase(gl.UNIFORM_BUFFER,i,handle)
    })
    if (blocks) gl.bindBuffer(gl.UNIFORM_BUFFER,buffer)
  }
}

// A draw's center is in mesh space. Model matrices can change between frames.
function passDepth({model:m,state:{center:[x,y,z]}},v) {
  const a=m[0]*x+m[4]*y+m[8]*z+m[12], b=m[1]*x+m[5]*y+m[9]*z+m[13], c=m[2]*x+m[6]*y+m[10]*z+m[14]
  return -(v[2]*a+v[6]*b+v[10]*c+v[14])
}

export function makeDrawList(canvas,entries,{lighting,rig}={}) {
  const gl=context(canvas), draws=[]
  const lights=rig || entries.some(e=>e.material) ? makeLightRig(gl,rig,lighting) : null
  const units=Math.max(lights?.units??2,entries.some(e=>e.maps?.transmission)?11:2)
  let disposed=false
  function dispose() {
    if (disposed) return
    disposed=true
    lights?.dispose()
    for (const d of draws) d.renderer.dispose()
  }
  try {
    for (const [i,e] of entries.entries()) {
      const state=passState(e.state)
      const code=e.code??i+1
      passCheck(Number.isInteger(code)&&code>0&&code<=0xffffff,'expected nonzero RGB24 code')
      const model=new Float32Array(e.model??passIdentity)
      passCheck(model.length===16 && model.every(Number.isFinite) && model[3]===0 &&
        model[7]===0 && model[11]===0 && model[15]===1,'affine model matrix')
      passCheck(!e.material || !(e.unlit || e.shaders || e.source!=null),'conflicting material settings')
      passCheck(!e.shader || !(e.material || e.receive_shadow || e.source!=null),'conflicting shader settings')
      const shading=(rig||e.material)&&!e.unlit&&!e.shaders&&!e.shader ? lights.shading(e.material) : undefined
      let renderer
      try { renderer=makeGeometryRenderer(canvas,e.mesh,{lighting:e.unlit?undefined:lighting,maps:e.maps,
        shaders:e.shaders,shader:e.shader,code,pass:true,shading}) }
      catch(error) { error.object=e.id||error.object||String(code); throw error }
      draws.push({state,model,renderer,code,identifier:rgb(code),apply:applyDrawState,index:i,
        beforeDraw:e.beforeDraw,afterDraw:e.afterDraw,
        cast_shadow:e.cast_shadow??false,receive_shadow:e.receive_shadow??false})
    }
  } catch (error) { dispose(); throw error }
  return {
    gl,draws,dispose,rig:lights?.rig,
    inspectShadows(){return lights?.inspectShadows()??[]},
    updateShadows() { lights?.invalidate() },
    submit(camera,ids=false,time=0) {
      passCheck(!disposed,'disposed draw list')
      if (gl.isContextLost()) return false
      passCheck(Number.isFinite(time) && Number.isFinite(Math.fround(time)),'invalid time')
      let textureUnits=units,blocks=0
      for (const d of draws) {
        d.time=time
        d.distance=passDepth(d,camera.view)
        textureUnits=Math.max(textureUnits,d.renderer.shaderUnits)
        blocks=Math.max(blocks,d.renderer.shaderBlocks)
      }
      const sorted=draws.slice().sort((a,b)=>{
        const ta=a.state.blend!=='none',tb=b.state.blend!=='none'
        return a.state.order-b.state.order || Number(ta)-Number(tb) ||
          (ta?b.distance-a.distance:a.distance-b.distance) || a.index-b.index
      })
      scopedDrawState(gl,()=>{
        if (!ids) lights?.before(camera,draws)
        for (const d of sorted) d.renderer.submit(camera,ids,d)
      },textureUnits,blocks)
      return true
    }
  }
}

// Standalone Blood pages have one target per pass. Earlier color attachments
// may be sampled by later passes. Only the final pass emits selection IDs.
export function makePassRenderer(canvas,plan,{lighting,loaded}={}) {
  const gl=context(canvas), passes=[]
  let disposed=false,post,right,lastPose
  // Blood bakes the same deformed streams used by native queries. Update
  // once per sampled pose before *any* shadow, color, depth or ID draw.
  function applyPose(time) {
    const {fps,frames}=plan.poses
    const index=Math.floor(time*fps)
    const pose=frames[((index%frames.length)+frames.length)%frames.length]
    if (pose===lastPose) return
    const list=passes[0].list
    const previous=gl.getParameter(gl.ARRAY_BUFFER_BINDING)
    try {
      for (const [i,sample] of pose.entries()) {
        const draw=list.draws[i]
        draw.model.set(sample.model)
        draw.state.center=sample.center
        for (const {slot,data} of sample.streams) draw.renderer.updateBuffer(slot,0,data)
      }
      list.updateShadows()
      lastPose=pose
    } finally { gl.bindBuffer(gl.ARRAY_BUFFER,previous) }
  }
  function dispose() {
    if (disposed) return
    disposed=true
    post?.dispose()
    right?.dispose()
    for (const p of passes) { p.list?.dispose(); p.ids?.dispose(); p.target.dispose() }
  }
  try {
    for (const [i,p] of plan.passes.entries()) {
      const final=plan.post && i===plan.passes.length-1
      const options={width:p.width||canvas.width,height:p.height||canvas.height,
        samples:p.samples,stencil:p.draws.some(d=>d.state?.stencil),format:plan.post?.format}
      if (final) {
        post=makePostChain(gl,plan.post,passes.map(step=>step.target))
        passCheck(!post.stereo || !p.clip_space,'stereo requires a perspective camera')
        if (post.stereo) right=makeRenderTarget(gl,options)
      }
      const target=makeRenderTarget(gl,options)
      const entry={target,p}
      passes.push(entry)
      const entries=p.draws.map(d=>{
        let maps=d.maps && pageMaps(d.maps,loaded)
        if (d.transmission_source!=null) {
          const index=d.transmission_source
          passCheck(d.material && Number.isInteger(index)&&index>=0&&index<passes.length-1,
            'refraction requires a material and an earlier pass')
          maps={...maps,transmission:passes[index].target}
        }
        if (d.source!=null) {
          passCheck(Number.isInteger(d.source)&&d.source>=0&&d.source<passes.length-1,'expected a previous pass')
          maps={color:{texture:{renderTarget:passes[d.source].target}},output:'linear'}
        }
        if (plan.post && !d.shader && !d.shaders) {
          passCheck(!d.material?.tone_mapping || d.material.tone_mapping==='none','tone map only the final post output')
          maps={...maps,output:'linear'}
        }
        const shader=d.shader && {...d.shader,samplers:(d.shader.samplers??[]).map(s=>({...s,
          textures:s.textures.map(texture=>texture.images ? pageMaps({color:{texture}},loaded).color.texture : texture)
        }))}
        return {...d,shader,unlit:d.unlit||d.source!=null,mesh:plan.geometry[d.geometry],maps}
      })
      const rig=p.rig
      const environment=rig?.environment
      entry.list=makeDrawList(canvas,entries,{lighting,rig:environment?.images
        ? {...rig,environment:pageMaps({color:{texture:environment}},loaded).color.texture}
        : rig})
    }
    passCheck(passes.length,'empty pass list')
  } catch (error) { dispose(); throw error }
  return {
    gl,passes,post,dispose,time:0,
    get animated() { return plan.poses?.frames.length>1 || post?.animated || passes.some(e=>e.list.draws.some(d=>d.renderer.animated)) },
    get error() { return post?.error ?? right?.error ?? passes.find(e=>e.target.error)?.target.error },
    draw(camera,ids=false) {
      passCheck(!disposed,'disposed renderer')
      if (gl.isContextLost()) return false
      if (plan.poses) applyPose(this.time)
      let output
      for (const entry of passes) {
        const {p,list}=entry
        const pick=ids && entry===passes.at(-1)
        // Resolving MSAA would average unrelated RGB24 codes at boundaries.
        if (pick && (entry.target.samples || post) && !entry.ids) {
          const {width,height,stencil}=entry.target
          entry.ids=makeRenderTarget(gl,{width,height,stencil})
        }
        const target=pick && entry.ids ? entry.ids : entry.target
        output=target
        if (!p.width && (target.width!==canvas.width||target.height!==canvas.height)) target.resize(canvas.width,canvas.height)
        const process=post && !pick && entry===passes.at(-1)
        const color=rgb(pick ? 0 : p.background??lighting?.background??0x151728)
        const background=post?color.map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4):color
        const clear={color:[...background,1],depth:1}
        if (target.stencil) clear.stencil=0
        const options={clear,viewport:p.viewport?.length?p.viewport:undefined,
          scissor:p.scissor?.length?p.scissor:undefined}
        const frame=p.clip_space?{view:passIdentity,projection:passIdentity}:camera
        if (process && right) {
          right.resize(target.width,target.height)
          target.pass(options,()=>list.submit(post.eye(camera,-1),false,this.time))
          right.pass(options,()=>list.submit(post.eye(camera,1),false,this.time))
        } else target.pass(options,()=>list.submit(frame,pick,this.time))
        if (process) scopedDrawState(gl,()=>{output=post.run(target,right,frame,this.time)},5)
        if (pick) post?.reset()
      }
      output.blit()
      return true
    }
  }
}
