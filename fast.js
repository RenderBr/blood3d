// Color path for static primitive scenes. Flat faces are lit once on the CPU
// and merged in world space, so a whole scene of boxes and planes takes one
// draw call. Spheres are instanced caps that face the camera, tessellated for
// their size on screen. Object IDs, clipped solids, unusual projections and
// anything this file declines go through the exact path in world.js.
import { cullNear, programFor } from './world.js'

const facetStride = 16
// Slices per cap. The reference sphere has 48 slices and 24 rings.
export const levels = [8, 12, 16, 24, 32, 48, 64]
// Error budget in pixels for a cap outline, about half the gap at an edge.
export const outlineError = .1
// A subpixel error on many silhouettes can add up to a visible change.
// Limit the estimated outline band (perimeter × radial error) to 0.4%
// of the viewport. This is a selection heuristic, not an image guarantee.
const outlineCoverage = .004
const maxVertices = 4e6

const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2]

// Faces are grouped by the axis they point along, then sorted by position on
// that axis. The ones facing the camera are then the tail of the bucket, with
// the nearest plane first for early depth rejection. Coplanar front faces
// share a bucket and keep their source order, which preserves depth ties.
const directions = [
  {axis:2,sign:1}, {axis:0,sign:1}, {axis:0,sign:-1}, {axis:2,sign:-1},
  null, {axis:1,sign:1}, {axis:1,sign:-1}
]
const sloped = directions.indexOf(null)
function bucketFor(x,y,z) {
  const limit=1-1e-9
  return z>limit ? 0 : x>limit ? 1 : x<-limit ? 2 : z<-limit ? 3 : y>limit ? 5 : y<-limit ? 6 : sloped
}

// Split a flat-shaded mesh into faces that share one normal. Returns null if
// a normal varies inside a triangle or disagrees with its winding.
function facesOf({vertices:p,indices}) {
  const faces=new Map()
  for (let t=0;t<indices.length;t+=3) {
    const [i,j,k]=[indices[t]*6,indices[t+1]*6,indices[t+2]*6]
    const at=q=>[p[q],p[q+1],p[q+2]], n=at(i+3)
    if ([j,k].some(q=>at(q+3).some((x,r)=>x!==n[r]))) return null
    const o=at(i), out=cross(at(j).map((x,r)=>x-o[r]),at(k).map((x,r)=>x-o[r]))
    if (!(dot(out,n)>(1-1e-6)*Math.hypot(...out)*Math.hypot(...n))) return null
    const key=n.join()
    if (!faces.has(key)) faces.set(key,{normal:n,corners:new Set(),triangles:[]})
    const face=faces.get(key)
    for (let q=0;q<3;q++) face.corners.add(indices[t+q])
    face.triangles.push(indices[t],indices[t+1],indices[t+2])
  }
  return [...faces.values()].map(f=>({...f,corners:[...f.corners]}))
}

export function compileFast(world, draws) {
  if (world.surface || world.fast === false || world.cullFaces === false || !draws.length) return null
  const light = world.scene.lighting
  let vertices=0, spheres=0, triangles=0
  // Preserve the original cap orientation. Any rotation, reflection, shear
  // or unequal scaling selects the full ellipsoid transform for the batch.
  let roundOnly=true
  const shapes=new Map()
  for (const {shape,matrix:m} of draws) {
    for (let i=0;i<16;i++) if (!Number.isFinite(m[i])) return null
    if (m[3] || m[7] || m[11] || m[15]!==1) return null
    if (shape==='sphere') {
      spheres++
      if (m[0]<=0 || m[0]!==m[5] || m[0]!==m[10] || m[1] || m[2] || m[4] || m[6] || m[8] || m[9]) roundOnly=false
      continue
    }
    if (shape!=='box' && shape!=='plane') return null
    if (!shapes.has(shape)) {
      const mesh=world.geometry.get(shape), faces=facesOf(mesh)
      if (!faces) return null
      shapes.set(shape,{mesh,faces})
    }
    const {mesh}=shapes.get(shape)
    vertices+=mesh.vertices.length/6
    // Planes show both sides. Give each side its own winding.
    triangles+=mesh.indices.length/3*(shape==='plane' ? 2 : 1)
  }
  if (vertices > maxVertices) return null

  const data=new ArrayBuffer(vertices*facetStride)
  const xyz=new Float32Array(data), source=new Uint32Array(data)
  const color=new Uint8Array(4), word=new Uint32Array(color.buffer)
  color[3]=255
  // Both triangles of a quad always have the same sort key and visibility
  // threshold. Keep them together and sort once per face. Unusual meshes
  // can still fall back to sorting individual triangles.
  const group=[...shapes.values()].every(({faces})=>faces.every(f=>f.triangles.length===6)) ? 2 : 1
  const groups=triangles/group, step=group*3
  const corners=new Uint32Array(triangles*3), limits=new Float64Array(groups)
  const buckets=new Uint8Array(groups), sizes=new Uint32Array(directions.length)
  // A center and radius replace twelve floats for ordinary spheres.
  const sphereStride=roundOnly ? 20 : 52
  const instances=new ArrayBuffer(spheres*sphereStride)
  const instanceFloats=new Float32Array(instances), instanceBytes=new Uint8Array(instances)
  const balls=new Float64Array(spheres*4)
  const solids=[]
  const {ambient,directional,toward_light:[lx,ly,lz]}=light
  let v=0, s=0, t=0
  for (const d of draws) {
    const m=d.matrix
    if (d.shape==='sphere') {
      const paint=(s+1)*sphereStride-4
      for (let i=0;i<3;i++) instanceBytes[paint+i]=Math.round(d.color[i]*255)
      instanceBytes[paint+3]=d.unlit ? 255 : 0
      if (roundOnly) {
        const f=s*5, b=s*4
        instanceFloats[f]=balls[b]=m[12]
        instanceFloats[f+1]=balls[b+1]=m[13]
        instanceFloats[f+2]=balls[b+2]=m[14]
        instanceFloats[f+3]=balls[b+3]=m[0]
        s++
        continue
      }
    }
    const m0=m[0],m1=m[1],m2=m[2],m4=m[4],m5=m[5],m6=m[6],m8=m[8],m9=m[9],m10=m[10]
    // Cofactors transform normals. They equal det * inverse transpose.
    const ax=m5*m10-m6*m9, ay=m6*m8-m4*m10, az=m4*m9-m5*m8
    const bx=m9*m2-m10*m1, by=m10*m0-m8*m2, bz=m8*m1-m9*m0
    const cx=m1*m6-m2*m5, cy=m2*m4-m0*m6, cz=m0*m5-m1*m4
    const det=m0*ax+m1*ay+m2*az
    const la=Math.sqrt(m0*m0+m1*m1+m2*m2), lb=Math.sqrt(m4*m4+m5*m5+m6*m6), lc=Math.sqrt(m8*m8+m9*m9+m10*m10)
    // Near-singular transforms have no usable normal. Leave them alone.
    if (!(Math.abs(det) > 1e-6*la*lb*lc)) return null
    const sign=det<0 ? -1 : 1
    if (d.shape==='sphere') {
      // A sphere is symmetric, so undo a reflection by negating one axis.
      instanceFloats.set([m0*sign,m1*sign,m2*sign,m4,m5,m6,m8,m9,m10,m[12],m[13],m[14]],s*13)
      // The Frobenius norm bounds the longest semi-axis of a sheared
      // ellipsoid. Orthogonal axes give it exactly.
      const square=la*la+lb*lb+lc*lc
      const sheared=Math.abs(m0*m4+m1*m5+m2*m6)+Math.abs(m4*m8+m5*m9+m6*m10)+Math.abs(m0*m8+m1*m9+m2*m10) > 1e-5*square
      balls.set([m[12],m[13],m[14],sheared ? Math.sqrt(square) : Math.max(la,lb,lc)],s*4)
      s++
      continue
    }
    const {mesh:{vertices:p},faces}=shapes.get(d.shape), base=v
    for (let i=0;i<p.length;i+=6,v++) {
      const x=p[i], y=p[i+1], z=p[i+2], q=v*4
      xyz[q]=m0*x+m4*y+m8*z+m[12]
      xyz[q+1]=m1*x+m5*y+m9*z+m[13]
      xyz[q+2]=m2*x+m6*y+m10*z+m[14]
    }
    for (const {normal:[x,y,z],corners:used,triangles:list} of faces) {
      let nx=sign*(ax*x+bx*y+cx*z), ny=sign*(ay*x+by*y+cy*z), nz=sign*(az*x+bz*y+cz*z)
      const length=Math.sqrt(nx*nx+ny*ny+nz*nz)
      nx/=length; ny/=length; nz/=length
      const gain=d.unlit ? 1 : Math.pow(ambient+directional*Math.max(0,nx*lx+ny*ly+nz*lz),1/2.2)
      for (let r=0;r<3;r++) color[r]=Math.round(Math.min(1,d.color[r]*gain)*255)
      for (const i of used) source[(base+i)*4+3]=word[0]
      for (let side=1;side>=(d.shape==='plane' ? -1 : 1);side-=2) {
        const bucket=bucketFor(side*nx,side*ny,side*nz), axis=directions[bucket]
        let limit=0
        if (axis) {
          limit=Infinity
          for (const i of used) limit=Math.min(limit,axis.sign*xyz[(base+i)*4+axis.axis])
        }
        // A reflection reverses winding, and so does the back of a plane.
        const j=side*sign>0 ? 1 : 2
        for (let i=0;i<list.length;i+=step,t++) {
          for (let k=0;k<step;k+=3) {
            const offset=t*step+k
            corners[offset]=base+list[i+k]
            corners[offset+1]=base+list[i+k+j]
            corners[offset+2]=base+list[i+k+3-j]
          }
          limits[t]=limit
          buckets[t]=bucket
          sizes[bucket]++
        }
      }
    }
    if (d.shape==='box') {
      const x=(Math.abs(m0)+Math.abs(m4)+Math.abs(m8))/2, y=(Math.abs(m1)+Math.abs(m5)+Math.abs(m9))/2
      const z=(Math.abs(m2)+Math.abs(m6)+Math.abs(m10))/2
      solids.push(m[12]-x,m[13]-y,m[14]-z,m[12]+x,m[13]+y,m[14]+z)
    }
  }
  const indices=vertices>65535 ? new Uint32Array(triangles*3) : new Uint16Array(triangles*3)
  // Store vertices in the order the sorted faces first use them.
  const packed=new Uint32Array(vertices*4), moved=new Int32Array(vertices).fill(-1)
  const members=Array.from(sizes,n=>new Uint32Array(n)), filled=new Uint32Array(sizes.length)
  // Group positions that differ only by rounding, nearest plane first. Source
  // order breaks ties. Both normally fit in one exact integer, which sorts far
  // faster than a comparator.
  const keys=new Float64Array(groups)
  let low=0, high=0
  for (let i=0;i<groups;i++) {
    members[buckets[i]][filled[buckets[i]]++]=i
    keys[i]=-Math.round(limits[i]*16384)
    low=Math.min(low,keys[i])
    high=Math.max(high,keys[i])
  }
  const extent=(high-low+1)*groups
  function sort(list) {
    if (extent>Number.MAX_SAFE_INTEGER) return list.sort((a,b)=>keys[a]-keys[b] || a-b)
    const packedKeys=extent<=2**32 ? list : new Float64Array(list.length)
    for (let n=0;n<list.length;n++) packedKeys[n]=(keys[list[n]]-low)*groups+list[n]
    packedKeys.sort()
    for (let n=0;n<list.length;n++) list[n]=packedKeys[n]%groups
    return list
  }
  let cursor=0, placed=0
  const ranges=members.map((member,index) => {
    const first=cursor, list=directions[index] ? sort(member) : member
    const visibleBelow=new Float64Array(list.length*group)
    for (let n=0;n<list.length;n++) {
      visibleBelow[n*group]=limits[list[n]]
      if (group===2) visibleBelow[n*group+1]=limits[list[n]]
    }
    for (let n=0;n<list.length;n++) for (let q=list[n]*step, end=q+step;q<end;q++) {
      const from=corners[q]
      if (moved[from]<0) {
        for (let w=0;w<4;w++) packed[placed*4+w]=source[from*4+w]
        moved[from]=placed++
      }
      indices[cursor++]=moved[from]
    }
    return {first,count:cursor-first,...directions[index],limits:visibleBelow}
  })
  const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
  for (let i=0;i<solids.length;i+=6) for (let k=0;k<3;k++) {
    bounds[k]=Math.min(bounds[k],solids[i+k])
    bounds[k+3]=Math.max(bounds[k+3],solids[i+k+3])
  }
  return {facets:packed,indices,ranges,instances,sphereStride,roundOnly,balls,solids:Float64Array.from(solids),bounds,
    bytes:data.byteLength+indices.byteLength+instances.byteLength}
}

// Ring angles cover the visible cap. The shader scales them to the horizon.
export function cap(slices) {
  const rings=Math.ceil(slices/4), vertices=[0,1,0,1], indices=[]
  // A polygon's mean radius falls short of its corners by two thirds of the
  // gap at each edge. Match the mean outline of the 48-sided exact sphere, so
  // a moving frame lines up with the settled one.
  const mean=n=>1-(1-Math.cos(Math.PI/n))*2/3
  const inflate=mean(48)/mean(slices)
  vertices[3]=inflate
  for (let j=1;j<=rings;j++) for (let i=0;i<slices;i++) {
    const angle=2*Math.PI*i/slices, next=(i+1)%slices
    vertices.push(j/rings,Math.cos(angle),Math.sin(angle),inflate)
    const outer=1+(j-1)*slices, inner=outer-slices
    if (j===1) indices.push(0,outer+i,outer+next)
    else indices.push(inner+i,outer+i,outer+next,inner+i,outer+next,inner+next)
  }
  return {vertices:new Float32Array(vertices),indices:new Uint16Array(indices)}
}

// Radius in pixels up to which each level stays within the outline error.
const radii = levels.map(s => 4*outlineError*(s/Math.PI)**2)
export function levelFor(pixels) {
  let i=0
  while (i<levels.length-1 && radii[i]<pixels) i++
  return i
}

// The visible part of a bucket is where the eye lies in front of the plane.
function firstVisible({limits},d) {
  const limit=d+1e-4*(1+Math.abs(d))
  let low=0, high=limits.length
  while (low<high) {
    const mid=(low+high)>>1
    if (limits[mid]<limit) high=mid
    else low=mid+1
  }
  return low*3
}

function insideAny(boxes,x,y,z,pad) {
  for (let i=0;i<boxes.length;i+=6) {
    if (x>boxes[i]-pad && x<boxes[i+3]+pad && y>boxes[i+1]-pad && y<boxes[i+4]+pad &&
        z>boxes[i+2]-pad && z<boxes[i+5]+pad) return true
  }
  return false
}

// Resolve what one camera can see. Returns false if a solid might cross the
// near plane, where the two-sided API shows its inside.
export function makeSelector(plan) {
  const {balls,solids,bounds,ranges}=plan
  const count=balls.length/4
  const assigned=new Int8Array(count).fill(-1)
  const state={eye:new Float32Array(3),viewProjection:new Float32Array(16),
    spans:new Int32Array(2*directions.length),spanCount:0,assigned,dirty:0}
  state.select=function(camera,height,width) {
    const near=cullNear(camera), v=camera.view, p=camera.projection
    if (!(near>0)) return false
    // Three unit columns and a determinant of one make a rigid view, so the
    // transpose inverts it.
    for (let c=0;c<12;c+=4) if (Math.abs(v[c]*v[c]+v[c+1]*v[c+1]+v[c+2]*v[c+2]-1)>1e-4) return false
    const det=v[0]*(v[5]*v[10]-v[6]*v[9])-v[4]*(v[1]*v[10]-v[2]*v[9])+v[8]*(v[1]*v[6]-v[2]*v[5])
    if (Math.abs(det-1)>1e-4) return false
    const x=-(v[0]*v[12]+v[1]*v[13]+v[2]*v[14])
    const y=-(v[4]*v[12]+v[5]*v[13]+v[6]*v[14])
    const z=-(v[8]*v[12]+v[9]*v[13]+v[10]*v[14])
    // Distance from the eye to the farthest corner of the near plane.
    const reach=near*1.001*Math.sqrt(1+((1+Math.abs(p[8]))/p[0])**2+((1+Math.abs(p[9]))/p[5])**2)+1e-5
    if (x>bounds[0]-reach && x<bounds[3]+reach && y>bounds[1]-reach && y<bounds[4]+reach &&
        z>bounds[2]-reach && z<bounds[5]+reach && insideAny(solids,x,y,z,reach)) return false
    const half=p[5]*height/2
    let projectedRadii=0
    for (let i=0;i<count;i++) {
      const k=i*4, r=balls[k+3]
      const dx=balls[k]-x, dy=balls[k+1]-y, dz=balls[k+2]-z
      if (dx*dx+dy*dy+dz*dz <= (r+reach)*(r+reach)) return false
      const depth=-(v[2]*balls[k]+v[6]*balls[k+1]+v[10]*balls[k+2]+v[14])-r
      const pixels=depth>0 ? half*r/depth : depth+2*r<=0 ? 0 : Infinity
      projectedRadii+=pixels
      const level=levelFor(pixels)
      // Keep a level that is one step finer than needed to avoid flicker
      // and repeated uploads at a threshold.
      if (assigned[i]!==level && assigned[i]!==level+1) {
        if (assigned[i]>=0) state.dirty |= 1<<assigned[i]
        assigned[i]=level
        state.dirty |= 1<<level
      }
    }
    if (projectedRadii*2*Math.PI*outlineError > (width ?? height*p[5]/p[0])*height*outlineCoverage) return false
    const spans=state.spans
    let n=0
    for (let i=0;i<ranges.length;i++) {
      const range=ranges[i]
      if (!range.count) continue
      const end=range.first+range.count
      const start=range.first+(range.sign ?
        firstVisible(range,range.sign*(range.axis===0 ? x : range.axis===1 ? y : z)) : 0)
      if (start===end) continue
      if (n && spans[2*n-1]===start) spans[2*n-1]=end
      else { spans[2*n]=start; spans[2*n+1]=end; n++ }
    }
    state.spanCount=n
    state.eye[0]=x; state.eye[1]=y; state.eye[2]=z
    // cullNear has already established the zeros of a perspective matrix.
    const o=state.viewProjection
    for (let c=0;c<16;c+=4) {
      const w=v[c+2]
      o[c]=p[0]*v[c]+p[8]*w
      o[c+1]=p[5]*v[c+1]+p[9]*w
      o[c+2]=p[10]*w
      o[c+3]=-w
    }
    o[12]+=p[12]; o[13]+=p[13]; o[14]+=p[14]
    return true
  }
  return state
}

const facetShaders = {
  vertexShader:`precision highp float;
in vec3 position;
in vec4 paint;
uniform mat4 viewProjection;
out vec4 color;
void main() {
  color = paint;
  gl_Position = viewProjection * vec4(position, 1.);
}`,
  fragmentShader:`precision highp float;
in vec4 color;
out vec4 pixel;
void main() { pixel = color; }`
}

// point is (ring, cos, sin, inflation). Spheres need no stored normals: the
// fragment recovers the exact one from its position across the cap. Values
// constant over an instance stay smooth, because flat varyings are emulated
// with a geometry shader on Direct3D.
function sphereShaders(roundOnly) {
  const mode=roundOnly ? '#define ROUND_SPHERE\n' : ''
  return {
  vertexShader:mode+`precision highp float;
in vec4 point;
#ifdef ROUND_SPHERE
in vec4 sphere;
uniform vec3 towardLight;
out vec2 incidence;
#else
in vec3 axisX, axisY, axisZ, center;
out vec3 across, toward;
#endif
in vec4 paint;
uniform mat4 viewProjection;
uniform vec3 eye;
out vec2 disc;
out vec4 material;
void main() {
#ifdef ROUND_SPHERE
  vec3 local = (eye - sphere.xyz) / sphere.w;
#else
  vec3 cx = cross(axisY, axisZ), cy = cross(axisZ, axisX), cz = cross(axisX, axisY);
  vec3 e = eye - center;
  vec3 local = vec3(dot(cx, e), dot(cy, e), dot(cz, e)) / dot(axisX, cx);
#endif
  float d = length(local);
  vec3 w = local / d;
  float s = w.z < 0. ? -1. : 1.;
  float a = -1. / (s + w.z), b = w.x * w.y * a;
  vec3 u = vec3(1. + s * w.x * w.x * a, s * b, -s * w.x);
  vec3 v = vec3(b, s + w.y * w.y * a, -w.y);
  float angle = point.x * acos(1. / d);
  disc = point.yz * sin(angle) * point.w;
  vec3 side = u * disc.x + v * disc.y;
  material = paint;
  vec3 p = side + w * cos(angle) * point.w;
#ifdef ROUND_SPHERE
  // For a sphere the normal basis is orthonormal. Interpolate its dot
  // products with the light instead of two world-space vectors.
  incidence = vec2(dot(side, towardLight), dot(w, towardLight));
  gl_Position = viewProjection * vec4(sphere.w * p + sphere.xyz, 1.);
#else
  mat3 cofactor = mat3(cx, cy, cz);
  // Normalizing by the facing direction keeps tiny spheres in range.
  float unit = 1. / length(cofactor * w);
  across = cofactor * side * unit;
  toward = cofactor * w * unit;
  gl_Position = viewProjection * vec4(mat3(axisX, axisY, axisZ) * p + center, 1.);
#endif
}`,
  fragmentShader:mode+`precision highp float;
#ifdef ROUND_SPHERE
in vec2 incidence;
#else
in vec3 across, toward;
uniform vec3 towardLight;
#endif
in vec2 disc;
in vec4 material;
uniform vec2 intensity;
out vec4 pixel;
void main() {
  float r2 = dot(disc, disc);
  float z = sqrt(max(0., 1. - r2));
#ifdef ROUND_SPHERE
  // Inflation can push the interpolated disc just beyond its horizon.
  float cosine = (incidence.x + incidence.y * z) * inversesqrt(max(1., r2));
#else
  float cosine = dot(normalize(across + toward * z), towardLight);
#endif
  float light = intensity.x + intensity.y * max(0., cosine);
  pixel = vec4(material.rgb * (material.a > .5 ? 1. : pow(light, 1./2.2)), 1.);
}`
  }
}

export function makeFast(gl, world, draws, scope) {
  const plan=compileFast(world,draws)
  if (!plan) return null
  const selector=makeSelector(plan), {assigned}=selector
  let allocated=0
  const buffers=[], arrays=[], programs=[]
  const buffer=(target,data,usage=gl.STATIC_DRAW)=>{
    const b=scope ? scope.buffer() : gl.createBuffer()
    if (!scope) buffers.push(b)
    gl.bindBuffer(target,b)
    gl.bufferData(target,data,usage)
    allocated+=typeof data==='number'?data:data.byteLength
    return b
  }
  const vertexArray=()=>{
    const a=scope ? scope.vertexArray() : gl.createVertexArray()
    if (!scope) arrays.push(a)
    gl.bindVertexArray(a)
    return a
  }
  const build=shaders=>{
    const p=programFor(gl,shaders,scope)
    if (!scope) programs.push(p)
    gl.useProgram(p)
    return [p,name=>gl.getUniformLocation(p,name)]
  }
  function attribute(program,name,size,type,stride,offset,divisor=0) {
    const a=gl.getAttribLocation(program,name)
    gl.enableVertexAttribArray(a)
    gl.vertexAttribPointer(a,size,type,type===gl.UNSIGNED_BYTE,stride,offset)
    if (divisor) gl.vertexAttribDivisor(a,divisor)
  }

  let facets=null
  const indexType=plan.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
  const indexBytes=plan.indices.BYTES_PER_ELEMENT
  if (plan.indices.length) {
    const [program,uniform]=build(facetShaders)
    const vao=vertexArray()
    buffer(gl.ARRAY_BUFFER,plan.facets)
    attribute(program,'position',3,gl.FLOAT,facetStride,0)
    attribute(program,'paint',4,gl.UNSIGNED_BYTE,facetStride,12)
    buffer(gl.ELEMENT_ARRAY_BUFFER,plan.indices)
    facets={program,vao,matrix:uniform('viewProjection')}
  }

  let round=null
  const tiers=levels.map(()=>null)
  const {sphereStride,roundOnly}=plan, stride=sphereStride/4
  const words=new Uint32Array(plan.instances), scratch=new Uint32Array(words.length)
  if (words.length) {
    const [program,uniform]=build(sphereShaders(roundOnly))
    const light=world.scene.lighting
    gl.uniform3fv(uniform('towardLight'),light.toward_light)
    gl.uniform2f(uniform('intensity'),light.ambient,light.directional)
    round={program,matrix:uniform('viewProjection'),eye:uniform('eye')}
  }
  function tier(i) {
    if (tiers[i]) return tiers[i]
    const mesh=cap(levels[i]), {program}=round, vao=vertexArray()
    buffer(gl.ARRAY_BUFFER,mesh.vertices)
    attribute(program,'point',4,gl.FLOAT,16,0)
    buffer(gl.ELEMENT_ARRAY_BUFFER,mesh.indices)
    const data=buffer(gl.ARRAY_BUFFER,plan.instances.byteLength,gl.DYNAMIC_DRAW)
    if (roundOnly) attribute(program,'sphere',4,gl.FLOAT,sphereStride,0,1)
    else for (const [j,name] of ['axisX','axisY','axisZ','center'].entries()) attribute(program,name,3,gl.FLOAT,sphereStride,12*j,1)
    attribute(program,'paint',4,gl.UNSIGNED_BYTE,sphereStride,sphereStride-4,1)
    return tiers[i]={vao,data,indices:mesh.indices.length,count:0}
  }
  function assign() {
    // Upload only tiers whose membership changed. Clear the dirty bits
    // after a successful selection, so an exact fallback cannot lose edits.
    for (let i=0;i<levels.length;i++) {
      if (!(selector.dirty & (1<<i))) continue
      let n=0
      for (let j=0;j<assigned.length;j++) {
        if (assigned[j]!==i) continue
        for (let k=0;k<stride;k++) scratch[n*stride+k]=words[j*stride+k]
        n++
      }
      if (!n && !tiers[i]) continue
      const t=tier(i)
      t.count=n
      if (!n) continue
      gl.bindBuffer(gl.ARRAY_BUFFER,t.data)
      gl.bufferSubData(gl.ARRAY_BUFFER,0,scratch,0,n*stride)
    }
    selector.dirty=0
  }
  gl.bindVertexArray(null)

  const stats={calls:0,triangles:0}
  // The caller clears, sets the viewport and enables back-face culling.
  // Returns false to decline a camera.
  function prepare(camera,height,width) { return selector.select(camera,height,width) }
  function draw() {
    if (selector.dirty) assign()
    stats.calls=stats.triangles=0
    if (facets && selector.spanCount) {
      const {spans,spanCount}=selector
      gl.useProgram(facets.program)
      gl.uniformMatrix4fv(facets.matrix,false,selector.viewProjection)
      gl.bindVertexArray(facets.vao)
      for (let i=0;i<spanCount;i++) {
        const first=spans[2*i], n=spans[2*i+1]-first
        gl.drawElements(gl.TRIANGLES,n,indexType,first*indexBytes)
        stats.triangles+=n/3
      }
      stats.calls+=spanCount
    }
    if (round) {
      gl.useProgram(round.program)
      gl.uniformMatrix4fv(round.matrix,false,selector.viewProjection)
      gl.uniform3fv(round.eye,selector.eye)
      for (let i=0;i<tiers.length;i++) {
        const t=tiers[i]
        if (!t || !t.count) continue
        gl.bindVertexArray(t.vao)
        gl.drawElementsInstanced(gl.TRIANGLES,t.indices,gl.UNSIGNED_SHORT,0,t.count)
        stats.calls++
        stats.triangles+=t.indices/3*t.count
      }
    }
  }
  function dispose() {
    for (const a of arrays) gl.deleteVertexArray(a)
    for (const b of buffers) gl.deleteBuffer(b)
    for (const p of programs) gl.deleteProgram(p)
    arrays.length=buffers.length=programs.length=0
  }
  return {prepare,draw,dispose,stats,bytes:plan.bytes,get allocatedBytes(){return allocated}}
}
