// Compile immutable scene data once. Cameras, lighting and animation uniforms
// remain live. Keep source order even when primitives overlap at the same depth.
export const instanceStride = 23
export const instanceLayout = [
  ['basisX',0,4], ['basisY',4,4], ['basisZ',8,4], ['translation',12,4],
  ['paint',16,4], ['identifier',20,3]
]
// Two complete records still fit the WebGL2 minimum of 16 attributes
// (2 vertex + 12 instance) and the maximum 255-byte stride.
const repeated = (layout,stride) => [...layout, ...layout.map(([name,offset,size]) =>
  [name+'B',offset+stride,size])]
export const pairLayout = repeated(instanceLayout,instanceStride)
const modelLayout = instanceLayout.slice(0,4)
const paintLayout = [['paint',0,4], ['identifier',4,3]]
export const trackedLayouts = [
  {models:modelLayout, materials:paintLayout},
  {models:repeated(modelLayout,16), materials:repeated(paintLayout,7)}
]

function instances(draws, start, end, separate) {
  // Tracked draws stream only the matrices. Colors and IDs are immutable.
  const data = new Float32Array((end-start)*(separate ? 16 : instanceStride))
  const materials = separate ? new Float32Array((end-start)*7) : data
  for (let i = start; i < end; i++) {
    const d = draws[i], index = i-start
    data.set(d.matrix, index*(separate ? 16 : instanceStride))
    const offset = separate ? index*7 : index*instanceStride+16
    materials.set(d.color, offset)
    materials[offset+3] = Number(d.unlit)
    materials.set(d.idColor, offset+4)
  }
  return {instances:data, materials:separate ? materials : undefined}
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

// An ABAB... sequence can instance a single AB mesh. Never sort by shape:
// equal-depth ties and object IDs must see the original primitive order.
const pairedShapes = new Set(['box','sphere','plane'])
function pairEnd(draws,start) {
  if (start+8>draws.length) return start
  const a=draws[start].shape, b=draws[start+1].shape
  if (a===b || !pairedShapes.has(a) || !pairedShapes.has(b)) return start
  let end=start+2
  while (end+1<draws.length && draws[end].shape===a && draws[end+1].shape===b) end+=2
  return end-start>=8 ? end : start
}

function pairMesh(geometry,draws,start) {
  const {vertices,indices} = merge(geometry,draws,start,start+2,6)
  const first = geometry.get(draws[start].shape).vertices.length
  // normal.w selects the corresponding record. Ordinary vec3 normals
  // supplied to this shader have w=1 automatically.
  const tagged = new Float32Array(vertices.length/6*7)
  for (let i=0,j=0; i<vertices.length; i+=6,j+=7) {
    for (let k=0;k<6;k++) tagged[j+k]=vertices[i+k]
    tagged[j+6]=i<first ? 1 : 0
  }
  return {vertices:tagged,indices,paired:true}
}

export function compileDraws(world, draws, pairRuns=false) {
  // Custom surfaces must explicitly guarantee that vertex data encodes all
  // per-object state and that rebasing indices is safe for their shaders.
  if (world.surface && !world.surface.mergeable) return { ...world, commands:draws }
  const instanced = !world.surface
  const pairs = instanced && pairRuns ? new Map() : null
  const geometry = instanced && !pairs ? world.geometry : new Map()
  const commands = []
  let triangles = 0, bytes = 0
  for (let i = 0; i < draws.length;) {
    const first = draws[i]
    let end = i + 1
    while (end < draws.length && (instanced ? first.shape === draws[end].shape :
      compatible(first, draws[end]))) end++
    if (instanced) {
      let shape=first.shape
      const stop = pairs && end===i+1 ? pairEnd(draws,i) : i
      if (stop>i) {
        end=stop
        const key=shape+'+'+draws[i+1].shape
        if (!pairs.has(key)) {
          const mesh=pairMesh(world.geometry,draws,i)
          pairs.set(key,Symbol(key))
          geometry.set(pairs.get(key),mesh)
          bytes+=mesh.vertices.byteLength+mesh.indices.byteLength
        }
        shape=pairs.get(key)
      } else if (pairs) geometry.set(shape,world.geometry.get(shape))
      const streams = instances(draws, i, end, pairRuns && world.trackedTransforms)
      commands.push({ ...first, shape, ...streams, count:end - i })
      bytes += (end-i)*instanceStride*4
      triangles += geometry.get(shape).indices.length / 3 * (end - i) / (stop>i ? 2 : 1)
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
  return { ...world, geometry, commands, instanced, paired:!!pairs?.size,
    batch: { strategy:instanced ? 'instanced' : 'merged', sourceDraws:draws.length,
      draws:commands.length, triangles, bytes } }
}
