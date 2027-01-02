import { context, drawsFor, hex, makeRenderer, poses, programFor, readPixels, rgb } from './world.js'
import { createResources } from './resources.js'
import { makeRenderTarget } from './targets.js'

const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const unit = v => v.map(x=>x/Math.hypot(...v))
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const transform = (m,[x,y,z,w=1]) => [0,1,2,3].map(k=>m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12]*w)
const codeAt = (p,i) => (p[i]<<16)|(p[i+1]<<8)|p[i+2]

// Test the actual mesh against the requested view. The report's frustum field
// describes the authored camera, which can have a different pose or aspect.
function clipping(mesh, model, camera) {
  let all=63, any=0
  for (let i=0;i<mesh.vertices.length;i+=6) {
    const p=transform(model,mesh.vertices.subarray(i,i+3))
    const [x,y,z,w]=transform(camera.projection,transform(camera.view,p))
    const mask=(x < -w) | ((x>w)<<1) | ((y < -w)<<2) | ((y>w)<<3) | ((z < -w)<<4) | ((z>w)<<5)
    all &= mask
    any |= mask
  }
  return all ? 'outside' : any ? 'crossing' : 'inside'
}

function coverage(canvas,world,draws,camera,pixels,target) {
  const {width,height}=canvas
  const renderer=makeRenderer(canvas,{...world,fast:false},[target])
  let solo
  try {
    renderer.draw(camera,true,true)
    solo=readPixels(renderer.gl)
    if (renderer.gl.isContextLost() || renderer.gl.getError() !== renderer.gl.NO_ERROR) {
      throw Error('Isolated visibility pass failed for '+target.id)
    }
  } finally { renderer.dispose() }
  const blocked=new Map()
  let projected=0, visible=0
  let left=width, right=0, top=height, bottom=0
  for (let i=0;i<solo.length;i+=4) {
    if (!codeAt(solo,i)) continue
    projected++
    const x=i/4%width, y=height-1-Math.floor(i/4/width)
    left=Math.min(left,x)
    right=Math.max(right,x+1)
    top=Math.min(top,y)
    bottom=Math.max(bottom,y+1)
    const code=codeAt(pixels,i)
    if (code===target.code) visible++
    else if (code) blocked.set(code,(blocked.get(code)??0)+1)
  }
  const frustum=clipping(world.geometry.get(target.shape),target.matrix,camera)
  const status=!projected ? (frustum==='outside' ? 'offscreen' : 'no_samples') :
    !visible ? 'occluded' : visible<projected ? 'partial' :
    frustum==='crossing' ? 'clipped' : 'visible'
  const distance=Math.hypot(...camera.eye.map((v,i)=>v-target.matrix[12+i]))
  return {
    id:target.id, status, frustum, camera_distance_m:distance,
    screen_bounds_px:projected ? {left,top,right,bottom} : null,
    visible_pixels:visible, projected_pixels:projected,
    viewport_coverage:visible/(width*height),
    visible_fraction:projected ? visible/projected : null,
    blockers:draws.filter(d=>blocked.has(d.code)).map(d=>({id:d.id,pixels:blocked.get(d.code)}))
      .sort((a,b)=>b.pixels-a.pixels)
  }
}

// Orthographic projection fitted to all corners in light space. The nearest
// depth is at the end of the axis that points toward the directional source.
function lightMatrix(scene) {
  const n=scene.lighting.toward_light
  const z=unit(n.map(v=>-v))
  const x=unit(cross(Math.abs(z[1])>.95?[1,0,0]:[0,1,0],z))
  const axes=[x,cross(z,x),z]
  const lo=[Infinity,Infinity,Infinity], hi=lo.map(v=>-v)
  for (const {bounds:b,shape} of scene.objects) {
    if (!b || shape==='group') continue
    for (let i=0;i<8;i++) {
      const p=[0,1,2].map(k=>(i&(1<<k)?b.max:b.min)[k])
      for (let k=0;k<3;k++) {
        const v=dot(axes[k],p)
        lo[k]=Math.min(lo[k],v)
        hi[k]=Math.max(hi[k],v)
      }
    }
  }
  const m=new Float32Array(16)
  m[15]=1
  for (let k=0;k<3;k++) {
    const s=1.98/Math.max(hi[k]-lo[k],.001)
    for (let j=0;j<3;j++) m[j*4+k]=axes[k][j]*s
    m[12+k]=-(hi[k]+lo[k])*s/2
  }
  return m
}

const vertexShader=`
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
uniform mat4 projection, view, model, previousProjection, previousView, previousModel, light;
uniform bool baking;
out vec3 worldNormal, lightPosition;
out vec4 prev;
out float distanceZ;
void main() {
  vec4 p = vec4(position,1.);
  vec4 pos = model*p;
  lightPosition = (light*pos).xyz;
  gl_Position = baking ? vec4(lightPosition,1.) : projection*view*model*p;
  worldNormal = transpose(inverse(mat3(model)))*normal;
  distanceZ = -(view*pos).z;
  prev = previousProjection*previousView*previousModel*p;
}`

const fragmentShader=`
precision highp float;
precision highp int;
in vec3 worldNormal, lightPosition;
in vec4 prev;
in float distanceZ;
uniform highp sampler2D shadowDepth;
uniform vec2 viewport, planes;
uniform vec3 materialCode;
uniform int mode;
uniform bool valid, unlit;
out vec4 pixel;
vec3 pack24(int v) {
  return vec3(v>>16,(v>>8)&255,v&255)/255.;
}
void main() {
  if (mode==0) {
    float d=clamp((distanceZ-planes.x)/(planes.y-planes.x),0.,1.);
    pixel=vec4(pack24(1+int(round(d*16777214.))),1.);
  } else if (mode==1) {
    pixel=vec4(normalize(worldNormal)*.5+.5,1.);
  } else if (mode==2) {
    pixel=vec4(materialCode,1.);
  } else if (mode==3) {
    vec3 q=lightPosition*.5+.5;
    // Extrapolate the receiver plane to each shadow texel center. A constant
    // screen-space bias fails when light texels are wider than screen pixels.
    vec3 dx=dFdx(q), dy=dFdy(q);
    float det=dx.x*dy.y-dy.x*dx.y;
    vec2 gradient=abs(det)<1.e-14 ? vec2(0.) :
      vec2(dx.z*dy.y-dy.z*dx.y,dx.x*dy.z-dy.x*dx.z)/det;
    float blocked=0.;
    for (int y=-1;y<=1;y++) for (int x=-1;x<=1;x++) {
      vec2 uv=(floor(q.xy*1024.)+.5+vec2(x,y))/1024.;
      float depth=texture(shadowDepth,uv).r;
      blocked+=float(q.z+dot(gradient,uv-q.xy)-.0005>depth);
    }
    pixel=vec4(vec3(unlit ? 0. : blocked/9.),1.);
  } else {
    vec2 delta=(gl_FragCoord.xy/viewport-(prev.xy/prev.w*.5+.5))*vec2(1.,-1.);
    ivec2 q=ivec2(round(clamp(delta,-1.,1.)*2047.))+2048;
    pixel=vec4(valid && prev.w>0. ? pack24((q.x<<12)|q.y) : vec3(0.),1.);
  }
}`

function buffers(gl,scope,geometry) {
  const result=new Map()
  for (const [name,mesh] of geometry) {
    const vao=scope.vertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER,scope.buffer())
    gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices,gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,scope.buffer())
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW)
    for (const i of [0,1]) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12)
    }
    result.set(name,{vao,count:mesh.indices.length})
  }
  return result
}

const modes=['depth','normal','material','shadow','motion']
function auxiliary(canvas,world,draws,camera,opts,images,meta) {
  const gl=context(canvas)
  const {width,height}=canvas
  const {near,far}=world.scene.camera
  const owners=createResources(gl,scope=>{
    const program=programFor(gl,{vertexShader,fragmentShader},scope)
    return {program,meshes:buffers(gl,scope,world.geometry)}
  })
  let shadow, previous
  try {
    const {program,meshes}=owners.current
    const u=name=>gl.getUniformLocation(program,name)
    const matrix=(name,m)=>gl.uniformMatrix4fv(u(name),false,m)
    gl.viewport(0,0,width,height)
    gl.useProgram(program)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.depthFunc(gl.LEQUAL)
    gl.clearColor(0,0,0,1)
    matrix('view',camera.view)
    matrix('projection',camera.projection)
    gl.uniform2f(u('planes'),near,far)
    gl.uniform2f(u('viewport'),width,height)

    const prior=new Map()
    if (opts.passes.includes('motion')) {
      const {previousTime=0, previousPose=opts.pose}=opts
      previous=world.sample?.(previousTime) ?? world
      const before=previous.camera(width/height,poses[previousPose])
      for (const d of drawsFor(previous.scene)) prior.set(d.id,d)
      matrix('previousView',before.view)
      matrix('previousProjection',before.projection)
      meta.motion={previous_time_s:previousTime,previous_pose:previousPose,
        previous_view:[...before.view],previous_projection:[...before.projection],
        time_s:meta.time_s,pose:meta.pose,encoding:'rgb24_signed_xy12_viewport'}
    }
    const materials=new Map()
    function submit(mode) {
      gl.uniform1i(u('mode'),mode)
      for (const d of draws) {
        const {vao,count}=meshes.get(d.shape)
        gl.bindVertexArray(vao)
        matrix('model',d.matrix)
        if (mode===2) {
          const material=d.unlit?'unlit':'diffuse'
          const color=hex(d.color.reduce((v,c)=>v*256+Math.round(c*255),0))
          const key=material+color
          if (!materials.has(key)) materials.set(key,{code:hex(materials.size+1),material,color})
          gl.uniform3fv(u('materialCode'),rgb(parseInt(materials.get(key).code.slice(1),16)))
        } else if (mode===3) gl.uniform1i(u('unlit'),d.unlit)
        else if (mode===4) {
          const old=prior.get(d.id)
          gl.uniform1i(u('valid'),old?.shape===d.shape)
          matrix('previousModel',old?.matrix??d.matrix)
        }
        gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_SHORT,0)
      }
    }
    if (opts.passes.includes('shadow')) {
      const light=world.scene.lighting
      const enabled=!!(draws.length && light.directional>0 && Math.hypot(...light.toward_light)>0)
      meta.shadow={source:'directional_occlusion',enabled,resolution:1024,taps:9}
      if (enabled) {
        shadow=makeRenderTarget(gl,{width:1024,height:1024,colors:0})
        matrix('light',lightMatrix(world.scene))
        gl.uniform1i(u('baking'),true)
        shadow.pass({clear:{depth:1}},()=>submit(0))
        gl.uniform1i(u('baking'),false)
        shadow.bind(0,'depth')
      }
    }
    for (const pass of opts.passes) {
      if (!modes.includes(pass)) continue
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      if (pass!=='shadow'||shadow) submit(modes.indexOf(pass))
      if (gl.isContextLost()||gl.getError()!==gl.NO_ERROR) throw Error('Debug pass failed for '+pass)
      images[pass]=canvas.toDataURL()
    }
    if (opts.passes.includes('material')) meta.materials=[...materials.values()]
  } finally {
    gl.bindVertexArray(null)
    gl.useProgram(null)
    shadow?.dispose()
    if (previous && previous!==world) previous.dispose()
    owners.dispose()
  }
}

export function examine(canvas,world,draws,camera,pixels,opts,images,meta) {
  const {width,height,id}=opts
  if (canvas.width!==width) canvas.width=width
  if (canvas.height!==height) canvas.height=height
  const unsupported=world.scene.objects.filter(o=>o.shape!=='group' &&
    (!['diffuse','unlit'].includes(o.material) || !['box','sphere','plane'].includes(o.shape)))
  if (unsupported.length) {
    for (const o of unsupported) meta.diagnostics.push({code:'visibility.unsupported',object:o.id,
      hint:'Use opaque diffuse or unlit box, plane or sphere meshes for pixel diagnostics.'})
    return
  }
  if (opts.targets) {
    // Batch assertions share the ID buffer. Coverage needs no solo draw.
    meta.visibilities = opts.targets.map(name => {
      const target = draws.find(d => d.id === name)
      if (!target) throw Error('Missing mesh in sampled frame: '+name)
      return coverage(canvas,world,draws,camera,pixels,target)
    })
  }
  if (id!==undefined) {
    const target=draws.find(d=>d.id===id)
    if (!target) meta.diagnostics.push({code:'node.not_found',object:id,hint:'Choose an existing mesh ID.'})
    else {
      meta.visibility={...coverage(canvas,world,draws,camera,pixels,target),
        viewport:meta.viewport,pose:meta.pose,time_s:meta.time_s,timeline:meta.timeline}
      meta.inspected={...world.scene.objects.find(o=>o.id===id),frustum:meta.visibility.frustum,
        visibility:meta.visibility.status}
    }
  }
  if (opts.passes.some(p=>modes.includes(p))) auxiliary(canvas,world,draws,camera,opts,images,meta)
}
