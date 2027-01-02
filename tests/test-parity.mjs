import test from 'node:test'
import assert from 'node:assert/strict'
import { checkVersion, header, inventory, validate } from '../tools/parity-inventory.mjs'

const items = new Map([['three#Box3','three/webgpu#Box3']])
const row = 'three#Box3\tthree/webgpu#Box3\t#4\tpartial\tpartial\tAABB\tscene'
const check = (...lines) => validate([header.join('\t'),...lines].join('\n'),items,new Map([['scene','test']]))
test('reviewed baseline and proof requirements',()=>{
  assert.equal(check(row)[0].proof,'scene')
  assert.throws(()=>checkVersion('0.188.0','0.189.0'),/Review/)
  for (const status of ['shipped','partial','experimental']) {
    assert.throws(()=>check(row.replace('partial\tAABB',status+'\tAABB').replace('scene','-')),/proof/)
  }
  assert.throws(()=>check(row.replace('AABB','-')),/equivalent/)
  assert.throws(()=>check(row.replace('#4','#404')),/issue/)
  assert.throws(()=>check(row.replace('partial','vendor')),/status/)
})
test('inventory drift produces an actionable diff',()=>{
  assert.throws(()=>check(),/\+ three#Box3/)
  assert.throws(()=>check(row,row),/Duplicate/)
  assert.throws(()=>check(row.replace('webgpu','old')),/Alias changed/)
  assert.throws(()=>check(row.replace('Box3','Unknown')),/- three#Unknown/)
})
test('shared exports, distinct implementations, namespaces and aliases',async()=>{
  const entries = await inventory()
  assert.equal(entries.get('three#Box3'),'three/webgpu#Box3')
  assert(entries.has('three/webgpu#PMREMGenerator') && entries.has('three#PMREMGenerator'))
  assert(entries.has('three/tsl#vec3'))
  assert.equal(entries.get('three/addons/capabilities/WebGL.js#default'),'three/addons#WebGL')
  assert.equal(entries.get('three/addons/shaders/BokehShader2.js#BokehShader'),'three/addons#BokehShader2')
  assert.equal(entries.get('three/addons/utils/BufferGeometryUtils.js#mergeGeometries'),'three/addons#BufferGeometryUtils.mergeGeometries')
  assert(entries.has('three/addons/offscreen/offscreen.js'))
  assert(entries.has('three/addons/libs/basis/basis_transcoder.wasm'))
})
