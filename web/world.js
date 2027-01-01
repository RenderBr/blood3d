import { instanceLayout, instanceStride } from './batches.js'
import { makeFast } from './fast.js'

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
  const e = instance.exports
  e.__wasm_call_ctors?.()
  function alloc(bytes) {
    const ptr = e.blood_alloc(bytes, 16) >>> 0
    if (!ptr) throw new Error('Wasm allocation failed')
    return ptr
  }
  function readReport() {
    const size = e.report(0, 0) >>> 0
    const ptr = alloc(size)
    if (e.report(ptr, size) !== size) throw new Error('Scene changed while loading')
    const text = new TextDecoder().decode(new Uint8Array(e.memory.buffer, ptr, size))
    e.blood_free(ptr, size)
    return JSON.parse(text)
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
  function camera(aspect, pose = poses.home) {
    new Float32Array(e.memory.buffer, input, length).set([
      ...c.eye, ...c.target, ...c.up, c.fov_y, c.near, c.far, aspect, ...pose, ...fit
    ])
    e.camera_frame(input, length, output, 35)
    const values = new Float32Array(e.memory.buffer, output, 35)
    if (!values.every(Number.isFinite)) throw new Error('Invalid camera frame')
    return { view: values.slice(0, 16), projection: values.slice(16, 32), eye: values.slice(32) }
  }
  return { scene, geometry, camera, dispose() {
    e.blood_free(input, length * 4)
    e.blood_free(output, 35 * 4)
  } }
}

export function drawsFor(scene) {
  return scene.objects.filter(o => o.shape !== 'group').map((o, i) => {
    if (i >= 0xffffff) throw new Error('Too many objects for RGB IDs')
    // Odd multiplier gives a permutation of RGB24. Black is reserved for empty space.
    const code = Math.imul(i + 1, 0x9e3779) & 0xffffff
    const matrix = Float32Array.from(o.world, (x, j) => j < 12 ? x * o.dimensions[j >> 2] : x)
    return { id: o.id, shape: o.shape, matrix, code, idColor: rgb(code),
      color: rgb(o.color), unlit: o.material === 'unlit' }
  })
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
in vec3 normal;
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
#endif
  worldNormal = transpose(inverse(mat3(modelMatrix))) * normal;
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

export function programFor(gl, shaders = { vertexShader, fragmentShader }) {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, shaders.vertexShader], [gl.FRAGMENT_SHADER, shaders.fragmentShader]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, '#version 300 es\n' + source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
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

export function makeRenderer(canvas, world, draws = drawsFor(world.scene)) {
  const gl = context(canvas, world.surface?.antialias)
  // A single instance needs no per-instance stream. Reuse the ordinary
  // uniform shader for these draws without reordering the compiled plan.
  const source = world.commands ?? draws
  const instanced = world.instanced && source.some(d => d.count > 1)
  const cullSolids = world.instanced && world.cullFaces !== false
  const mixed = instanced && source.some(d => d.count === 1)
  const program = programFor(gl, shadersFor({...world, instanced}))
  const uniform = name => gl.getUniformLocation(program, name)
  const view = uniform('viewMatrix'), projection = uniform('projectionMatrix')
  const idPass = uniform('ids')
  gl.useProgram(program)
  const surface = world.surface?.bind(gl, program)
  gl.disable(gl.CULL_FACE)
  gl.disable(gl.BLEND)
  gl.depthMask(true)
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  const light = world.scene.lighting
  const clear = rgb(light.background)
  gl.uniform3fv(uniform('towardLight'), light.toward_light)
  gl.uniform2f(uniform('intensity'), light.ambient, light.directional)
  const single = mixed ? programFor(gl) : program
  const location = name => gl.getUniformLocation(single,name)
  const singleView = location('viewMatrix'), singleProjection = location('projectionMatrix')
  const singleModel = location('modelMatrix'), singleTint = location('tint'), singleUnlit = location('unlit')
  if (mixed) {
    gl.useProgram(single)
    gl.uniform3fv(location('towardLight'), light.toward_light)
    gl.uniform2f(location('intensity'), light.ambient, light.directional)
    gl.useProgram(program)
  }
  const meshes = new Map()
  for (const [shape, {vertices, indices}] of world.geometry) {
    const vbo = gl.createBuffer(), ibo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
    meshes.set(shape, { vbo, ibo, count:indices.length, type:indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT })
  }
  function layout(attributes, stride, divisor, shader = program) {
    for (const [name, offset, size] of attributes) {
      const attribute = gl.getAttribLocation(shader, name)
      gl.enableVertexAttribArray(attribute)
      gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, 4 * stride, 4 * offset)
      if (divisor) gl.vertexAttribDivisor(attribute, divisor)
    }
  }
  const arrays = new Map()
  const commands = source.map(d => {
    const mesh = meshes.get(d.shape)
    const batch = instanced && d.count > 1
    const shader = batch ? program : single
    const bounds = cullSolids ? solidBounds(world.geometry.get(d.shape), d) : null
    const key = batch ? d.instances : mesh
    if (arrays.has(key)) return { d, mesh, batch, bounds, vao:arrays.get(key).vao }
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo)
    layout(world.surface?.attributes ?? [['position',0,3], ['normal',3,3]], world.surface?.stride ?? 6, 0, shader)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo)
    const buffer = batch ? gl.createBuffer() : null
    if (buffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, d.instances, gl.STATIC_DRAW)
      layout(instanceLayout, instanceStride, 1)
    }
    arrays.set(key, { vao, buffer })
    return { d, mesh, batch, bounds, vao }
  })
  const stats = { direct:commands.filter(c=>!c.batch).length, calls:commands.length, triangles:commands.reduce((n,{mesh,d}) =>
    n + mesh.count / 3 * (d.count ?? 1), 0) }
  const fast = makeFast(gl, world, draws)
  const exactStats = { direct:stats.direct, calls:stats.calls, triangles:stats.triangles, path:'exact' }
  const select = world.selectRanges
  const multi = select && gl.getExtension('WEBGL_multi_draw')
  let counts = new Int32Array(0), offsets = new Int32Array(0)
  let width = 0, height = 0, cleared = null, culled = false
  // Object IDs and settled or saved frames use the exact path, which shares
  // its vertex math with the reference renderer. Other frames may take the
  // fast path. It differs by isolated pixels along edges.
  function draw(camera, ids = false, exact = false) {
    if (width !== canvas.width || height !== canvas.height) {
      width = canvas.width
      height = canvas.height
      gl.viewport(0, 0, width, height)
    }
    if (cleared !== ids) {
      cleared = ids
      gl.clearColor(...(ids ? [0, 0, 0] : clear), 1)
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    if (fast) {
      if (!ids && !exact && fast.prepare(camera, height)) {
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
    for (const {d,mesh,vao,batch,bounds} of commands) {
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
        gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, mesh.type, 0, d.count)
        continue
      }
      if (singleModel) gl.uniformMatrix4fv(singleModel, false, d.matrix)
      if (singleTint) gl.uniform3fv(singleTint, ids ? d.idColor : d.color)
      if (singleUnlit) gl.uniform1i(singleUnlit, ids || d.unlit)
      if (select) {
        const selection = select(camera, canvas.height)
        const {ranges,triangles} = selection
        stats.calls = ranges.length
        stats.triangles = triangles
        stats.selection = selection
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
          multi.multiDrawElementsWEBGL(gl.TRIANGLES, counts, 0, mesh.type, offsets, 0, ranges.length)
        } else {
          for (const range of ranges) gl.drawElements(gl.TRIANGLES, range.count, mesh.type, range.first*stride)
        }
        stats.submissions = multi && ranges.length ? 1 : ranges.length
      } else gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0)
    }
    if (culling) gl.disable(gl.CULL_FACE)
    if (active !== program) gl.useProgram(program)
  }
  function dispose() {
    fast?.dispose()
    surface?.dispose()
    gl.bindVertexArray(null)
    for (const {vao,buffer} of arrays.values()) {
      gl.deleteVertexArray(vao)
      if (buffer) gl.deleteBuffer(buffer)
    }
    arrays.clear()
    for (const m of meshes.values()) {
      gl.deleteBuffer(m.vbo)
      gl.deleteBuffer(m.ibo)
    }
    meshes.clear()
    gl.useProgram(null)
    if (mixed) gl.deleteProgram(single)
    gl.deleteProgram(program)
  }
  return { gl, draws, stats, fast:!!fast, selectRanges:select, draw, dispose, meshCount: meshes.size }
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
