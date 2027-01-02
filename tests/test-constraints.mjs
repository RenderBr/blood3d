import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { nativeReport, wasmReport } from '../tools/runner.mjs'

function close(actual, expected, label) {
  assert(Math.abs(actual - expected) < 1e-5, label + ' ' + actual + ' vs ' + expected)
}

function verify(folder, angle, scale) {
  const native = nativeReport(folder)
  const wasm = wasmReport(folder)
  assert.deepEqual(native.diagnostics, [])
  assert.deepEqual(wasm.diagnostics, [])
  assert.deepEqual(native.objects.map(o => o.id), wasm.objects.map(o => o.id))
  for (const [i, object] of native.objects.entries()) {
    const pair = wasm.objects[i]
    for (const [a, b] of [[object.world, pair.world], [object.bounds.min, pair.bounds.min], [object.bounds.max, pair.bounds.max]]) {
      a.forEach((v, j) => close(v, b[j], object.id))
    }
  }
  const objects = Object.fromEntries(native.objects.map(o => [o.id, o]))
  const { red, blue, gold, shelf, finial, bird } = objects
  const parent = new Matrix4().compose(new Vector3(), new Quaternion().setFromEuler(new Euler(0, angle, 0)), new Vector3(...scale))
  for (const book of [red, blue, gold]) {
    const half = new Vector3(...book.dimensions).multiplyScalar(0.5)
    const expected = new Box3(half.clone().negate(), half).applyMatrix4(parent).getSize(new Vector3())
    book.bounds.min.forEach((low, i) => close(book.bounds.max[i] - low, expected.getComponent(i), 'transformed size'))
    close(book.bounds.min[1], shelf.bounds.max[1], 'contact')
    close(book.bounds.max[2], shelf.bounds.max[2], 'front edge')
  }
  close(red.bounds.min[0] - shelf.bounds.min[0], 0.12, 'left inset')
  close(shelf.bounds.max[0] - gold.bounds.max[0], 0.12, 'right inset')
  close(blue.bounds.min[0] - red.bounds.max[0], gold.bounds.min[0] - blue.bounds.max[0], 'equal gaps')
  close(finial.bounds.min[0] - red.bounds.max[0], 0.1, 'relative gap')
  const target = new Vector3().fromArray(finial.world, 12).sub(new Vector3().fromArray(bird.world, 12)).normalize()
  close(target.distanceTo(new Vector3().fromArray(bird.world, 8).normalize()), 0, 'local +Z faces the moved target')
  assert.deepEqual(shelf.world, new Matrix4().toArray())
  return objects
}

const original = verify('examples/shelf', 0.13, [1.1, 1, 0.9])
const source = readFileSync('examples/shelf/scene.blood', 'utf8')
const variant = source.replace('0.13, 0.0)', '-0.37, 0.0)').replace('1.1, 1.0, 0.9)', '0.83, 1.2, 0.74)')
const folder = 'out/constraints/resized'
mkdirSync(folder, { recursive: true })
writeFileSync(folder + '/scene.blood', variant)
const resized = verify(folder, -0.37, [0.83, 1.2, 0.74])
assert.deepEqual(resized.shelf, original.shelf)
assert.notDeepEqual(resized.gold.world, original.gold.world)
const cycle = 'out/constraints/cycle'
mkdirSync(cycle, { recursive: true })
writeFileSync(cycle + '/scene.blood', source.replace('align_edge("red", "shelf"', 'align_edge("red", "blue"'))
const failure = nativeReport(cycle)
assert.deepEqual(wasmReport(cycle), failure)
assert.deepEqual(failure.objects, [])
assert.equal(failure.diagnostics[0].code, 'placement.cycle')
assert.deepEqual(failure.diagnostics[0].related_ids.sort(), ['blue', 'gold', 'red'])
console.log('Shelf constraints, resized and rotated parent, protected shelf, native and Wasm transforms passed')
