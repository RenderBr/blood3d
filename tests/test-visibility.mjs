import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Box3, Frustum, Matrix4, Vector3 } from 'three'
import { buildRunner } from '../tools/runner.mjs'
import { loadWorld } from '../web/world.js'
import { compileDraws } from '../web/batches.js'
import { compileFullVisibility } from '../web/visibility.js'
import { streetGeometry } from '../web/street/city.js'
import { period, shot } from '../web/street/motion.js'

const identity = new Matrix4().elements
const camera = {view:identity, projection:identity}
function fixture(points, meta = () => ({padding:0})) {
  return groupedFixture(points.map(p=>[p]),meta)
}
function groupedFixture(groups, meta) {
  const draws = groups.map((_, shape) => ({shape}))
  const geometry = new Map(groups.map((points,i) => [i, {
    vertices:new Float32Array(points.flatMap(p=>[99,...p,99,...p,99,...p])),
    indices:Uint16Array.from({length:points.length*3},(_,k)=>k)
  }]))
  const surface = {
    stride:4, attributes:[['position',1,3]], mergeable:true,
    visibility:draw => ({mesh:geometry.get(draw.shape), ...meta(draw.shape)})
  }
  const plan=compileDraws({geometry,surface},draws)
  return compileFullVisibility(plan,draws)
}

// An element exactly on the clipping boundary must remain present. Animated
// geometry must survive if its padded bounds can enter from any direction.
for (const axis of [0,1,2]) for (const sign of [-1,1]) {
  const points=[1,1.125,1.125,4].map(x=>[0,1,2].map(i=>i===axis ? sign*x : 0))
  const select=fixture(points,i=>i===3 ? {} : {padding:i===1 ? .125 : 0})
  assert.deepEqual(select(camera).ranges,[{first:0,count:6},{first:9,count:3}])
  assert.equal(select({view:identity,projection:identity.map(()=>NaN)}).triangles,4)
}
assert.equal(fixture([[0,0,0]],()=>({})),undefined)
assert.equal(fixture([[2,0,0]])(camera).triangles,0)
assert.equal(fixture([[NaN,0,0]]),undefined)
for (const padding of [
  -1,NaN,Infinity,null,'bad',[0,0],[0,0,0,0],[0,-1,0],[0,0,NaN],[0,'0',0]
]) {
  assert.equal(fixture([[1,0,0]],()=>({padding})),undefined)
}
// Children must cover their parent exactly, using mesh-relative offsets.
const group = [[2,0,0],[0,0,0],[0,1.125,0],[1.125,0,0]]
const cycle = {end:12}
cycle.parts=[cycle]
for (const parts of [
  [null], 'bad', {end:12}, [{end:12,parts:{end:12}}],
  [{end:1},{end:12}], [{end:0},{end:12}], [{end:6},{end:6},{end:12}],
  [{end:9}], [{end:15}], [{end:NaN}], [{end:6,parts:[{end:9}]},{end:12}],
  [{end:6},{end:12,parts:[{end:3},{end:12}]}], [cycle]
]) {
  assert.equal(groupedFixture([group],()=>({padding:0,parts})),undefined)
}
// First draw stays visible. Of the second mesh's four triangles, only
// the origin and the one reaching the Y plane through padding survive.
const nested=groupedFixture([[[5,0,0]],group],i=>i===0 ? {} : {
  padding:[0,.125,0],
  parts:[{end:6,parts:[{end:3},{end:6}]},{end:12,parts:[{end:9},{end:12}]}]
})
assert.deepEqual(nested(camera).ranges,[{first:0,count:3},{first:6,count:6}])
const alternating=fixture(Array.from({length:160},(_,i)=>[i%2 ? 0 : 2,0,0]))
// Even when small gaps tie at the cutoff the last, largest gap must be kept.
const many=Array.from({length:160},(_,i)=>[i%2 ? 2 : 0,0,0])
many.push([2,0,0],[2,0,0],[0,0,0])
const largeGap=fixture(many)
for (const multi of [false,true]) {
  const cap=multi ? 64 : 32
  const selection=alternating(camera,1024,multi)
  assert(selection.ranges.length<=cap)
  assert.equal(selection.triangles,160-(cap-1))
  for(let i=3;i<480;i+=6) assert(selection.ranges.some(r=>r.first<=i && r.first+r.count>i))
  const limited=largeGap(camera,1024,multi)
  assert.equal(limited.triangles,many.length-(cap-2)-3)
  assert.equal(limited.ranges.length,cap)
  assert.deepEqual(limited.ranges.at(-1),{first:162*3,count:3})
}

// Preserve source order and choose the longest marked draw run. An invisible
// middle section splits the run into multiple non-contiguous index ranges.
const marked=fixture([[0,0,0],[0,0,0],[0,0,0],[0,0,0],[2,0,0],[0,0,0],[0,0,0]],
  i=>({padding:0,specialize:i===0 || (i>=3 && i<=5)}))
assert.deepEqual(marked.specialized,{first:9,count:9})
const split=marked(camera,1024,true)
assert.deepEqual(split.ranges,[{first:0,count:9},{first:9,count:3},{first:15,count:3},{first:18,count:3}])
assert.deepEqual([split.variantBegin,split.variantEnd],[1,3])
assert.equal(split.triangles,6)
assert.deepEqual(marked(camera,1024,false).ranges,[{first:0,count:12},{first:15,count:6}])
const hidden=fixture([[0,0,0],[2,0,0]],i=>({padding:0,specialize:i===1}))
assert.equal(hidden(camera,1024,true).variantEnd,0)
const binary=readFileSync(buildRunner('bench/street','report'))
const world=await loadWorld('data:application/wasm;base64,'+binary.toString('base64'))
try {
  const {geometry,draws,ground}=streetGeometry(world.scene)
  world.geometry=geometry
  world.surface={stride:10,mergeable:true,visibility(draw){
    const mesh=geometry.get(draw.shape)
    if (mesh.vertices[9]>=1000) return {mesh}
    const parts=mesh.branches?.map(branch=>({
      end:branch.end,
      parts:[{end:branch.leaves[0].twig},
        ...branch.leaves.map(leaf=>({end:leaf.offset+leaf.count*6}))]
    }))
    return {mesh,padding:[.207,.043,.092],parts,specialize:!!parts}
  }}
  const plan=compileDraws(world,draws)
  assert.equal(compileFullVisibility(world,draws),undefined)
  assert.equal(compileFullVisibility({...plan,selectRanges:()=>{}},draws),undefined)
  const select=compileFullVisibility(plan,draws)

  // Independent Three.js oracle. Treat every rig as visible and test each
  // trunk and leaf cluster independently of the parent's hierarchy.
  let cursor=0
  const blocks=[]
  const point=new Vector3()
  const wind=new Vector3(.207,.043,.092)
  for (const draw of draws) {
    const {vertices,indices,branches}=geometry.get(draw.shape)
    const stops=branches?.flatMap(({leaves,end})=>[
      ...leaves.map(leaf=>leaf.twig),end
    ]) ?? [indices.length]
    let begin=0
    for (const end of stops) {
      const box=new Box3()
      let rig=false
      for (let i=begin; i<end; i++) {
        const k=10*indices[i]
        rig ||= vertices[k+9]>=1000
        box.expandByPoint(point.fromArray(vertices,k))
      }
      blocks.push({first:cursor+begin,end:cursor+end,box:rig ? null : box.expandByVector(wind)})
      begin=end
    }
    assert.equal(begin,indices.length)
    cursor+=indices.length
  }
  geometry.clear()
  const frustum=new Frustum(), clip=new Matrix4(), view=new Matrix4()
  function check(frame,multi) {
    frustum.setFromProjectionMatrix(clip.fromArray(frame.projection).multiply(view.fromArray(frame.view)))
    const {ranges,triangles}=select(frame,1024,multi)
    let previous=0,total=0
    for (const {first,count} of ranges) {
      assert(first>=previous && first%3===0 && count>0 && count%3===0)
      previous=first+count
      assert(previous<=cursor)
      total+=count
    }
    assert.equal(total,triangles*3)
    let interval=0
    for (const block of blocks) {
      if (block.box && !frustum.intersectsBox(block.box)) continue
      while (interval<ranges.length && ranges[interval].first+ranges[interval].count<=block.first) interval++
      const r=ranges[interval]
      assert(r && r.first<=block.first && r.first+r.count>=block.end)
    }
    return {triangles,calls:ranges.length}
  }
  for (const multi of [false,true]) {
    let min=Infinity, max=0, maxCalls=0
    for (let i=0; i<period*5; i++) {
      const {triangles,calls}=check(shot(world,.75,i/5,ground),multi)
      min=Math.min(min,triangles)
      max=Math.max(max,triangles)
      maxCalls=Math.max(maxCalls,calls)
    }
    assert(maxCalls<=(multi ? 64 : 32) && min>0 && min<max && max<=cursor/3)
    console.log('Full-detail range selection passed',period*5,'camera poses',{multi,min,max,original:cursor/3,maxCalls})
  }
} finally { world.dispose() }
