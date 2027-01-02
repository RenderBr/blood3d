import { context, programFor, rgb } from './world.js'
import { createResources, resourceCounts } from './resources.js'

// Instance attributes hold world-space positions. Strip corners expand in CSS
// pixels after projection. Four columns let the caps keep the endpoint depth.
const drawingShaders = {
  vertexShader:`
precision highp float;
precision highp int;
in vec2 corner;
in vec3 startPoint, endPoint;
in float prefix;
uniform mat4 clipFromWorld;
uniform vec2 viewport, size, rotation;
uniform int kind;
uniform uint first;
uniform bool ids;
uniform vec3 color;
out vec2 local;
flat out float span, distanceAtStart;
flat out vec3 tint;
void main() {
  uint id = first + (kind == 2 ? 0u : uint(gl_InstanceID));
  uint code = id * 0x9e3779u;
  tint = ids ? vec3((uvec3(code) >> uvec3(16,8,0)) & 255u) / 255. : color;
  vec4 a = clipFromWorld * vec4(startPoint,1.);
  distanceAtStart = prefix;
  span = 0.;
  if (kind < 2) {
    local = vec2(corner.x * 2. - 1.,corner.y);
    mat2 turn = mat2(rotation.x,rotation.y,-rotation.y,rotation.x);
    a.xy += (turn * (local * size)) * a.w / viewport;
    gl_Position = a;
    return;
  }
  vec4 b = clipFromWorld * vec4(endPoint,1.);
  float da = a.w+a.z, db = b.w+b.z;
  if (max(da,db) < 0.) {
    gl_Position = vec4(0.,0.,-2.,1.);
    return;
  }
  if (da < 0.) a = mix(a,b,da/(da-db));
  if (db < 0.) b = mix(b,a,db/(db-da));
  vec3 p = a.xyz / a.w, q = b.xyz / b.w;
  vec2 delta = (q.xy-p.xy) * viewport * .5;
  span = length(delta);
  vec2 axis = span > 0. ? delta/span : vec2(1.,0.);
  float radius = .5*size.x;
  float cap = corner.x == 0. ? -radius : corner.x == 3. ? radius : 0.;
  vec3 base = corner.x < 2. ? p : q;
  local = vec2((corner.x < 2. ? 0. : span)+cap,corner.y*radius);
  vec2 offset = axis*cap + vec2(-axis.y,axis.x)*local.y;
  gl_Position = vec4(base.xy + offset * 2. / viewport,base.z,1.);
}`,
  fragmentShader:`
precision highp float;
precision highp int;
uniform int kind;
uniform vec2 size;
uniform vec3 pattern;
in vec2 local;
flat in float span, distanceAtStart;
flat in vec3 tint;
out vec4 pixel;
void main() {
  if (kind == 0 && dot(local,local) > 1.) discard;
  if (kind >= 2) {
    float along = clamp(local.x,0.,span);
    vec2 radial = local - vec2(along,0.);
    if (dot(radial,radial) > .25*size.x*size.x) discard;
    if (pattern.x > 0. && mod(distanceAtStart+along+pattern.z,pattern.x+pattern.y) >= pattern.x) discard;
  }
  pixel = vec4(tint,1.);
}`
}

function drawingPlan(drawing) {
  if (!Array.isArray(drawing?.marks)) throw Error('Drawing needs marks')
  let first = 1
  const finite = n => Number.isFinite(n) && Number.isFinite(Math.fround(n))
  return drawing.marks.map(({kind,positions,color=0xffffff,width=2,height=0,angle=0,dash=0,gap=0,phase=0},mark) => {
    const type = ['points','sprite','line','segments'].indexOf(kind)
    const fail = reason => { throw Error('Drawing mark '+mark+' '+reason) }
    if (type < 0) fail('has an unknown kind')
    if ((!Array.isArray(positions) && !ArrayBuffer.isView(positions)) || !positions.length ||
        positions.length%3 || type===2 && positions.length<6 || type===3 && positions.length%6) {
      fail('needs XYZ positions, with pairs for segments')
    }
    const p = new Float32Array(positions)
    if (!p.every(Number.isFinite) || !positions.every(finite)) fail('has invalid coordinates')
    if (![width,height,angle,dash,gap,phase].every(finite) || !Number.isInteger(color) ||
        color<0 || color>0xffffff || width<=0 || height<0 || (type!==1 && (height || angle))) fail('has invalid style')
    if (dash<0 || gap<0 || !finite(dash+gap) || (dash===0)!==(gap===0) ||
        (!dash && phase) || type<2 && dash) fail('needs matching dash and gap lengths for strokes only')
    const count = type===3 ? p.length/6 : p.length/3 - Number(type===2)
    const item = {mark,type,p,first,count,color:rgb(color),width,height:height||width,angle,dash,gap,phase}
    first += type===2 ? 1 : count
    if (first>0x1000000) fail('exceeds the RGB24 picking limit')
    return item
  })
}

// Carry dash phase through corners. Only dashed strips need this projection
// pass, and only when the camera or CSS viewport changes.
function drawingPrefixes(p,m,w,h,out) {
  let length=0, ax,ay,aw,ad
  for (let i=0;i<p.length;i+=3) {
    const x=p[i],y=p[i+1],z=p[i+2]
    const bx=m[0]*x+m[4]*y+m[8]*z+m[12], by=m[1]*x+m[5]*y+m[9]*z+m[13]
    const bw=m[3]*x+m[7]*y+m[11]*z+m[15], bd=m[2]*x+m[6]*y+m[10]*z+m[14]+bw
    if (i) {
      out[i/3-1]=length
      if (Math.max(ad,bd)>=0) {
        const t = ad<0 || bd<0 ? ad/(ad-bd) : 0
        const cx=ax+t*(bx-ax), cy=ay+t*(by-ay), cw=aw+t*(bw-aw)
        const x0=ad<0 ? cx/cw : ax/aw, y0=ad<0 ? cy/cw : ay/aw
        const x1=bd<0 ? cx/cw : bx/bw, y1=bd<0 ? cy/cw : by/bw
        length += .5*Math.hypot((x1-x0)*w,(y1-y0)*h)
      }
    }
    ax=bx; ay=by; aw=bw; ad=bd
  }
}

export function makeDrawingRenderer(canvas,drawing,{lighting}={}) {
  const plan = drawingPlan(drawing)
  const gl = context(canvas)
  const background = rgb(lighting?.background ?? 0x151728)
  let lastCamera, lastIds
  const resources = createResources(gl,scope=>{
    const program = programFor(gl,drawingShaders,scope)
    const loc = name => gl.getUniformLocation(program,name)
    const matrix=loc('clipFromWorld'), viewport=loc('viewport'), ids=loc('ids')
    const prefixIndex=gl.getAttribLocation(program,'prefix')
    const kind=loc('kind'), first=loc('first'), tint=loc('color'), size=loc('size')
    const rotation=loc('rotation'), pattern=loc('pattern')
    function buffer(data,dynamic=false) {
      const b=scope.buffer()
      gl.bindBuffer(gl.ARRAY_BUFFER,b)
      gl.bufferData(gl.ARRAY_BUFFER,data,dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW)
      return b
    }
    function bind(name,b,n,stride=0,offset=0,divisor=1) {
      const i=gl.getAttribLocation(program,name)
      gl.bindBuffer(gl.ARRAY_BUFFER,b)
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i,n,gl.FLOAT,false,stride*4,offset*4)
      gl.vertexAttribDivisor(i,divisor)
    }
    const corners = buffer(new Float32Array([0,-1,0,1, 1,-1,1,1, 2,-1,2,1, 3,-1,3,1]))
    const batches = plan.map(mark=>{
      const vao=scope.vertexArray()
      gl.bindVertexArray(vao)
      bind('corner',corners,2,0,0,0)
      const xyz=buffer(mark.p)
      const step=mark.type===3 ? 6 : 3
      bind('startPoint',xyz,3,step)
      bind('endPoint',xyz,3,step,mark.type>=2 ? 3 : 0)
      let prefixes, distances
      if (mark.type===2 && mark.dash) {
        prefixes=new Float32Array(mark.count)
        distances=buffer(prefixes.byteLength,true)
        bind('prefix',distances,1)
      }
      return {...mark,vao,prefixes,distances}
    })
    gl.bindVertexArray(null)
    scope.onDispose(()=>{
      if (gl.getParameter(gl.CURRENT_PROGRAM)===program) gl.useProgram(null)
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING)
      if (batches.some(b=>b.vao===vao)) gl.bindVertexArray(null)
    })
    const m=new Float32Array(16)
    let width, height
    function render(camera,showIds) {
      const w=canvas.clientWidth || canvas.width, h=canvas.clientHeight || canvas.height
      let changed=w!==width || h!==height
      width=w; height=h
      const p=camera.projection, v=camera.view
      for (let i=0;i<16;i++) {
        const row=i%4, col=i-row
        const value=Math.fround(p[row]*v[col]+p[row+4]*v[col+1]+p[row+8]*v[col+2]+p[row+12]*v[col+3])
        changed ||= m[i]!==value
        m[i]=value
      }
      gl.viewport(0,0,canvas.width,canvas.height)
      gl.clearColor(...(showIds?[0,0,0]:background),1)
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      gl.uniformMatrix4fv(matrix,false,m)
      gl.uniform2f(viewport,w,h)
      gl.uniform1i(ids,showIds)
      gl.vertexAttrib1f(prefixIndex,0)
      for (const b of batches) {
        gl.bindVertexArray(b.vao)
        if (changed && b.prefixes) {
          drawingPrefixes(b.p,m,w,h,b.prefixes)
          gl.bindBuffer(gl.ARRAY_BUFFER,b.distances)
          gl.bufferSubData(gl.ARRAY_BUFFER,0,b.prefixes)
        }
        gl.uniform1i(kind,b.type)
        gl.uniform1ui(first,b.first)
        gl.uniform3fv(tint,b.color)
        gl.uniform2f(size,b.width,b.height)
        gl.uniform2f(rotation,Math.cos(b.angle),Math.sin(b.angle))
        gl.uniform3f(pattern,b.dash,b.gap,b.phase)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,b.type>=2 ? 8 : 4,b.count)
      }
    }
    return {
      activate() {
        gl.disable(gl.DITHER); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE)
        gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL)
        gl.useProgram(program)
      },
      render,
      redraw() { if (lastCamera) renderer.draw(lastCamera,lastIds) }
    }
  })
  // Invert the same odd RGB multiplier as drawsFor, modulo 2^24.
  let inverse=1
  for(let i=0;i<5;i++) inverse=Math.imul(inverse,2-Math.imul(inverse,0x9e3779))
  const renderer = {
    gl,
    get state() { return resources.state },
    get error() { return resources.error },
    get resources() { return resourceCounts(gl) },
    pick(code) {
      if (!Number.isInteger(code) || code<=0 || code>0xffffff) return null
      const id=Math.imul(code,inverse)&0xffffff
      for (const b of plan) {
        const index=id-b.first
        if (index>=0 && index<(b.type===2 ? 1 : b.count)) return {mark:b.mark,index}
      }
      return null
    },
    draw(camera,ids=false) {
      if (resources.state==='lost') return false
      resources.use().render(camera,ids)
      lastCamera=camera
      lastIds=ids
      return true
    },
    dispose() { lastCamera=null; resources.dispose() }
  }
  return renderer
}
