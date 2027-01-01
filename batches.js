// Compile immutable scene data once. Cameras, lighting and animation uniforms
// remain live. Keep source order even when primitives overlap at the same depth.
export const instanceStride = 23
export const instanceLayout = [
  ['basisX',0,4], ['basisY',4,4], ['basisZ',8,4], ['translation',12,4],
  ['paint',16,4], ['identifier',20,3]
]

function instances(draws, start, end) {
  const data = new Float32Array((end - start) * instanceStride)
  for (let i = start; i < end; i++) {
    const d = draws[i], offset = (i - start) * instanceStride
    data.set(d.matrix, offset)
    data.set(d.color, offset + 16)
    data[offset + 19] = Number(d.unlit)
    data.set(d.idColor, offset + 20)
  }
  return data
}

function merge(geometry, draws, start, end, stride) {
  let floats = 0, count = 0
  for (let i = start; i < end; i++) {
    const mesh = geometry.get(draws[i].shape)
    floats += mesh.vertices.length
    count += mesh.indices.length
  }
  const vertices = new Float32Array(floats)
  // WebGL2 reserves the largest index for primitive restart.
  const indices = floats / stride > 65535 ? new Uint32Array(count) : new Uint16Array(count)
  let offset = 0, cursor = 0
  for (let i = start; i < end; i++) {
    const mesh = geometry.get(draws[i].shape)
    const base = offset / stride
    vertices.set(mesh.vertices, offset)
    for (let j = 0; j < mesh.indices.length; j++) indices[cursor++] = base + mesh.indices[j]
    offset += mesh.vertices.length
  }
  return { vertices, indices }
}

const equal = (a,b) => a === b || (a && b && a.length === b.length && a.every((x,i) => x === b[i]))
function compatible(a,b) {
  return a.unlit === b.unlit && equal(a.matrix,b.matrix) &&
    equal(a.color,b.color) && equal(a.idColor,b.idColor)
}

export function compileDraws(world, draws) {
  // Custom surfaces must explicitly guarantee that vertex data encodes all
  // per-object state and that rebasing indices is safe for their shaders.
  if (world.surface && !world.surface.mergeable) return { ...world, commands:draws }
  const instanced = !world.surface
  const geometry = instanced ? world.geometry : new Map()
  const commands = []
  let triangles = 0, bytes = 0
  for (let i = 0; i < draws.length;) {
    const first = draws[i]
    let end = i + 1
    while (end < draws.length && (instanced ? first.shape === draws[end].shape :
      compatible(first, draws[end]))) end++
    if (instanced) {
      const data = instances(draws, i, end)
      commands.push({ ...first, instances:data, count:end - i })
      bytes += data.byteLength
      triangles += world.geometry.get(first.shape).indices.length / 3 * (end - i)
    } else {
      const shape = commands.length
      const mesh = end === i + 1 ? world.geometry.get(first.shape) :
        merge(world.geometry, draws, i, end, world.surface.stride)
      geometry.set(shape, mesh)
      commands.push({ ...first, shape })
      triangles += mesh.indices.length / 3
      bytes += mesh.vertices.byteLength + mesh.indices.byteLength
    }
    i = end
  }
  return { ...world, geometry, commands, instanced,
    batch: { strategy:instanced ? 'instanced' : 'merged', sourceDraws:draws.length,
      draws:commands.length, triangles, bytes } }
}
