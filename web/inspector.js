// Serialized by Playwright into an isolated offline page. All helpers run
// outside the timing loop. No hooks are installed in a normal viewer.
export async function inspectFrame(options) {
  const {width,height,time,samples,id,patch,helpers}=options
  const {canvas,scene,world,plan:original,loaded,makePassRenderer,timer,context,backend,resourceCounts}=window.blood3dFrame
  const plan=structuredClone(original)
  const enabled=name=>helpers.includes(name)
  const images={}, runtime={width,height,time,samples,helpers,patch,draws:[],lights:[],bones:[],maps:[],shadows:[]}
  let renderer,gl,object=id||'frame',stage='render'
  function fail(code,object,hint) { return {diagnostics:[{code:'runtime.'+code,object,hint}]} }
  function matrix(data) { return new DOMMatrix(Array.from(data)) }
  function point(m,p) { return m.transformPoint(new DOMPoint(...p)) }
  const xyz=p=>[p.x,p.y,p.z]

  // Count actual dispatches once, including cold shadow renders and post.
  // Restore the original WebGL methods even if a custom shader fails.
  function trace(draw) {
    const programs=new Map(), restore=[]
    const result={calls:0,triangles:0,pipelines:[]}
    try {
      for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']) {
        const fn=gl[name],descriptor=Object.getOwnPropertyDescriptor(gl,name)
        gl[name]=function(...args) {
          const program=gl.getParameter(gl.CURRENT_PROGRAM)
          if(!programs.has(program)) {
            const p={index:programs.size,linked:gl.getProgramParameter(program,gl.LINK_STATUS),
              uniforms:gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS),
              attributes:gl.getProgramParameter(program,gl.ACTIVE_ATTRIBUTES),calls:0,triangles:0}
            programs.set(program,p)
            result.pipelines.push(p)
          }
          const p=programs.get(program), n=args[name.includes('Arrays')?2:1]
          const count=args[0]===gl.TRIANGLES ? Math.floor(n/3) :
            [gl.TRIANGLE_STRIP,gl.TRIANGLE_FAN].includes(args[0]) ? Math.max(0,n-2) : 0
          const triangles=count*(name.endsWith('Instanced')?args.at(-1):1)
          p.calls++
          result.calls++
          p.triangles+=triangles
          result.triangles+=triangles
          return fn.apply(this,args)
        }
        restore.push(()=>descriptor?Object.defineProperty(gl,name,descriptor):delete gl[name])
      }
      draw()
      return result
    } finally { for(const reset of restore) reset() }
  }

  function overlay(camera) {
    const sheet=document.createElement('canvas')
    sheet.width=width
    sheet.height=height
    const ctx=sheet.getContext('2d')
    ctx.drawImage(canvas,0,0)
    const vp=matrix(camera.projection).multiply(matrix(camera.view))
    function screen(p) {
      const v=point(vp,p)
      if(v.w<=0 || Math.abs(v.z)>v.w) return
      return [(v.x/v.w+1)*width/2,(1-v.y/v.w)*height/2]
    }
    function line(a,b,color,weight=1) {
      if(!a||!b) return
      ctx.strokeStyle=color
      ctx.lineWidth=weight
      ctx.beginPath()
      ctx.moveTo(...a)
      ctx.lineTo(...b)
      ctx.stroke()
    }
    function dot(p,color,label) {
      if(!p) return
      ctx.fillStyle=color
      ctx.beginPath()
      ctx.arc(...p,4,0,Math.PI*2)
      ctx.fill()
      ctx.fillText(label,p[0]+6,p[1]-4)
    }
    // Clip grid segments at the near plane so an endpoint behind the
    // viewer doesn't discard the visible half of a line.
    function gridLine(a,b) {
      const u=point(vp,a),v=point(vp,b),x=u.z+u.w,y=v.z+v.w
      if(x<0&&y<0) return
      const clip=(p,q,s,t)=>s>=0?p:p.map((n,i)=>n+(q[i]-n)*(s-1e-5)/(s-t))
      line(screen(clip(a,b,x,y)),screen(clip(b,a,y,x)),'#ffffff50')
    }
    if(enabled('grid')&&!plan.passes.at(-1).clip_space) {
      for(let i=-10;i<=10;i++) {
        gridLine([i,0,-10],[i,0,10])
        gridLine([-10,0,i],[10,0,i])
      }
      const origin=screen([0,0,0])
      for(const [i,c] of ['#ff6644','#77ff66','#5588ff'].entries())
        line(origin,screen([0,1,2].map(k=>Number(k===i))),c,3)
    }
    for(const d of runtime.draws) {
      if((id && d.id!==id)||d.clip_space) continue
      if(enabled('bounds')) {
        const corners=Array.from({length:8},(_,i)=>screen([0,1,2].map(k=>d.bounds[i&(1<<k)?'hi':'lo'][k])))
        for(let i=0;i<8;i++) for(const bit of [1,2,4]) if(!(i&bit)) line(corners[i],corners[i|bit],'#ffc855')
      }
      if(enabled('normals')) {
        const draw=renderer.passes[d.pass].list.draws[d.index], m=matrix(draw.model), inv=m.inverse()
        const length=Math.hypot(...d.bounds.hi.map((x,i)=>x-d.bounds.lo[i]))*.06
        for(const [p,n] of draw.renderer.inspectNormals()) {
          const a=xyz(point(m,p))
          const dir=[1,2,3].map(i=>n.reduce((sum,x,j)=>sum+x*inv['m'+i+(j+1)],0))
          const scale=length/(Math.hypot(...dir)||1)
          line(screen(a),screen(a.map((x,i)=>x+dir[i]*scale)),'#76fbff')
        }
      }
    }
    if(enabled('skeleton')) {
      const positions=new Map(runtime.bones.map(b=>[b.id,screen(b.position)]))
      for(const b of runtime.bones) {
        line(positions.get(b.parent),positions.get(b.id),'#ffe693',3)
        dot(positions.get(b.id),'#ff8cc2',b.id)
      }
    }
    if(enabled('lights')) for(const l of runtime.lights) {
      const a=screen(l.position),b=screen(l.target)
      if(l.type!=='point') line(a,b,'#ffe47e',2)
      dot(a,'#ffe47e',l.type+' '+l.index)
    }
    // Top-down inset makes a camera and off-screen lamps visible from home.
    if(enabled('camera')||enabled('lights')) {
      const eye=runtime.camera.eye, target=scene.camera.target
      const radius=Math.max(1,Math.hypot(...eye),Math.hypot(...target),...runtime.lights.map(l=>Math.hypot(...l.position)))
      const size=Math.min(132,width/3,height/2), k=size*.42/radius
      const top=p=>[width-size/2-6+p[0]*k,6+size/2+p[2]*k]
      ctx.fillStyle='#0b152adb'
      ctx.fillRect(width-size-6,6,size,size)
      if(enabled('camera')) {
        const inv=vp.inverse(),a=top(eye)
        const edge=[-1,1].map(x=>{
          const p=point(inv,[x,0,0]),v=xyz(p).map((n,i)=>n/p.w-eye[i])
          return top(eye.map((n,i)=>n+v[i]*radius/Math.hypot(...v)))
        })
        for(const p of edge) line(a,p,'#67cfff')
        line(...edge,'#67cfff')
        dot(a,'#67cfff','eye')
      }
      if(enabled('lights')) for(const l of runtime.lights) {
        if(l.type!=='point') line(top(l.position),top(l.target),'#ffec7a99')
        dot(top(l.position),'#ffec7a',String(l.index))
      }
    }
    return sheet
  }

  // Sample the actual attachments after the ID, color and timing passes.
  // This private context is disposed immediately afterwards.
  function thumbnails(sheet,sources) {
    if(!sources.length) return
    const program=gl.createProgram(), edge=Math.min(192,width,height)
    const compile=(type,body)=>{
      const shader=gl.createShader(type)
      gl.shaderSource(shader,'#version 300 es\nprecision highp float;\n'+body)
      gl.compileShader(shader)
      gl.attachShader(program,shader)
      gl.deleteShader(shader)
    }
    try {
      compile(gl.VERTEX_SHADER,`out vec2 uv;
        void main(){uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(uv*2.-1.,0.,1.);}`)
      compile(gl.FRAGMENT_SHADER,`in vec2 uv; uniform highp sampler2D image; uniform bool depth; out vec4 color;
        void main(){vec3 c=texture(image,uv).rgb;color=vec4(depth?vec3(c.r):c,1.);}`)
      gl.linkProgram(program)
      if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
      gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      gl.bindVertexArray(null)
      for(const cap of [gl.DEPTH_TEST,gl.SCISSOR_TEST,gl.CULL_FACE,gl.BLEND,gl.STENCIL_TEST]) gl.disable(cap)
      gl.colorMask(true,true,true,true)
      gl.viewport(0,0,edge,edge)
      gl.useProgram(program)
      gl.bindSampler(0,null)
      const ctx=sheet.getContext('2d'), side=Math.min(90,Math.floor(height/3),Math.floor(width/Math.min(6,sources.length)))
      for(const [i,{bind,record,depth}] of sources.entries()) {
        bind(0)
        gl.uniform1i(gl.getUniformLocation(program,'depth'),Number(depth))
        gl.drawArrays(gl.TRIANGLES,0,3)
        if(gl.getError()!==gl.NO_ERROR) throw Error('Cannot sample '+record.file)
        const tile=document.createElement('canvas')
        tile.width=tile.height=edge
        tile.getContext('2d').drawImage(canvas,0,height-edge,edge,edge,0,0,edge,edge)
        images[record.file]=tile.toDataURL()
        const x=i*side
        ctx.drawImage(tile,x,height-side,side,side)
        ctx.fillStyle='#07102dcc'
        ctx.fillRect(x,height-14,side,14)
        ctx.fillStyle='white'
        ctx.fillText(record.file.slice(0,-4),x+2,height-3)
      }
    } finally {
      gl.useProgram(null)
      gl.deleteProgram(program)
    }
  }

  try {
    canvas.width=width
    canvas.height=height
    const camera=world.camera(width/height)
    runtime.camera={view:[...camera.view],projection:[...camera.projection],eye:[...camera.eye]}
    // Preserve dependencies and their original sizes when inspecting a
    // render-to-texture pass. Postprocessing belongs to the final output.
    runtime.pass_count=plan.passes.length
    runtime.output_pass=options.pass??plan.passes.length-1
    if(!plan.passes[runtime.output_pass])
      return fail('selection','pass-'+runtime.output_pass,'Choose --pass from 0 to '+(plan.passes.length-1)+'.')
    if(runtime.output_pass!==plan.passes.length-1) {
      plan.passes.length=runtime.output_pass+1
      delete plan.post
    }
    const entries=plan.passes.flatMap((p,i)=>p.draws.map((d,j)=>{
      d.id ||= 'pass-'+i+'/draw-'+j
      return d
    }))
    if(id && !entries.some(d=>d.id===id)) return fail('selection',id,'Omit --id and choose a draws[].id from the report.')
    if(patch) {
      const selected=entries.filter(d=>d.id===patch.id)
      if(selected.length!==1 || selected[0].shader)
        return fail('patch',patch.id,'Choose one unique draw with a built-in material.')
      const {id,...state}=patch
      Object.assign(selected[0].state,state)
    }
    if(plan.poses) {
      stage='animation'
      const {frames,fps,bones=[],joints=[]}=plan.poses
      const i=runtime.pose=Math.floor(time*fps)%frames.length
      const frame=frames[i]
      if(!(fps>0)||frame?.length!==entries.length||joints[i]?.length!==bones.length*3) throw Error('Mismatched pose tracks')
      runtime.bones=bones.map((bone,j)=>({...bone,position:joints[i].slice(3*j,3*j+3)}))
      for(const [j,d] of frame.entries()) {
        object=entries[j].id
        if(d.model?.length!==16||d.center?.length!==3||!Array.isArray(d.streams)) throw Error('Malformed pose')
      }
    }
    stage='render'
    object=id||'frame'
    gl=context(canvas)
    runtime.backend=backend(gl)
    runtime.resources={before:resourceCounts(gl)}
    renderer=makePassRenderer(canvas,plan,{lighting:scene.lighting,loaded})
    renderer.time=time
    if(plan.poses) stage='animation'
    runtime.stats=trace(()=>renderer.draw(camera))
    stage='render'
    const probe=timer(renderer)
    probe.sample(camera,false)
    for(let i=0;i<samples;i++) probe.sample(camera,true)
    runtime.timing=await probe.finish()
    const {gpu_ms,timerExtension,disjoint}=runtime.timing
    runtime.timing.gpu_status=gpu_ms?'measured':!timerExtension?'unavailable':disjoint?'disjoint':'incomplete'
    renderer.post?.reset()
    renderer.draw(camera)
    images['color.png']=canvas.toDataURL()
    const sources=[]
    for(const [pass,{p,list}] of renderer.passes.entries()) {
      for(const [index,l] of (list.rig?.lights??[]).entries()) {
        const {type,position,target,color,intensity}=l
        runtime.lights.push({pass,index,type,position,target,color,intensity})
      }
      for(const s of list.inspectShadows()) {
        const record={pass,light:s.index,size:s.size,clip:Array.from(s.clip)}
        if(enabled('shadows')) {
          record.file='shadow-'+runtime.shadows.length+'.png'
          sources.push({record,bind:s.bind,depth:true})
        }
        runtime.shadows.push(record)
      }
      for(const d of list.draws) {
        const raw=p.draws[d.index],m=matrix(d.model),{lo,hi}=d.renderer.positionBounds()
        const corners=Array.from({length:8},(_,i)=>xyz(point(m,lo.map((x,k)=>i&(1<<k)?hi[k]:x))))
        const bounds={lo:lo.map((_,i)=>Math.min(...corners.map(p=>p[i]))),hi:hi.map((_,i)=>Math.max(...corners.map(p=>p[i])))}
        const {base_color,opacity,blend,alpha_test}=d.state
        runtime.draws.push({pass,index:d.index,id:raw.id,code:d.code,clip_space:p.clip_space,bounds,
          base_color,opacity,blend,alpha_test,buffer_bytes:d.renderer.bufferBytes,cast_shadow:d.cast_shadow,
          receive_shadow:d.receive_shadow,material:raw.material?.type??(raw.shader?'custom':raw.unlit?'unlit':'standard')})
        for(const {slot,target,bind} of d.renderer.inspectMaps()) {
          const record={pass,index:d.index,id:raw.id,slot,target}
          if(enabled('textures')&&target==='2d'&&(!id||raw.id===id)&&sources.length<64) {
            record.file='texture-'+runtime.maps.length+'.png'
            sources.push({record,bind,depth:false})
          }
          runtime.maps.push(record)
        }
      }
    }
    const sheet=helpers.length?overlay(camera):null
    const selectedCodes=new Set(runtime.draws.filter(d=>d.pass===plan.passes.length-1&&d.id===id).map(d=>d.code))
    const isolated=document.createElement('canvas')
    isolated.width=selectedCodes.size?width:1
    isolated.height=selectedCodes.size?height:1
    const mask=isolated.getContext('2d')
    if(selectedCodes.size) mask.drawImage(canvas,0,0)
    runtime.resources.live=resourceCounts(gl)
    renderer.draw(camera,true)
    images['id.png']=canvas.toDataURL()
    const rgba=new Uint8Array(width*height*4),counts=new Map()
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
    const pixels=selectedCodes.size?mask.getImageData(0,0,width,height):null
    for(let i=0;i<rgba.length;i+=4) {
      const code=(rgba[i]<<16)|(rgba[i+1]<<8)|rgba[i+2]
      if(pixels && !selectedCodes.has(code)) {
        const x=i/4%width,y=height-1-Math.floor(i/4/width)
        pixels.data[(y*width+x)*4+3]=0
      }
      counts.set(code,(counts.get(code)??0)+1)
    }
    if(pixels) {
      mask.putImageData(pixels,0,0)
      images['isolated.png']=isolated.toDataURL()
    }
    for(const d of runtime.draws) d.visible_pixels=d.pass===plan.passes.length-1?counts.get(d.code)??0:null
    if(sheet) {
      thumbnails(sheet,sources)
      images['helpers.png']=sheet.toDataURL()
    }
    return {runtime,images,diagnostics:[]}
  } catch(error) {
    const shader=/shader|compile|link|ERROR: \d+:/i.test(error.message)
    const hint=shader?'Check the GLSL source and declared uniforms.':stage==='animation'?
      'Rebuild the pose tracks and check the joint indices.':'Check the draw state, texture bindings and WebGL2 limits.'
    return fail(shader?'shader':stage,error.object||object,hint+' '+error.message)
  } finally {
    renderer?.dispose()
    if(runtime.resources) runtime.resources.after=resourceCounts(gl)
  }
}
