import assert from 'node:assert/strict'
import { solidBounds, cullNear, canCullFaces } from '../web/world.js'
import { compileDraws, instanceStride } from '../web/batches.js'

const matrix = Float32Array.from({length:16}, (_,i) => Number(i%5===0))
const triangle = {vertices:new Float32Array([0,0,0,1,0,0,0,1,0]), indices:new Uint16Array([0,1,2])}
const geometry = new Map([['one',triangle],['two',triangle]])
const plain = {geometry}
const list = ['one','one','two','one'].map((shape,i) => ({
  id:String(i), shape, matrix:matrix.slice(), color:[1,0,0], idColor:[0,0,i/4], unlit:false
}))
list[1].matrix[12] = 7
list[1].color = [0,1,0]
list[1].unlit = true
const plan = compileDraws(plain,list)
assert.deepEqual(plan.commands.map(c=>[c.shape,c.count]),[['one',2],['two',1],['one',1]])
assert.equal(plan.batch.triangles,4)
assert.equal(plan.commands[0].instances[instanceStride+12],7)
assert.deepEqual([...plan.commands[0].instances.slice(instanceStride+16)], [0,1,0,1,0,0,.25])
assert.equal(compileDraws(plain,[]).commands.length,0)

// A repeated pair retains both source records per instance, including an
// odd trailing shape that cannot be grouped. Static plans remain unchanged.
{
  const primitive={vertices:new Float32Array(3*6),indices:triangle.indices}
  const builtins={geometry:new Map([['box',primitive],['plane',primitive]])}
  const sequence=Array.from({length:9},(_,i)=>({
    ...list[0],shape:i%2?'plane':'box',idColor:[i/255,0,0]
  }))
  assert.equal(compileDraws(builtins,sequence).commands.length,9)
  assert.equal(compileDraws(builtins,sequence.slice(0,7),true).commands.length,7)
  const mixed=compileDraws(builtins,sequence,true)
  assert.deepEqual(mixed.commands.map(d=>d.count),[8,1])
  assert.equal(mixed.batch.triangles,9)
  const tracked = compileDraws({...builtins,trackedTransforms:true},sequence,true)
  const pair = tracked.commands[0]
  assert.equal(pair.instances.length,8*16)
  assert.equal(pair.materials.length,8*7)
  assert.equal(tracked.batch.bytes,mixed.batch.bytes)
  for(let i=0;i<8;i++) {
    assert.deepEqual(pair.instances.slice(i*16,(i+1)*16),sequence[i].matrix)
    assert.equal(pair.materials[i*7+4],Math.fround(i/255))
  }
  const mesh=mixed.geometry.get(mixed.commands[0].shape)
  assert.deepEqual([...mesh.indices],[0,1,2,3,4,5])
  assert.deepEqual([...mesh.vertices.filter((_,i)=>i%7===6)],[1,1,1,0,0,0])
  for (let i=0;i<8;i++) assert.equal(mixed.commands[0].instances[i*instanceStride+20],Math.fround(i/255))
}

// Only explicitly mergeable surfaces may coalesce distinct meshes. Per-object
// differences must break the run, even when two compatible draws follow it.
const custom = {geometry,surface:{stride:3,mergeable:true}}
const a = {...list[0],idColor:undefined}
const b = {...a,shape:'two',matrix:matrix.slice(),color:a.color.slice()}
const merged = compileDraws(custom,[a,b])
assert.equal(merged.commands.length,1)
assert.deepEqual([...merged.geometry.get(0).indices],[0,1,2,3,4,5])
assert.deepEqual([...merged.geometry.get(0).vertices],[...triangle.vertices,...triangle.vertices])
for (const change of [{idColor:[0,1,0]}, {color:[0,1,0]}, {matrix:list[1].matrix}, {unlit:true}]) {
  assert.equal(compileDraws(custom,[a,{...b,...change},b,a]).commands.length,3)
}
assert.equal(compileDraws({...custom,surface:{stride:3}},[a,b]).commands.length,2)
const large = { vertices:new Float32Array(65533*3), indices:new Uint16Array([0,1,65532]) }
const wide = compileDraws({...custom,geometry:new Map([['one',large],['two',triangle]])},[a,b])
assert(wide.geometry.get(0).indices instanceof Uint32Array)
assert.equal(wide.geometry.get(0).indices.at(-1),65535)
assert.equal(geometry.size,2)
// Culling must never erase the inside of a clipped solid, mirrored
// geometry, a two-sided plane, or a visible instance in a mixed run.
const cube = {halfExtent:.5}
const front = matrix.slice()
front[14] = -4
const projection = Float32Array.from([1,0,0,0, 0,1,0,0, 0,0,-1.1,-1, 0,0,-2.1,0])
const near = cullNear({view:matrix,projection})
assert(Math.abs(near-1)<1e-6)
const closed = solidBounds(cube,{matrix:front})
assert.deepEqual(closed,{min:[-.5,-.5,-4.5],max:[.5,.5,-3.5]})
assert(canCullFaces(closed,matrix,near))
const view = matrix.slice()
view[14] = 2.5
assert(!canCullFaces(closed,view,near))
view[14] = 4
assert(!canCullFaces(closed,view,near))
assert.equal(solidBounds({}, {matrix:front}),null)
const mirrored = front.slice()
mirrored[0] = -1
assert.equal(solidBounds(cube,{matrix:mirrored}),null)
assert(!cullNear({view:mirrored,projection}))
assert(!cullNear({view:matrix,projection:matrix}))
const run = new Float32Array(instanceStride*2)
run.set(front)
run.set(matrix,instanceStride)
assert(!canCullFaces(solidBounds(cube,{instances:run}),matrix,near))
run.set(mirrored,instanceStride)
assert.equal(solidBounds(cube,{instances:run}),null)
console.log('Solid bounds, near clipping, open meshes, reflections and multi-instance safety passed')
console.log('Batch ordering, instance data, merge barriers and index widening passed')
