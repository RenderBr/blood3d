// The device-facing adapter accepts a Blood WebGL2 renderer. Replayed frames
// use the exact same camera, action and scissor paths as the immersive loop.
const xrFeatures=['hand-tracking','hit-test','plane-detection','light-estimation','depth-sensing','layers']
const xrActions=['selectstart','select','selectend','squeezestart','squeeze','squeezeend']
const xrMatrix=pose=>pose?Array.from(pose.transform.matrix):null
const xrPoint=p=>[p.x,p.y,p.z]
const xrViewport=({x,y,width,height})=>({x,y,width,height})

function xrCheck(ok,message) {
  if(!ok)throw Error('blood3d XR · '+message)
}

function xrValidateView(view,limit) {
  const {x,y,width,height}=view.viewport??{}
  xrCheck([x,y,width,height].every(Number.isInteger) && x>=0 && y>=0 && width>0 && height>0 &&
    (!limit || (x+width<=limit.width && y+height<=limit.height)),'Invalid view rectangle')
  for(const a of [view.projection,view.view]) {
    xrCheck(a?.length===16 && a.every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v))),'Invalid camera matrix')
  }
}

// Only draw inside an XR animation callback. Opaque framebuffer access
// outside the callback is forbidden. The application retains its own GL state.
function xrPresent(renderer,data,targets,onFrame) {
  const gl=renderer.gl
  xrCheck(data.views?.length>0 && Number.isFinite(data.time_ms),'Expected tracked views and a frame time')
  for(const v of data.views)xrValidateView(v,targets?null:gl.canvas)
  const draw=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), read=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)
  const viewport=gl.getParameter(gl.VIEWPORT),box=gl.getParameter(gl.SCISSOR_BOX)
  const scissor=gl.isEnabled(gl.SCISSOR_TEST)
  try {
    onFrame(data)
    gl.enable(gl.SCISSOR_TEST)
    for(const [i,v] of data.views.entries()) {
      const target=targets?.[i]
      gl.bindFramebuffer(gl.FRAMEBUFFER,target?.fbo??null)
      if(target?.projection) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target.colorTexture,0)
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,target.depthStencilTexture,0)
        xrCheck(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE,'Incomplete projection layer')
      }
      const {x,y,width,height}=v.viewport
      gl.scissor(x,y,width,height)
      renderer.draw({view:v.view,projection:v.projection,eye:v.position,
        xrViewport:v.viewport,xrTransparent:data.mode==='immersive-ar'},false,true)
    }
  } finally {
    if(targets?.[0]?.projection) {
      gl.bindFramebuffer(gl.FRAMEBUFFER,targets[0].fbo)
      for(const attachment of [gl.COLOR_ATTACHMENT0,gl.DEPTH_ATTACHMENT])
        gl.framebufferTexture2D(gl.FRAMEBUFFER,attachment,gl.TEXTURE_2D,null,0)
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw)
    gl.viewport(...viewport)
    gl.scissor(...box)
    if(!scissor)gl.disable(gl.SCISSOR_TEST)
  }
}

function xrInput(state,source,frame) {
  const pose=space=>space?xrMatrix(frame.getPose(space,state.space)):null
  if(!state.sources.has(source))state.sources.set(source,++state.sourceId)
  const packet={
    id:state.sources.get(source),handedness:source.handedness,mode:source.targetRayMode,
    profiles:Array.from(source.profiles),ray:pose(source.targetRaySpace),grip:pose(source.gripSpace),
    axes:Array.from(source.gamepad?.axes??[]),
    buttons:Array.from(source.gamepad?.buttons??[],({pressed,touched,value})=>({pressed,touched,value})),
    joints:[]
  }
  if(state.features.has('hand-tracking') && source.hand && frame.getJointPose) {
    for(const [name,space] of source.hand) {
      const joint=frame.getJointPose(space,state.space)
      packet.joints.push({name,matrix:xrMatrix(joint),radius:joint?.radius??null})
    }
  }
  return packet
}

function xrSnapshot(state,frame,pose,time,targets,onDepth) {
  const {space,features}=state
  const views=pose.views.map((view,i)=>{
    const t=view.transform
    const info={
      eye:view.eye,view:Array.from(t.inverse.matrix),projection:Array.from(view.projectionMatrix),
      position:xrPoint(t.position),viewport:xrViewport(targets[i].viewport)
    }
    if(features.has('depth-sensing') && frame.getDepthInformation) {
      const depth=frame.getDepthInformation(view)
      if(depth) {
        info.depth={width:depth.width,height:depth.height,rawValueToMeters:depth.rawValueToMeters,
          transform:Array.from(depth.normDepthBufferFromNormView.matrix)}
        // Borrow the native object only for this frame. Never retain or record camera depth.
        onDepth(info,depth)
      }
    }
    return info
  })
  const hits=state.hit?frame.getHitTestResults(state.hit).map(r=>xrMatrix(r.getPose(space))).filter(Boolean):[]
  const planes=[]
  if(features.has('plane-detection'))for(const plane of frame.detectedPlanes??[]) {
    const transform=xrMatrix(frame.getPose(plane.planeSpace,space))
    if(!transform)continue
    if(!state.planes.has(plane))state.planes.set(plane,++state.planeId)
    planes.push({id:state.planes.get(plane),matrix:transform,orientation:plane.orientation,
      polygon:Array.from(plane.polygon,xrPoint),changed_ms:plane.lastChangedTime})
  }
  const estimate=state.probe && frame.getLightEstimate(state.probe)
  const lighting=estimate?{direction:xrPoint(estimate.primaryLightDirection),intensity:xrPoint(estimate.primaryLightIntensity),
    coefficients:Array.from(estimate.sphericalHarmonicsCoefficients)}:null
  const delta_ms=state.time==null?0:time-state.time
  state.time=time
  return {mode:state.mode,time_ms:time,delta_ms,predicted_ms:frame.predictedDisplayTime??null,
    inputs:Array.from(state.session.inputSources,s=>xrInput(state,s,frame)),
    actions:state.actions.splice(0),views,hits,planes,lighting}
}

export function createXR({renderer,xr=globalThis.navigator?.xr,Layer=globalThis.XRWebGLLayer,
  Binding=globalThis.XRWebGLBinding,onFrame=()=>{},onDepth=()=>{},onState=()=>{},onError=console.error}) {
  const gl=renderer.gl
  let current,disposed=false
  const active=s=>current===s && !s.ending
  function transition(s,phase) {
    s.phase=phase
    onState(phase,s.mode)
  }
  function finish(s) {
    if(current!==s)return
    if(s.request!=null)s.session.cancelAnimationFrame(s.request)
    s.hit?.cancel()
    if(s.fbo)gl.deleteFramebuffer(s.fbo)
    for(const [name,handler] of s.listeners)s.session.removeEventListener(name,handler)
    current=null
    transition(s,disposed?'disposed':'idle')
  }
  async function stop(s) {
    if(current!==s)return
    s.ending=true
    if(!s.session)return // A pending permission request must settle before it can be ended.
    if(!s.stopping)s.stopping=(async()=>{
      try { await s.session.end() } finally {finish(s)}
    })()
    return s.stopping
  }
  function listen(s,name,handler) {
    s.session.addEventListener(name,handler)
    s.listeners.push([name,handler])
  }
  function tick(s,time,frame) {
    if(!active(s))return
    s.request=null
    try {
      const pose=frame.getViewerPose(s.space)
      if(pose?.views.length) {
        const targets=pose.views.map(view=>{
          if(!s.fbo)return {fbo:s.layer.framebuffer,viewport:s.layer.getViewport(view)}
          const image=s.binding.getViewSubImage(s.layer,view)
          xrCheck(image.depthStencilTexture,'Projection layer needs a depth texture')
          return {fbo:s.fbo,projection:true,viewport:image.viewport,
            colorTexture:image.colorTexture,depthStencilTexture:image.depthStencilTexture}
        })
        const data=xrSnapshot(s,frame,pose,time,targets,onDepth)
        xrPresent(renderer,data,targets,onFrame)
      } else s.time=null
      if(active(s))s.request=s.session.requestAnimationFrame((t,f)=>tick(s,t,f))
    } catch(e) {
      stop(s).catch(onError)
      onError(e)
    }
  }

  async function start(mode,{space='local',features=[],scale=1,near=.05,far=100}={}) {
    xrCheck(!disposed && !current,'A session is already active or this manager was disposed')
    xrCheck(xr?.requestSession,'WebXR unavailable. Use HTTPS on a compatible device.')
    xrCheck(['immersive-vr','immersive-ar','inline'].includes(mode),'Invalid session mode')
    xrCheck(['viewer','local','local-floor','bounded-floor','unbounded'].includes(space),'Invalid reference space')
    xrCheck(features.every(f=>xrFeatures.includes(f)),'Unknown XR feature')
    xrCheck(scale>=.25&&scale<=2&&near>0&&far>near&&[near,far,scale].every(Number.isFinite),'Invalid scale or clipping planes')
    const requiredFeatures=space==='viewer'?[]:[space]
    const init={requiredFeatures,optionalFeatures:[...new Set(features)]}
    if(features.includes('depth-sensing'))init.depthSensing={usagePreference:['cpu-optimized'],dataFormatPreference:['luminance-alpha','float32']}
    const s=current={mode,listeners:[],actions:[],sourceId:0,sources:new WeakMap(),planes:new WeakMap(),planeId:0,
      features:new Set(),unavailable:{}}
    try {
      transition(s,'requesting')
      // Do not await support probing before requesting. Preserve user activation.
      s.session=await xr.requestSession(mode,init)
      listen(s,'end',()=>finish(s))
      const checkLive=()=>xrCheck(active(s),'Session ended during setup')
      checkLive()
      await gl.makeXRCompatible?.()
      checkLive()
      s.space=await s.session.requestReferenceSpace(space)
      checkLive()
      listen(s,'inputsourceschange',e=>{
        for(const source of e.removed)s.sources.delete(source)
      })
      for(const name of xrActions)listen(s,name,e=>{
        if(!active(s))return
        // Never accumulate unbounded input while tracking is unavailable.
        if(s.actions.length===256)s.actions.shift()
        s.actions.push({type:name,time_ms:e.timeStamp,input:xrInput(s,e.inputSource,e.frame)})
      })
      const enabled=new Set(s.session.enabledFeatures??[])
      // A feature is usable only if negotiated AND its API initializes.
      for(const feature of init.optionalFeatures) {
        if(!enabled.has(feature)) {
          s.unavailable[feature]='Not reported by the session'
          continue
        }
        try {
          if(feature==='hit-test') {
            const viewer=await s.session.requestReferenceSpace('viewer')
            checkLive()
            const source=await s.session.requestHitTestSource({space:viewer})
            if(!active(s))source.cancel()
            else s.hit=source
          } else if(feature==='light-estimation')s.probe=await s.session.requestLightProbe()
          else if(feature==='depth-sensing')xrCheck(s.session.depthUsage==='cpu-optimized','CPU depth unavailable')
          else if(feature==='layers') {
            const binding=new Binding(s.session,gl)
            const layer=binding.createProjectionLayer({textureType:'texture',scaleFactor:scale,
              colorFormat:gl.RGBA8,depthFormat:gl.DEPTH_COMPONENT24})
            const fbo=gl.createFramebuffer()
            xrCheck(fbo,'Cannot allocate layer framebuffer')
            try {s.session.updateRenderState({layers:[layer],depthNear:near,depthFar:far})}
            catch(e){gl.deleteFramebuffer(fbo);throw e}
            Object.assign(s,{binding,layer,fbo})
          }
          s.features.add(feature)
        } catch(e) {s.unavailable[feature]=e.message}
        checkLive()
      }
      if(!s.layer) {
        s.layer=new Layer(s.session,gl,{alpha:true,depth:true,antialias:true,framebufferScaleFactor:scale})
        s.session.updateRenderState({baseLayer:s.layer,depthNear:near,depthFar:far})
      }
      s.request=s.session.requestAnimationFrame((t,f)=>tick(s,t,f))
      transition(s,'presenting')
      return capabilities()
    } catch(e) {
      if(s.session)await stop(s).catch(onError)
      else finish(s)
      throw e
    }
  }
  function capabilities(){
    return current?{mode:current.mode,features:[...current.features],unavailable:{...current.unavailable},
      layer:current.fbo?'projection':current.layer?'base':null}:null
  }
  // makeXRCompatible can move a context to another graphics adapter and
  // restore it during setup. Only interrupt an already presenting session.
  const lost=()=>{if(current?.phase==='presenting')stop(current).catch(onError)}
  gl.canvas.addEventListener('webglcontextlost',lost)
  return {
    start,capabilities,
    supported:async mode=>!!(await xr?.isSessionSupported?.(mode)),
    get state(){return current?.phase??(disposed?'disposed':'idle')},
    get session(){return current?.session??null},
    get space(){return current?.space??null},
    get layer(){return current?.layer??null},
    end(){return current?stop(current):Promise.resolve()},
    replay(packet){
      xrCheck(!disposed&&!current,'Stop the device session before replay')
      xrPresent(renderer,packet,null,onFrame)
    },
    async dispose(){
      disposed=true
      gl.canvas.removeEventListener('webglcontextlost',lost)
      if(current)await stop(current)
    }
  }
}
