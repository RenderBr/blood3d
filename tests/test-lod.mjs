import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildRunner } from '../tools/runner.mjs'
import { loadWorld } from '../web/world.js'
import { compileDraws } from '../web/batches.js'
import { streetGeometry } from '../web/street/city.js'
import { shot,period } from '../web/street/motion.js'
import { compileVisibility, detailLevel, frustum, visible } from '../web/street/lod.js'

const identity=Float32Array.from({length:16},(_,i)=>Number(i%5===0))
const camera={view:identity,projection:identity}
const box={x:0,y:0,z:0,a:.25,b:.25,c:.25}
const planes=frustum(camera)
for (const axis of ['x','y','z']) for(const sign of [-1,1]) {
  assert(visible(planes,{...box,[axis]:1.25*sign}))
  assert(!visible(planes,{...box,[axis]:1.4*sign}))
}
assert.deepEqual([5,10,20,50,100].map(z=>detailLevel(camera,{...box,z:-z},1000)),[0,1,2,3,4])
assert(detailLevel(camera,{...box,z:-10},2000)<detailLevel(camera,{...box,z:-10},1000))

const binary=readFileSync(buildRunner('bench/street','report'))
const world=await loadWorld('data:application/wasm;base64,' + binary.toString('base64'))
const {geometry,draws,ground}=streetGeometry(world.scene)
world.geometry=geometry
world.surface={stride:10,mergeable:true}
const full=compileDraws(world,draws)
const lod=compileVisibility(full,world,draws)
const mesh=lod.geometry.get(0)
for(const i of mesh.indices) assert(i<mesh.vertices.length/10)
const select=t=>lod.selectRanges(shot(world,.75,t,ground),1024)
assert.deepEqual(select(0),select(period))
const tiers=new Set()
let culled=false
for(let i=0;i<period*5;i++){
  const t=i/5, c=shot(world,.75,t,ground)
  const frame=select(t)
  const exact=lod.selectRanges({...c,cullOnly:true},1024)
  assert(frame.triangles>0 && frame.triangles<=exact.triangles && exact.triangles<=full.batch.triangles)
  assert.equal(frame.triangles,frame.ranges.reduce((n,r)=>n+r.count/3,0))
  const sorted=frame.ranges.slice().sort((a,b)=>a.first-b.first)
  let end=0
  for(const {first,count} of sorted){
    assert(first>=end && first%3===0 && count>0 && count%3===0)
    end=first+count
    assert(end<=mesh.indices.length)
  }
  frame.levels.forEach((n,i)=>{if(n)tiers.add(i)})
  if(frame.culled && frame.hiddenBranches) culled=true
}
assert.equal(tiers.size,5)
assert(culled)
world.dispose()
console.log('Frustum boundaries, projected detail, indices and draw ranges across 480 camera positions passed')
