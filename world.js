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
  const e = instance.exports
  e.__wasm_call_ctors?.()
  function alloc(bytes) {
    const ptr = e.blood_alloc(bytes, 16) >>> 0
    if (!ptr) throw new Error('Wasm allocation failed')
    return ptr
  }
  const size = e.report(0, 0) >>> 0
  const ptr = alloc(size)
  if (e.report(ptr, size) !== size) throw new Error('Scene changed while loading')
  const scene = JSON.parse(new TextDecoder().decode(new Uint8Array(e.memory.buffer, ptr, size)))
  e.blood_free(ptr, size)
  if (!scene.camera) throw new Error(JSON.stringify(scene.diagnostics))
  const geometry = new Map()
  for (const [kind, name] of ['box', 'sphere', 'plane'].entries()) {
    if (!scene.objects.some(o => o.shape === name)) continue
    const sizes = e.mesh(kind, 0, 0, 0, 0)
    const n = Number(sizes >> 32n), m = Number(sizes & 0xffffffffn)
    const v = alloc(n * 4), i = alloc(m * 2)
    if (e.mesh(kind, v, n, i, m) !== sizes) throw new Error('Mesh size changed')
    geometry.set(name, {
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
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec3 worldNormal;
void main() {
  worldNormal = transpose(inverse(mat3(modelMatrix))) * normal;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`
export const fragmentShader = `
precision highp float;
in vec3 worldNormal;
uniform vec3 tint, towardLight;
uniform vec2 intensity;
uniform bool unlit;
out vec4 pixel;
void main() {
  if (unlit) {
    pixel = vec4(tint, 1.0);
  } else {
    float light = intensity.x + intensity.y * max(0.0, dot(normalize(worldNormal), towardLight));
    pixel = vec4(tint * pow(light, 1.0/2.2), 1.0);
  }
}`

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

export function makeRenderer(canvas, world, draws = drawsFor(world.scene)) {
  const gl = context(canvas, world.surface?.antialias)
  const program = programFor(gl, world.surface)
  const uniform = name => gl.getUniformLocation(program, name)
  const view = uniform('viewMatrix'), projection = uniform('projectionMatrix')
  const model = uniform('modelMatrix'), tint = uniform('tint'), unlit = uniform('unlit')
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
  const meshes = new Map()
  for (const [shape, {vertices, indices}] of world.geometry) {
    const vao = gl.createVertexArray(), vbo = gl.createBuffer(), ibo = gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
    for (const [name, offset, size] of world.surface?.attributes ?? [['position', 0, 3], ['normal', 3, 3]]) {
      const attribute = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(attribute)
      gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, 4 * (world.surface?.stride ?? 6), 4 * offset)
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
    meshes.set(shape, { vao, vbo, ibo, count: indices.length, type: indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT })
  }
  function draw(camera, ids = false) {
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(...(ids ? [0, 0, 0] : clear), 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.uniformMatrix4fv(view, false, camera.view)
    gl.uniformMatrix4fv(projection, false, camera.projection)
    surface?.update(camera)
    for (const d of draws) {
      const mesh = meshes.get(d.shape)
      gl.bindVertexArray(mesh.vao)
      gl.uniformMatrix4fv(model, false, d.matrix)
      gl.uniform3fv(tint, ids ? d.idColor : d.color)
      gl.uniform1i(unlit, ids || d.unlit)
      gl.drawElements(gl.TRIANGLES, mesh.count, mesh.type, 0)
    }
  }
  function dispose() {
    surface?.dispose()
    gl.bindVertexArray(null)
    for (const m of meshes.values()) {
      gl.deleteVertexArray(m.vao)
      gl.deleteBuffer(m.vbo)
      gl.deleteBuffer(m.ibo)
    }
    meshes.clear()
    gl.useProgram(null)
    gl.deleteProgram(program)
  }
  return { gl, draws, draw, dispose, meshCount: meshes.size }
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
