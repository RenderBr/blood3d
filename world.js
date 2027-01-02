import { compileDraws, instanceLayout, instanceStride, pairLayout, trackedLayouts } from './batches.js'
import { makeFast } from './fast.js'
import { createResources, resourceCounts } from './resources.js'
import { compileFullVisibility } from './visibility.js'
import { packVertexData } from './vertex-packing.js'

export const rgb = value => [(value >> 16) & 255, (value >> 8) & 255, value & 255].map(x => x / 255)
export const hex = value => '#' + value.toString(16).padStart(6, '0')
export const poses = {
  home: [0, 0, 1],
  front: [0, 0, 1],
  quarter: [Math.PI / 4, 0.26, 1],
  side: [Math.PI / 2, 0, 1]
}

// The Wasm module owns the scene, primitive tessellation and camera math.
export async function loadWorld(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Scene module unavailable')
  const { instance } = await WebAssembly.instantiateStreaming(response)
  return worldFromInstance(instance)
}

// A standalone HTML file carries its native Blood report alongside a
// scene-independent Wasm module. Both paths share meshes and camera math.
export function worldFromInstance(instance, report) {
  instance.exports.__wasm_call_ctors?.()
  return buildWorld(instance.exports, report)
}

function buildWorld(e, report) {
  function alloc(bytes) {
    const ptr = e.blood_alloc(bytes, 16) >>> 0
    if (!ptr) throw new Error('Wasm allocation failed')
    return ptr
  }
  function readReport(read = e.report, time = 0) {
    const size = read(0, 0, time) >>> 0
    const ptr = alloc(size)
    try {
      if (read(ptr, size, time) !== size) throw new Error('Scene changed while loading')
      return JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer, ptr, size)))
    } finally { e.blood_free(ptr, size) }
  }
  const scene = report ?? readReport()
  if (!scene.camera) throw new Error(JSON.stringify(scene.diagnostics))
  const geometry = new Map()
  for (const [kind, name] of ['box', 'sphere', 'plane'].entries()) {
    if (!scene.objects.some(o => o.shape === name)) continue
    const sizes = e.mesh(kind, 0, 0, 0, 0)
    const n = Number(sizes >> 32n), m = Number(sizes & 0xffffffffn)
    const v = alloc(n * 4), i = alloc(m * 2)
    if (e.mesh(kind, v, n, i, m) !== sizes) throw new Error('Mesh size changed')
    geometry.set(name, {
      // Only the built-in solid meshes guarantee outward-facing winding.
      halfExtent: name === 'sphere' ? 1 : name === 'box' ? .5 : null,
      vertices: new Float32Array(e.memory.buffer, v, n).slice(),
      indices: new Uint16Array(e.memory.buffer, i, m).slice()
    })
    e.blood_free(v, n * 4)
    e.blood_free(i, m * 2)
  }
  const c = scene.camera
  const fit = c.fit ? [...c.fit.min, ...c.fit.max, c.fit.margin] : []
  const length = 16 + fit.length
  const input = alloc(length * 4), output = alloc(35 * 4)
  let disposed = false
  function camera(aspect, pose = poses.home) {
    if (disposed) throw Error('World has been disposed')
    new Float32Array(e.memory.buffer, input, length).set([
      ...c.eye, ...c.target, ...c.up, c.fov_y, c.near, c.far, aspect, ...pose, ...fit
    ])
    e.camera_frame(input, length, output, 35)
    const values = new Float32Array(e.memory.buffer, output, 35)
    if (!values.every(Number.isFinite)) throw new Error('Invalid camera frame')
    return { view: values.slice(0, 16), projection: values.slice(16, 32), eye: values.slice(32) }
  }
  // Sample a pure Blood timeline without rebuilding the module or mutating the live world.
  const sample = e.report_at && (time => buildWorld(e, readReport(e.report_at, time)))
  return { scene, geometry, camera, sample, dispose() {
    if (disposed) return
    disposed = true
    e.blood_free(input, length * 4)
    e.blood_free(output, 35 * 4)
  } }
}

// Copy whole columns so the scale lookup and column offsets are shared.
function writeBasis(target, offset, world, column, scale) {
  target[offset]   = world[column]*scale
  target[offset+1] = world[column+1]*scale
  target[offset+2] = world[column+2]*scale
  target[offset+3] = world[column+3]*scale
}

// Fold the mesh dimensions into the three basis columns, leaving translation
// untouched. Use the same float32 rounding for initial and updated transforms.
function writeModel(target, offset, {world,dimensions}) {
  writeBasis(target,offset,world,0,dimensions[0])
  writeBasis(target,offset+4,world,4,dimensions[1])
  writeBasis(target,offset+8,world,8,dimensions[2])
  target[offset+12] = world[12]
  target[offset+13] = world[13]
  target[offset+14] = world[14]
  target[offset+15] = world[15]
}

function columnSum(m, i) {
  return m[i]+m[i+1]+m[i+2]+m[i+3]
}

export function drawsFor(scene) {
  return scene.objects.filter(o => o.shape !== 'group').map((o, i) => {
    if (i >= 0xffffff) throw new Error('Too many objects for RGB IDs')
    // Odd multiplier gives a permutation of RGB24. Black is reserved for empty space.
    const code = Math.imul(i + 1, 0x9e3779) & 0xffffff
    const matrix = new Float32Array(16)
    writeModel(matrix,0,o)
    return { id: o.id, shape: o.shape, matrix, code, idColor: rgb(code),
      color: rgb(o.color), unlit: o.material === 'unlit' }
  })
}

// Stage edits until every object has passed validation. The staged matrices
// are reused across reports, and unchanged draws keep their original storage.
function applyModels(objects, draws, staging, edits) {
  const invalid = () => Error('Expected finite matrices and unchanged draw IDs, order, geometry types and materials')
  let count = 0
  for (const object of objects) {
    if (object.shape==='group') continue
    const draw = draws[count], color = object.color
    if (!draw || object.world?.length!==16 || object.id!==draw.id || object.shape!==draw.shape ||
        (object.material==='unlit')!==draw.unlit ||
        ((color>>16)&255)/255!==draw.color[0] || ((color>>8)&255)/255!==draw.color[1] ||
        (color&255)/255!==draw.color[2]) throw invalid()
    const offset = count++ * 16
    writeModel(staging,offset,object)
    // Even 16 maximum finite float32 values cannot overflow a JS number.
    // Summing after float32 conversion catches overflow, infinities and NaN.
    const sum = columnSum(staging,offset) + columnSum(staging,offset+4) +
      columnSum(staging,offset+8) + columnSum(staging,offset+12)
    if (!Number.isFinite(sum)) throw invalid()
  }
  if (count!==draws.length) throw invalid()
  let changed = 0
  for (let i=0; i<count; i++) {
    const matrix = draws[i].matrix, offset = i*16
    let j = 0
    while (j<16 && matrix[j]===staging[offset+j]) j++
    if (j===16) continue
    for (; j<16; j++) matrix[j] = staging[offset+j]
    edits?.mark(i)
    changed++
  }
  return changed
}

export const contextOptions = { alpha: false, depth: true, antialias: false, stencil: false }
export function context(canvas, antialias = false) {
  const gl = canvas.getContext('webgl2', { ...contextOptions, antialias })
  if (!gl || !gl.getParameter(gl.DEPTH_BITS)) throw new Error('WebGL2 with depth required')
  gl.disable(gl.DITHER)
  // Direct3D takes flat varyings from the first vertex and WebGL from the
  // last, which ANGLE emulates with a geometry shader. Our flat values are
  // equal across each triangle, so either vertex gives the same image.
  const provoking = gl.getExtension('WEBGL_provoking_vertex')
  provoking?.provokingVertexWEBGL(provoking.FIRST_VERTEX_CONVENTION_WEBGL)
  return gl
}
export function backend(gl) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
}

// Shared with the Three.js reference to keep the pixel workload identical.
export const vertexShader = `
precision highp float;
in vec3 position;
#ifdef BLOOD3D_PAIRED
in vec4 normal;
in vec4 basisXB, basisYB, basisZB, translationB, paintB;
in vec3 identifierB;
#else
in vec3 normal;
#endif
uniform mat4 viewMatrix, projectionMatrix;
#ifdef INSTANCED
in vec4 basisX, basisY, basisZ, translation, paint;
in vec3 identifier;
uniform bool ids;
flat out vec4 material;
#else
uniform mat4 modelMatrix;
#endif
out vec3 worldNormal;
void main() {
#ifdef INSTANCED
  mat4 modelMatrix = mat4(basisX, basisY, basisZ, translation);
  material = ids ? vec4(identifier, 1.) : paint;
#ifdef BLOOD3D_PAIRED
  if (normal.w==0.) {
    modelMatrix = mat4(basisXB, basisYB, basisZB, translationB);
    material = ids ? vec4(identifierB, 1.) : paintB;
  }
#endif
#endif
  worldNormal = transpose(inverse(mat3(modelMatrix))) * normal.xyz;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`
export const fragmentShader = `
precision highp float;
in vec3 worldNormal;
uniform vec3 towardLight;
#ifdef INSTANCED
flat in vec4 material;
#else
uniform vec3 tint;
uniform bool unlit;
#endif
uniform vec2 intensity;
out vec4 pixel;
void main() {
#ifdef INSTANCED
  bool unlit = material.a > .5;
  vec3 tint = material.rgb;
#endif
  if (unlit) {
    pixel = vec4(tint, 1.0);
  } else {
    float light = intensity.x + intensity.y * max(0.0, dot(normalize(worldNormal), towardLight));
    pixel = vec4(tint * pow(light, 1.0/2.2), 1.0);
  }
}`

export function shadersFor(world) {
  if (world.surface) return world.surface
  const prefix = world.instanced ? '#define INSTANCED\n' : ''
  return { vertexShader:prefix + vertexShader, fragmentShader:prefix + fragmentShader }
}

export function programFor(gl, shaders = { vertexShader, fragmentShader }, scope, key) {
  function link(program) {
    for (const [type, source] of [[gl.VERTEX_SHADER, shaders.vertexShader], [gl.FRAGMENT_SHADER, shaders.fragmentShader]]) {
      const shader = gl.createShader(type)
      if (!shader) throw Error('WebGL shader allocation failed')
      try {
        gl.shaderSource(shader, '#version 300 es\n' + source)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          throw Object.assign(new Error(gl.getShaderInfoLog(shader)),{stage:type===gl.VERTEX_SHADER?'vertex':'fragment'})
        }
        gl.attachShader(program, shader)
      } finally { gl.deleteShader(shader) }
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Object.assign(new Error(gl.getProgramInfoLog(program)),{stage:'link'})
  }
  if (scope) return scope.program(key,link)
  const program = gl.createProgram()
  if (!program) throw Error('WebGL program allocation failed')
  try { link(program) }
  catch (error) { gl.deleteProgram(program); throw error }
  return program
}

// Compute one conservative world bound for a static run. A reflected or
// singular transform, open mesh or non-affine transform stays double-sided.
export function solidBounds(mesh, command) {
  const radius = mesh.halfExtent
  if (!radius) return null
  const m = command.instances ?? command.matrix
  const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity]
  for (let i=0;i<m.length;i+=instanceStride) {
    const det = m[i]*(m[i+5]*m[i+10]-m[i+6]*m[i+9]) -
      m[i+4]*(m[i+1]*m[i+10]-m[i+2]*m[i+9]) + m[i+8]*(m[i+1]*m[i+6]-m[i+2]*m[i+5])
    if (!(det>0) || m[i+3] || m[i+7] || m[i+11] || m[i+15]!==1) return null
    for(let axis=0;axis<3;axis++) {
      const k=i+axis
      const r=radius*(Math.abs(m[k])+Math.abs(m[k+4])+Math.abs(m[k+8]))
      min[axis]=Math.min(min[axis],m[k+12]-r)
      max[axis]=Math.max(max[axis],m[k+12]+r)
    }
  }
  return {min,max}
}

// Reject back faces only when the entire closed batch is beyond the near
// plane. Clipping through a solid exposes its interior in the two-sided API.
export function cullNear({view:v,projection:p}) {
  if (!(p[0]>0 && p[5]>0 && p[11]===-1 && p[15]===0) ||
      p[1] || p[2] || p[3] || p[4] || p[6] || p[7]) return false
  const det = v[0]*(v[5]*v[10]-v[6]*v[9]) -
    v[4]*(v[1]*v[10]-v[2]*v[9]) + v[8]*(v[1]*v[6]-v[2]*v[5])
  if (!(det>0) || v[3] || v[7] || v[11] || v[15]!==1) return false
  return p[14]/(p[10]-1)
}

export function canCullFaces(box,v,near) {
  if (!box || !(near>0)) return false
  let z=v[14], magnitude=Math.abs(z)
  for(let i=0;i<3;i++) {
    const a=v[i*4+2], term=a*(a>0 ? box.max[i] : box.min[i])
    z+=term
    magnitude+=Math.abs(term)
  }
  return z < -near-1e-5*(1+magnitude)
}

// Use independent shader uniforms for custom surfaces. Built-in programs
// share by variant and rebind scene lighting on a change of active renderer.
const baseShader = Symbol('base'), batchShader = Symbol('instanced'), pairShader = Symbol('paired')

// Index by source draw so mixed batches and singletons share one change set.
// Visit only marked matrices in draw order, skipping whole words for distant
// edits. Keep this CPU state across rebuilds, including WebGL context loss.
function transformEdits(count) {
  const words = new Uint32Array(Math.ceil(count/32))
  // Defer touching the bitset until a gap appears. Seed the existing span
  // in whole words, masking its two edges (which may share a word).
  function seed(first,end) {
    const lo = first>>>5, hi = (end-1)>>>5
    words[lo] = ~0 << (first&31)
    if (lo<hi) words.fill(~0,lo+1,hi+1)
    words[hi] &= ~0 >>> (-end&31)
  }
  return {
    first:0, end:0, contiguous:true,
    mark(i) {
      if (this.contiguous) {
        if (i===this.end) { this.end = i+1; return }
        if (!this.end) { this.first = i; this.end = i+1; return }
        if (i<this.end && i>=this.first-1) {
          if (i<this.first) this.first = i
          return
        }
        seed(this.first,this.end)
        this.contiguous = false
      }
      words[i>>>5] |= 1 << (i&31)
      if (i<this.first) this.first = i
      if (i>=this.end) this.end = i+1
    },
    next(i,limit) {
      i = Math.max(i,this.first)
      limit = Math.min(limit,this.end)
      if (this.contiguous) return i<limit ? i : count
      while (i<limit) {
        const word = words[i>>>5] >>> (i&31)
        if (word) return i + 31 - Math.clz32(word & -word)
        i = (i&~31)+32
      }
      return count
    },
    clear() {
      if (!this.end) return
      if (!this.contiguous) words.fill(0,this.first>>>5,Math.ceil(this.end/32))
      this.first = this.end = 0
      this.contiguous = true
    }
  }
}

// Read once, before any writes, so overlapping views are safe. Even the sum
// of 16 maximum finite float32s fits in a JS double. Any NaN or infinity
// propagates to the sum, so one check validates all four columns.
function copyFloatMatrix(out, v, i) {
  const m0=v[i],    m1=v[i+1],   m2=v[i+2],   m3=v[i+3]
  const m4=v[i+4],  m5=v[i+5],   m6=v[i+6],   m7=v[i+7]
  const m8=v[i+8],  m9=v[i+9],   m10=v[i+10], m11=v[i+11]
  const m12=v[i+12],m13=v[i+13], m14=v[i+14], m15=v[i+15]
  if (!Number.isFinite((m0+m1+m2+m3)+(m4+m5+m6+m7)+(m8+m9+m10+m11)+(m12+m13+m14+m15))) {
    throw Error('Expected a finite model matrix')
  }
  out[0]=m0;   out[1]=m1;   out[2]=m2;   out[3]=m3
  out[4]=m4;   out[5]=m5;   out[6]=m6;   out[7]=m7
  out[8]=m8;   out[9]=m9;   out[10]=m10; out[11]=m11
  out[12]=m12; out[13]=m13; out[14]=m14; out[15]=m15
}

export function makeRenderer(canvas, world, draws = drawsFor(world.scene)) {
  // Mutable transforms cannot use baked vertices or static culling bounds.
  // Give each renderer its own instance data, including on a shared context.
  const dynamic = world.dynamic === true
  const edits = dynamic && world.trackedTransforms ? transformEdits(draws.length) : null
  const count = draws.length
  const targets = edits && new Array(count)
  // Avoid resolving the resource state getter on every individual edit.
  let pendingMatrix, disposed = false
  if (dynamic) {
    if (world.surface || world.commands || world.selectRanges || world.instanced) {
      throw Error('Dynamic transforms require an uncompiled built-in world')
    }
    world = compileDraws({...world, fast:false, cullFaces:false}, draws, true)
    if (edits) {
      // Tracked renderers own the live transforms. Write directly into the
      // transform stream, avoiding a second matrix copy on submit.
      draws = draws.slice()
      let i = 0
      for (const command of world.commands) {
        for (let j=0; j<command.count; j++,i++) {
          const offset = j*16
          const matrix = command.instances.subarray(offset,offset+16)
          targets[i] = matrix
          draws[i] = {...draws[i],matrix}
          if (command.count===1) command.matrix = matrix
        }
      }
    }
  }
  // Compile once, before source meshes may be released. A user-supplied
  // selector (for example adaptive detail) already owns range selection.
  const fullVisibility = compileFullVisibility(world, draws)
  if (fullVisibility) world = {...world, selectRanges:fullVisibility, fullVisibility}
  const gl = context(canvas, world.surface?.antialias)
  world = packVertexData(world, gl)
  let lastCamera, lastIds, lastExact, staging, initialized = false
  const resources = createResources(gl, scope => {
    // WebGL resets context settings and extension objects on restoration.
    if (initialized) context(canvas, world.surface?.antialias)
    initialized = true
    gl.bindVertexArray(null)
    scope.onDispose(() => {
      gl.bindVertexArray(null)
      gl.useProgram(null)
    })
    const instance = buildRenderer(gl, world, draws, scope, edits)
    instance.redraw = () => {
      if (lastCamera) renderer.draw(lastCamera, lastIds, lastExact)
    }
    return instance
  })

  function writeMatrix(index, values, offset) {
    if (disposed) throw Error('Renderer has been disposed')
    if (!dynamic) throw Error('setMatrix requires dynamic:true')
    if (!Number.isInteger(index) || index<0 || index>=draws.length ||
        !Number.isSafeInteger(offset) || offset<0 || !(values?.length>=offset+16)) {
      throw RangeError('Expected a draw index and 16 model matrix values')
    }
    const matrix = draws[index].matrix
    if (values instanceof Float32Array && matrix.length===16) {
      copyFloatMatrix(matrix, values, offset)
    } else {
      // Stage first to support overlapping views and reject float32 overflow
      // without publishing a partial matrix.
      pendingMatrix ??= new Float32Array(16)
      for (let j=0; j<16; j++) {
        pendingMatrix[j] = values[offset+j]
        if (!Number.isFinite(pendingMatrix[j])) throw Error('Expected a finite model matrix')
      }
      matrix.set(pendingMatrix)
    }
    edits?.mark(index)
  }

  const renderer = {
    gl, draws, fullVisibility:!!fullVisibility,
    get selectRanges() { return resources.current.select },
    vertexPacking:world.vertexPackingStats,
    get stats() { return resources.current.stats },
    // Estimate standalone scene buffer ownership, even when the context shares
    // immutable meshes with another renderer. Lazy fast tiers count after use.
    get bufferBytes() {
      const data=new Set()
      for (const mesh of world.geometry.values()) {data.add(mesh.vertices);data.add(mesh.indices)}
      for (const d of world.commands??[]) if(d.count>1) {
        data.add(d.instances)
        if(d.materials) data.add(d.materials)
      }
      let bytes=resources.current.fastBytes
      for(const buffer of data) bytes+=buffer.byteLength
      return bytes
    },
    get depthPrepass() { return resources.current.depthPrepass },
    get fast() { return resources.current.fast },
    get meshCount() { return resources.current.meshCount },
    get state() { return resources.state },
    get error() { return resources.error },
    get resources() { return resourceCounts(gl) },
    rebuild:resources.rebuild,
    // With trackedTransforms, use this method for every individual edit.
    // The offset is in elements so a Wasm player can pass its output directly.
    setMatrix(index, values, offset = 0) {
      // Appending to the current span also proves the index is an integer
      // and nonnegative. Advance only after all 16 values are validated.
      if (edits && edits.end===index && index<count && edits.contiguous && !disposed &&
          offset===0 && values instanceof Float32Array && values.length===16) {
        copyFloatMatrix(targets[index], values, 0)
        edits.end=index+1
      } else writeMatrix(index, values, offset)
    },
    // Direct and dynamic draws read their model matrices on each submission.
    // Static plans can bake transforms into vertices, instance streams and bounds.
    updateTransforms(report) {
      if (disposed) throw Error('Renderer has been disposed')
      if (!dynamic && (world.fast !== false || world.instanced || world.commands || world.surface || world.selectRanges)) {
        throw Error('Transform updates require dynamic:true or a direct built-in renderer with fast:false')
      }
      if (report.diagnostics?.length) throw Error('Resolve scene diagnostics before updating transforms')
      staging ??= new Float32Array(draws.length*16)
      return applyModels(report.objects,draws,staging,edits)
    },
    draw(camera, ids = false, exact = false) {
      if (resources.state === 'lost') return false
      resources.use().draw(camera, ids, exact)
      edits?.clear()
      lastCamera = camera
      lastIds = ids
      lastExact = exact
      return true
    },
    dispose() { disposed = true; lastCamera = staging = null; resources.dispose() }
  }
  return renderer
}

// Untracked callers may edit any Float32Array in place. Tracked changes are
// already staged in data, so submit only the dirty spans.
function dynamicStream(gl, buffer, data, draws, start, count, edits) {
  const limit = start+count
  const stride = edits ? 16 : instanceStride
  const upload = (begin,end) => gl.bufferSubData(gl.ARRAY_BUFFER,
    begin * data.BYTES_PER_ELEMENT, data, begin, end-begin)
  return function sync() {
    if (edits?.contiguous) {
      const lo = Math.max(start,edits.first), hi = Math.min(limit,edits.end)
      if (hi>lo) {
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
        upload((lo-start)*stride,(hi-start)*stride)
      }
      return
    }
    let begin = -1, end = 0
    for (let i=edits ? edits.next(start,limit) : start; i<limit; i=edits ? edits.next(i+1,limit) : i+1) {
      const offset = (i-start)*stride
      if (!edits) {
        const matrix = draws[i].matrix
        let j = 0
        while (j<16 && matrix[j]===data[offset+j]) j++
        if (j===16) continue
        data.set(matrix,offset)
      }
      if (begin<0) {
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
        begin = offset
      } else if (offset-end > 8*stride) {
        // Bridge short gaps to avoid issuing a GL call per moving object.
        upload(begin,end)
        begin = offset
      }
      end = offset+16
    }
    if (begin>=0) upload(begin,end)
  }
}

function buildRenderer(gl, world, draws, scope, edits) {
  const canvas = gl.canvas
  // A single instance needs no per-instance stream. Reuse the ordinary
  // uniform shader for these draws without reordering the compiled plan.
  const source = world.commands ?? draws
  const instanced = world.instanced && source.some(d => d.count > 1)
  const cullSolids = world.instanced && world.cullFaces !== false
  const mixed = instanced && source.some(d => d.count === 1)
  const shaderKey = world.surface ? undefined : world.paired ? pairShader : instanced ? batchShader : baseShader
  const occluders = depthCandidates(world)
  const surfaceSource = shadersFor({...world, instanced})
  if (shaderKey===pairShader) surfaceSource.vertexShader='#define BLOOD3D_PAIRED\n'+surfaceSource.vertexShader
  // Both programs must agree on depth, including animated vertices at silhouettes.
  const shaders = occluders && !/\binvariant\s+gl_Position\b/.test(surfaceSource.vertexShader)
    ? {...surfaceSource,vertexShader:'invariant gl_Position;\n'+surfaceSource.vertexShader} : surfaceSource
  const program = programFor(gl, world.surface ?
    {...shaders, fragmentShader:'#define BLOOD3D_RENDERER 1\n'+shaders.fragmentShader} : shaders, scope, shaderKey)
  const uniform = name => gl.getUniformLocation(program, name)
  const view = uniform('viewMatrix'), projection = uniform('projectionMatrix')
  const idPass = uniform('ids')
  gl.useProgram(program)
  const surface = world.surface?.bind(gl, program, scope)
  if (surface?.dispose) scope.onDispose(() => surface.dispose())
  const light = world.scene.lighting
  const clear = rgb(light.background)
  const single = mixed ? programFor(gl, undefined,scope,baseShader) : program
  const location = name => gl.getUniformLocation(single,name)
  const singleView = location('viewMatrix'), singleProjection = location('projectionMatrix')
  const singleModel = location('modelMatrix'), singleTint = location('tint'), singleUnlit = location('unlit')
  function activate() {
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    gl.depthMask(true)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    width = height = 0
    cleared = null
    culled = false
    if (mixed) {
      gl.useProgram(single)
      gl.uniform3fv(location('towardLight'), light.toward_light)
      gl.uniform2f(location('intensity'), light.ambient, light.directional)
    }
    gl.useProgram(program)
    gl.uniform3fv(uniform('towardLight'), light.toward_light)
    gl.uniform2f(uniform('intensity'), light.ambient, light.directional)
    // All programs share texture units and input data. Each program has
    // private uniforms, including on the first frame after context restore.
    if (variant?.binding?.activate) {
      gl.useProgram(variant.shader)
      variant.binding.activate()
      gl.useProgram(program)
    }
    if (depth?.activate) {
      gl.useProgram(depth.program)
      depth.activate()
      gl.useProgram(program)
    }
    surface?.activate?.()
  }
  function upload(target, data) {
    return scope.buffer(data, buffer => {
      gl.bindBuffer(target, buffer)
      gl.bufferData(target, data, gl.STATIC_DRAW)
    })
  }
  const meshes = new Map()
  for (const [shape, {vertices, indices, paired}] of world.geometry) {
    if (!vertices?.byteLength || !indices?.byteLength) throw Error('Missing vertex or index data for shape '+shape)
    const vbo = upload(gl.ARRAY_BUFFER, vertices), ibo = upload(gl.ELEMENT_ARRAY_BUFFER, indices)
    meshes.set(shape, { vbo, ibo, paired:world.paired && paired, count:indices.length,
      type:indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT })
  }
  function layout(attributes, stride, divisor, shader = program) {
    for (const [name, offset, size] of attributes) {
      const attribute = gl.getAttribLocation(shader, name)
      if (attribute < 0) continue // The depth shader can omit color-only inputs.
      gl.enableVertexAttribArray(attribute)
      gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, 4 * stride, 4 * offset)
      if (divisor) gl.vertexAttribDivisor(attribute, divisor)
    }
  }
  const arrays = new Map()
  let firstInstance = 0
  const commands = source.map(d => {
    const start = firstInstance
    firstInstance += d.count ?? 1
    const mesh = meshes.get(d.shape)
    if (!mesh) throw Error('Missing retained geometry for shape '+d.shape)
    const batch = instanced && d.count > 1
    const shader = batch ? program : single
    const bounds = cullSolids ? solidBounds(world.geometry.get(d.shape), d) : null
    const key = batch ? d.instances : mesh
    const instances = mesh.paired ? d.count/2 : d.count
    if (arrays.has(key)) return { d, mesh, batch, bounds, vao:arrays.get(key).vao, instances }
    const vao = scope.vertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo)
    if (mesh.paired) layout([['position',0,3], ['normal',3,4]],7,0,shader)
    else layout(world.surface?.attributes ?? [['position',0,3], ['normal',3,3]], world.surface?.stride ?? 6, 0, shader)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo)
    let sync
    if (batch) {
      const buffer = world.dynamic ? scope.buffer() : upload(gl.ARRAY_BUFFER, d.instances)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      if (world.dynamic) {
        gl.bufferData(gl.ARRAY_BUFFER, d.instances, gl.DYNAMIC_DRAW)
        sync = dynamicStream(gl,buffer,d.instances,draws,start,d.count,edits)
      }
      if (edits) {
        const copies = mesh.paired ? 2 : 1
        const attributes = trackedLayouts[copies-1]
        layout(attributes.models,16*copies,1)
        gl.bindBuffer(gl.ARRAY_BUFFER,upload(gl.ARRAY_BUFFER,d.materials))
        layout(attributes.materials,7*copies,1)
      } else if (mesh.paired) layout(pairLayout, 2*instanceStride, 1)
      else layout(instanceLayout, instanceStride, 1)
    }
    arrays.set(key, { vao })
    return { d, mesh, batch, bounds, vao, sync, instances }
  })
  const stats = { direct:commands.filter(c=>!c.batch).length, calls:commands.length, triangles:commands.reduce((n,{mesh,instances}) =>
    n + mesh.count / 3 * (instances ?? 1), 0) }
  const fast = makeFast(gl, world, draws, scope)
  const exactStats = { direct:stats.direct, calls:stats.calls, triangles:stats.triangles, path:'exact' }
  const multi = world.selectRanges && gl.getExtension('WEBGL_multi_draw')
  const select = multi && world.fullVisibility
    ? (camera,height)=>world.fullVisibility(camera,height,true) : world.selectRanges
  let variant
  if (multi && world.fullVisibility?.specialized) {
    const prefix='#define BLOOD3D_SPECIALIZED 1\n'
    const shader=programFor(gl,{
      vertexShader:prefix+shaders.vertexShader,
      fragmentShader:prefix+'#define BLOOD3D_RENDERER 1\n'+shaders.fragmentShader
    },scope)
    gl.useProgram(shader)
    const binding=world.surface.bind(gl,shader,scope)
    if (binding?.dispose) scope.onDispose(()=>binding.dispose())
    const {mesh,d}=commands[0]
    const vao=scope.vertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER,mesh.vbo)
    layout(world.surface.attributes,world.surface.stride,0,shader)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.ibo)
    const model=gl.getUniformLocation(shader,'modelMatrix')
    if (model) gl.uniformMatrix4fv(model,false,d.matrix)
    variant={shader,vao,binding,view:gl.getUniformLocation(shader,'viewMatrix'),
      projection:gl.getUniformLocation(shader,'projectionMatrix')}
    gl.useProgram(program)
  }
  const depth = occluders && makeDepthPrepass({
    gl, scope, world, main:program, shaders, command:commands[0], multi, stats, layout
  },occluders)
  let counts = new Int32Array(0), offsets = new Int32Array(0)
  let width = 0, height = 0, cleared = null, culled = false
  // Object IDs and settled or saved frames use the exact path, which shares
  // its vertex math with the reference renderer. Other frames may take the
  // fast path. It differs by isolated pixels along edges.
  function draw(camera, ids = false, exact = false) {
    // XR submits multiple viewports per canvas. Invalidate the mono cache so
    // the first regular draw after a session restores full size and clear.
    if (camera.xrViewport) {
      const {x,y,width:w,height:h}=camera.xrViewport
      gl.viewport(x,y,w,h)
      width=height=0
      cleared=null
    } else if (width !== canvas.width || height !== canvas.height) {
      width = canvas.width
      height = canvas.height
      gl.viewport(0, 0, width, height)
    }
    if (cleared !== ids) {
      cleared = ids
      if (camera.xrViewport && camera.xrTransparent && !ids) gl.clearColor(0,0,0,0)
      else gl.clearColor(...(ids ? [0, 0, 0] : clear), 1)
      if (camera.xrViewport) cleared=null
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    if (fast) {
      if (!ids && !exact && fast.prepare(camera, height, width)) {
        if (!culled) gl.enable(gl.CULL_FACE)
        culled = true
        fast.draw()
        stats.calls = fast.stats.calls
        stats.triangles = fast.stats.triangles
        stats.direct = 0
        stats.path = 'fast'
        return
      }
      Object.assign(stats, exactStats)
      if (culled) gl.disable(gl.CULL_FACE)
      culled = false
      gl.useProgram(program)
    }
    gl.uniformMatrix4fv(view, false, camera.view)
    gl.uniformMatrix4fv(projection, false, camera.projection)
    surface?.update(camera)
    if (instanced) gl.uniform1i(idPass, ids)
    // Keep ID rasterization double-sided, including depth ties on silhouettes.
    const near = cullSolids && !ids && cullNear(camera)
    let active = program, culling = false
    if (mixed) {
      gl.useProgram(single)
      gl.uniformMatrix4fv(singleView,false,camera.view)
      gl.uniformMatrix4fv(singleProjection,false,camera.projection)
      active = single
    }
    for (const {d,mesh,vao,batch,bounds,sync,instances} of commands) {
      const shader = batch ? program : single
      if (active !== shader) {
        gl.useProgram(shader)
        active = shader
      }
      const cull = canCullFaces(bounds,camera.view,near)
      if (cull !== culling) {
        if (cull) gl.enable(gl.CULL_FACE)
        else gl.disable(gl.CULL_FACE)
        culling = cull
      }
      gl.bindVertexArray(vao)
      if (batch) {
        if (sync) sync()
        gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, mesh.type, 0, instances)
        continue
      }
      if (singleModel) gl.uniformMatrix4fv(singleModel, false, d.matrix)
      if (singleTint) gl.uniform3fv(singleTint, ids ? d.idColor : d.color)
      if (singleUnlit) gl.uniform1i(singleUnlit, ids || d.unlit)
      const selection = select?.(camera, canvas.height)
      if (depth) {
        stats.depthCalls = stats.depthSubmissions = 0
        stats.depthTriangles = ids ? 0 : depth(camera,selection?.ranges)
      }
      if (selection) {
        const {ranges,triangles} = selection
        stats.calls = ranges.length
        stats.triangles = triangles
        stats.multiDraw = !!multi
        stats.specialized = false
        stats.selection = selection
        stats.submissions = multi && ranges.length ? 1 : ranges.length
        const stride = mesh.type === gl.UNSIGNED_INT ? 4 : 2
        if (multi && ranges.length) {
          if (counts.length < ranges.length) {
            counts = new Int32Array(ranges.length * 2)
            offsets = new Int32Array(counts.length)
          }
          for (let i=0; i<ranges.length; i++) {
            counts[i] = ranges[i].count
            offsets[i] = ranges[i].first * stride
          }
          const {variantBegin:begin, variantEnd:end} = selection
          if (variant && end && !ids && !exact) {
            stats.specialized = true
            if (begin) multi.multiDrawElementsWEBGL(gl.TRIANGLES,counts,0,mesh.type,offsets,0,begin)
            gl.useProgram(variant.shader)
            gl.uniformMatrix4fv(variant.view,false,camera.view)
            gl.uniformMatrix4fv(variant.projection,false,camera.projection)
            variant.binding?.update?.(camera)
            gl.bindVertexArray(variant.vao)
            multi.multiDrawElementsWEBGL(gl.TRIANGLES,counts,begin,mesh.type,offsets,begin,end-begin)
            gl.useProgram(program)
            gl.bindVertexArray(vao)
            if (end<ranges.length) multi.multiDrawElementsWEBGL(gl.TRIANGLES,counts,end,mesh.type,offsets,end,ranges.length-end)
            stats.submissions=1+Number(begin>0)+Number(end<ranges.length)
          } else multi.multiDrawElementsWEBGL(gl.TRIANGLES,counts,0,mesh.type,offsets,0,ranges.length)
        } else {
          for (const range of ranges) gl.drawElements(gl.TRIANGLES, range.count, mesh.type, range.first*stride)
        }
      } else gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0)
    }
    if (culling) gl.disable(gl.CULL_FACE)
    if (active !== program) gl.useProgram(program)
  }
  return { activate, stats, select, fast:!!fast, get fastBytes(){return fast?.allocatedBytes??0}, draw, meshCount:meshes.size, depthPrepass:depth?.info }
}

// Opt-in for opaque merged surfaces. Every candidate is an original triangle.
// Motion uses the same vertex shader, bind hook, uniforms and source vertices.
// Intersecting with the live command list avoids writing discarded LOD geometry.
function depthCandidates({surface,commands,batch,geometry}) {
  const area = surface?.depthPrepass?.minArea
  if (!Number.isFinite(area) || area<0 || batch?.strategy!=='merged' || commands?.length!==1 ||
      /\b(discard|gl_FragDepth)\b/.test(surface.fragmentShader)) return
  const [,offset,size] = surface.attributes?.find(([name])=>name==='position') ?? []
  if (size!==3 || !Number.isInteger(offset) || offset<0 || !Number.isInteger(surface.stride) ||
      surface.stride<offset+3) return
  const {indices,vertices:v} = geometry.get(commands[0].shape)
  const stride = surface.stride, threshold = 4*area*area
  // A priority hint for the depth pass, never a visibility assumption. Beyond
  // the common view region, require a quadratically larger world-space area
  // to justify a second vertex pass. Use centroids to avoid a per-frame scan.
  const {focus,radius} = surface.depthPrepass
  const weighted=focus?.length===3 && Number.isFinite(focus[0]) && Number.isFinite(focus[1]) &&
    Number.isFinite(focus[2]) && Number.isFinite(radius) && radius>0
  const divisor=weighted ? 9*radius*radius : 1
  const fx=weighted?3*focus[0]:0, fy=weighted?3*focus[1]:0, fz=weighted?3*focus[2]:0
  let rejected=0
  // Each 32-triangle block stores its starting depth index and a mask of
  // accepted triangles. Include the final boundary even for exact multiples.
  const blocks = new Uint32Array(2*(Math.floor(indices.length/96)+1))
  let length = 0, maxIndex = 0
  const started=performance.now()
  for (let i=0,t=0;i<indices.length;i+=3,t++) {
    const a=indices[i]*stride+offset, b=indices[i+1]*stride+offset, c=indices[i+2]*stride+offset
    const ux=v[b]-v[a],uy=v[b+1]-v[a+1],uz=v[b+2]-v[a+2]
    const vx=v[c]-v[a],vy=v[c+1]-v[a+1],vz=v[c+2]-v[a+2]
    const x=uy*vz-uz*vy, y=uz*vx-ux*vz, z=ux*vy-uy*vx
    const area4=x*x+y*y+z*z
    if (area4>=threshold) {
      let accept=true
      if (weighted) {
        const dx=v[a]+v[b]+v[c]-fx, dy=v[a+1]+v[b+1]+v[c+1]-fy, dz=v[a+2]+v[b+2]+v[c+2]-fz
        const scale=(dx*dx+dy*dy+dz*dz)/divisor
        accept=area4>=threshold*scale*scale
      }
      if (accept) {
        blocks[(t>>>5)*2+1] |= 1<<(t&31)
        maxIndex=Math.max(maxIndex,indices[i],indices[i+1],indices[i+2])
        length+=3
      }
      else rejected++
    }
  }
  if (!length) return
  // Full coverage needs neither a second GPU index buffer nor a rank table.
  if (length===indices.length) return {rejected,selectionMs:performance.now()-started}
  // Visit only set bits, from low to high, preserving the exact index order.
  // WebGL2 reserves 65535 in 16-bit element streams for primitive restart.
  const selected = maxIndex<65535 ? new Uint16Array(length) : new indices.constructor(length)
  for (let block=0,j=0;block<blocks.length;block+=2) {
    blocks[block]=j
    let mask=blocks[block+1]
    while (mask) {
      const i=block*48+(31-Math.clz32(mask&-mask))*3
      selected[j++]=indices[i]
      selected[j++]=indices[i+1]
      selected[j++]=indices[i+2]
      mask&=mask-1
    }
  }
  return {blocks,indices:selected,rejected,selectionMs:performance.now()-started}
}

function makeDepthPrepass({gl,scope,world,main,shaders,command,multi,stats,layout},
                          {blocks,indices,rejected,selectionMs}) {
  // Count accepted triangles before this boundary inside the block. This
  // stays constant time even for disjoint, overlapping or reordered ranges.
  function prefix(index) {
    if (!blocks) return index
    const triangle=index/3, block=(triangle>>>5)*2
    let bits=blocks[block+1]&((1<<(triangle&31))-1)
    bits-=bits>>>1&0x55555555
    bits=(bits&0x33333333)+(bits>>>2&0x33333333)
    const count=Math.imul((bits+(bits>>>4))&0x0f0f0f0f,0x01010101)>>>24
    return blocks[block]+count*3
  }
  const {mesh}=command
  const program=programFor(gl,{vertexShader:shaders.vertexShader,
    fragmentShader:'precision highp float; void main(){}'},scope)
  gl.useProgram(program)
  const surface=world.surface.bind(gl,program,scope)
  if (surface?.dispose) scope.onDispose(()=>surface.dispose())
  const view=gl.getUniformLocation(program,'viewMatrix'), projection=gl.getUniformLocation(program,'projectionMatrix')
  const model=gl.getUniformLocation(program,'modelMatrix')
  if (model) gl.uniformMatrix4fv(model,false,command.d.matrix)
  // A separate VAO keeps the color mesh intact across redraws and context restores.
  const vao=scope.vertexArray()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER,mesh.vbo)
  layout(world.surface.attributes,world.surface.stride,0,program)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices ? scope.buffer() : mesh.ibo)
  if (indices) gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW)
  gl.useProgram(main)
  const type=indices instanceof Uint16Array ? gl.UNSIGNED_SHORT : mesh.type
  const bytes=type===gl.UNSIGNED_SHORT ? 2 : 4
  const full=[{first:0,count:mesh.count}]
  let counts=new Int32Array(32), offsets=new Int32Array(32)
  function prepass(camera,ranges=full){
    if (counts.length<ranges.length) {
      counts=new Int32Array(ranges.length*2)
      offsets=new Int32Array(ranges.length*2)
    }
    let n=0,total=0
    for (const {first,count} of ranges) {
      const begin=prefix(first), len=prefix(first+count)-begin
      if (!len) continue
      total+=len
      if (n && offsets[n-1]+counts[n-1]*bytes===begin*bytes) counts[n-1]+=len
      else { offsets[n]=begin*bytes; counts[n++]=len }
    }
    if (!n) return 0
    gl.useProgram(program)
    gl.uniformMatrix4fv(view,false,camera.view)
    gl.uniformMatrix4fv(projection,false,camera.projection)
    surface?.update?.(camera)
    gl.bindVertexArray(vao)
    stats.depthCalls=n
    stats.depthSubmissions=multi ? 1 : n
    gl.colorMask(false,false,false,false)
    if (multi && n>1) multi.multiDrawElementsWEBGL(gl.TRIANGLES,counts,0,type,offsets,0,n)
    else for(let i=0;i<n;i++)gl.drawElements(gl.TRIANGLES,counts[i],type,offsets[i])
    gl.colorMask(true,true,true,true)
    gl.bindVertexArray(command.vao)
    gl.useProgram(main)
    return total/3
  }
  prepass.program=program
  prepass.activate=surface?.activate?.bind(surface)
  prepass.info = {
    distantCandidatesSkipped:rejected, radius:world.surface.depthPrepass.radius,
    minArea:world.surface.depthPrepass.minArea, selectionMs, indexBytes:indices?.byteLength ?? 0, prefixBytes:blocks?.byteLength ?? 0,
    count(ranges=full) {
      let total=0
      for (const {first,count} of ranges) total+=prefix(first+count)-prefix(first)
      return total/3
    }
  }
  return prepass
}

export function readPixels(gl) {
  const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4)
  gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('WebGL readback failed')
  return pixels
}

export function countIDs(pixels, draws) {
  const counts = new Map(draws.map(d => [d.code, 0]))
  for (let i = 0; i < pixels.length; i += 4) {
    const code = (pixels[i] << 16) | (pixels[i+1] << 8) | pixels[i+2]
    if (!code) continue
    if (!counts.has(code)) throw new Error('Unmapped ID ' + hex(code))
    counts.set(code, counts.get(code) + 1)
  }
  return draws.map(d => ({ id: d.id, color: hex(d.code), pixels: counts.get(d.code) }))
}
