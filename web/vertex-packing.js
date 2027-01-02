// Opt-in for immutable, interleaved float meshes. A surface declares the
// first attribute to replace and reserves one vertex sampler unit. In the
// BLOOD3D_PACKED shader variant, read these attributes in declaration order
// with blood3dAttribute(0), blood3dAttribute(1), ... (one vec4 per attribute).
// No positions or indices are reordered, so precomputed draw ranges survive.
const vertexDictionaries = new WeakMap()

function packRows(vertices, stride, keep, sizes, width, maxHeight) {
  const rows = vertices.length / stride
  const slots = sizes.length
  const retained = keep + 1
  const rowBytes = slots * 16
  // Quit early on high-entropy data. A float attribute can address at most
  // 2^24 consecutive integral row IDs. Never exceed the device's limits.
  const available = vertices.byteLength - rows * retained * 4
  const capacity = Math.min(2**24, Math.floor(width * maxHeight / slots), Math.floor(available / rowBytes))
  if (capacity < 1) return null
  const bits = new Uint32Array(vertices.buffer, vertices.byteOffset, vertices.length)
  const table = new Uint32Array(2 ** Math.ceil(Math.log2(capacity * 2)))
  const mask = table.length - 1
  const offsets = new Uint32Array(capacity)
  const packed = new Float32Array(rows * retained)
  const raw = new Uint32Array(packed.buffer)
  let entries = 0
  for (let i=0, dst=0; i<bits.length; i+=stride) {
    for (let j=0; j<keep; j++) raw[dst++] = bits[i+j]
    let hash = 2166136261
    for (let j=keep; j<stride; j++) hash = Math.imul(hash ^ bits[i+j], 16777619)
    let at = (hash ^ (hash >>> 16)) & mask
    // Compare every word on collision. Even signed zeros remain distinct.
    while (table[at]) {
      const previous = offsets[table[at]-1]
      let j = keep
      while (j < stride && bits[previous+j] === bits[i+j]) j++
      if (j === stride) break
      at = (at + 1) & mask
    }
    if (!table[at]) {
      if (entries === capacity) return null
      offsets[entries] = i
      table[at] = ++entries
    }
    packed[dst++] = table[at] - 1
  }
  width = Math.min(width, entries * slots)
  const height = Math.ceil(entries * slots / width)
  if (width * height * 16 >= available) return null
  const data = new Float32Array(width * height * 4)
  const words = new Uint32Array(data.buffer)
  for (let i=0; i<entries; i++) {
    let src = offsets[i] + keep
    for (let slot=0; slot<slots; slot++) {
      const dst = (i * slots + slot) * 4
      for (let j=0; j<sizes[slot]; j++) words[dst+j] = bits[src++]
    }
  }
  return {packed, data, width, height, entries}
}

function dictionarySurface(surface, dictionary, first, keep, unit) {
  const {data, width, height} = dictionary
  const slots = surface.attributes.length - first
  const attributes = surface.attributes.slice(0, first)
  attributes.push(['blood3dRow', keep, 1])
  // Addresses are nonnegative. Power-of-two rows can use a mask and
  // shift, while small palettes still support arbitrary texture widths.
  const coord = (width & (width-1)) === 0 ?
    `address & ${width-1}, address >> ${Math.log2(width)}` :
    `address % ${width}, address / ${width}`
  const vertexShader = `#define BLOOD3D_PACKED
in highp float blood3dRow;
uniform highp sampler2D blood3dPalette;
highp vec4 blood3dAttribute(highp int slot) {
  highp int address = int(blood3dRow) * ${slots} + slot;
  return texelFetch(blood3dPalette, ivec2(${coord}), 0);
}
` + surface.vertexShader
  return {...surface, vertexShader, attributes, stride:keep+1, vertexPacking:null,
    bind(gl, program, scope) {
      const base = surface.bind(gl, program, scope)
      const texture = scope.texture(data, handle => {
        const previous = gl.getParameter(gl.ACTIVE_TEXTURE)
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, handle)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, data)
        gl.activeTexture(previous)
      })
      gl.uniform1i(gl.getUniformLocation(program, 'blood3dPalette'), unit)
      return {
        activate() {
          const previous = gl.getParameter(gl.ACTIVE_TEXTURE)
          gl.activeTexture(gl.TEXTURE0 + unit)
          gl.bindTexture(gl.TEXTURE_2D, texture)
          gl.activeTexture(previous)
          base?.activate?.()
        },
        update:base?.update?.bind(base) ?? (() => {}),
        dispose:base?.dispose?.bind(base)
      }
    }
  }
}

// The original world remains available to other backends. One packed buffer
// and palette can be used with several index buffers and WebGL contexts.
export function packVertexData(world, gl) {
  const {surface, geometry} = world
  const spec = surface?.vertexPacking
  if (!spec || !surface.mergeable || world.batch?.strategy !== 'merged' ||
      geometry.size !== 1 || world.instanced) return world
  const {stride, attributes} = surface
  if (!Array.isArray(attributes) || !Number.isInteger(stride) || stride<=0) return world
  const {unit} = spec
  const [key, mesh] = geometry.entries().next().value
  const {vertices} = mesh
  if (!(vertices instanceof Float32Array) || !vertices.length || vertices.length % stride ||
      !Number.isInteger(unit) || unit < 0 || unit >= gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) ||
      !gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS)) return world
  const first = attributes.findIndex(([name]) => name === spec.first)
  if (first < 1) return world
  let offset = 0
  for (const [,start,size] of attributes) {
    if (start !== offset || !Number.isInteger(size) || size < 1 || size > 4) return world
    offset += size
  }
  const keep = attributes[first][1]
  if (offset !== stride || stride <= keep + 1) return world
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  if (!limit) return world
  const sizes = attributes.slice(first).map(a => a[2])
  const width = Math.min(2048, limit, vertices.length / stride * sizes.length)
  const layout = [limit, keep, ...sizes].join(',')
  let cache = vertexDictionaries.get(vertices)
  if (!cache) vertexDictionaries.set(vertices, cache = new Map())
  const start = performance.now()
  const cached = cache.has(layout)
  if (!cached) cache.set(layout, packRows(vertices, stride, keep, sizes, width, limit))
  const packMs = performance.now()-start
  const dictionary = cache.get(layout)
  if (!dictionary) return world
  const packed = {...mesh, vertices:dictionary.packed}
  const vertexPackingStats = {packMs, cached, inputBytes:vertices.byteLength, bufferBytes:dictionary.packed.byteLength,
    textureBytes:dictionary.data.byteLength, entries:dictionary.entries,
    outputBytes:dictionary.packed.byteLength + dictionary.data.byteLength}
  return {...world, geometry:new Map([[key, packed]]), vertexPackingStats,
    surface:dictionarySurface(surface, dictionary, first, keep, unit)}
}
