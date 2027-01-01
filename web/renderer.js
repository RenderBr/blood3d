export async function loadScene() {
  const response = await fetch('./scene.wasm')
  if (!response.ok) throw new Error('Missing scene.wasm. Run npm run build.')
  const { instance } = await WebAssembly.instantiateStreaming(response)
  const e = instance.exports
  e.__wasm_call_ctors?.()
  const count = 18
  const size = count * Float32Array.BYTES_PER_ELEMENT
  const ptr = e.blood_alloc(size, 16) >>> 0
  if (!ptr) throw new Error('Blood could not allocate the vertex buffer.')
  if (e.vertices(ptr, count) !== 6) throw new Error('Unexpected vertex count.')
  const xyz = new Float32Array(e.memory.buffer, ptr, count).slice()
  e.blood_free(ptr, size)
  const colors = [0, 1, 2].map(slot => {
    const rgb = e.color(slot)
    return [rgb >> 16, (rgb >> 8) & 255, rgb & 255].map(c => c / 255)
  })
  return { xyz, colors }
}

function createProgram(gl) {
  const program = gl.createProgram()
  function attach(type, source) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader))
    }
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  attach(gl.VERTEX_SHADER, `#version 300 es
    layout(location = 0) in vec3 position;
    void main() { gl_Position = vec4(position, 1.0); }`)
  attach(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    uniform vec3 tint;
    out vec4 pixel;
    void main() { pixel = vec4(tint, 1.0); }`)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program))
  }
  return program
}

function directRenderer(gl, xyz, colors) {
  const vao = gl.createVertexArray()
  const buffer = gl.createBuffer()
  gl.bindVertexArray(vao)
  gl.disable(gl.CULL_FACE)
  gl.disable(gl.BLEND)
  gl.depthMask(true)
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
  const program = createProgram(gl)
  gl.useProgram(program)
  const tint = gl.getUniformLocation(program, 'tint')
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, xyz, gl.STATIC_DRAW)
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
  gl.enableVertexAttribArray(0)
  gl.disable(gl.DITHER)
  gl.depthFunc(gl.LESS)
  gl.clearDepth(1)
  gl.clearColor(...colors[2], 1)
  return {
    draw(nearFirst, depth) {
      if (depth) gl.enable(gl.DEPTH_TEST)
      else gl.disable(gl.DEPTH_TEST)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      for (const slot of nearFirst ? [0, 1] : [1, 0]) {
        gl.uniform3fv(tint, colors[slot])
        gl.drawArrays(gl.TRIANGLES, slot * 3, 3)
      }
    },
    dispose() {
      gl.bindVertexArray(null)
      gl.deleteVertexArray(vao)
      gl.deleteBuffer(buffer)
      gl.useProgram(null)
      gl.deleteProgram(program)
    }
  }
}

export function createRenderer(canvas, { xyz, colors }, three) {
  const gl = canvas.getContext('webgl2', { depth: true, antialias: false, alpha: false })
  if (!gl) throw new Error('WebGL2 is unavailable in this browser.')
  const depthBits = gl.getParameter(gl.DEPTH_BITS)
  if (!depthBits) throw new Error('WebGL2 did not allocate a depth buffer.')
  const extension = gl.getExtension('WEBGL_debug_renderer_info')
  const renderer = gl.getParameter(extension?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
  const engine = three ? three.depthRenderer(canvas, xyz, colors) : directRenderer(gl, xyz, colors)

  function sample(x, y) {
    const pixel = new Uint8Array(4)
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return '#' + Array.from(pixel.subarray(0, 3), c => c.toString(16).padStart(2, '0')).join('')
  }

  function draw(nearFirst, depth) {
    engine.draw(nearFirst, depth)
    // Read the drawing buffer synchronously before the browser composites it.
    const w = canvas.width, h = canvas.height
    const pixels = {
      overlap: sample(w / 2, h / 2),
      near: sample(w / 4, h / 3),
      far: sample(3 * w / 4, 2 * h / 3),
      background: sample(4, 4)
    }
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
      throw new Error('WebGL2 failed while drawing or reading the frame.')
    }
    return { renderer, depthBits, depth, nearFirst, pixels, engine: three ? 'three' : 'blood' }
  }
  return { draw, dispose: engine.dispose }
}
