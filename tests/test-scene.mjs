import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import Ajv from 'ajv'
import { Matrix4, Vector3, Quaternion, Euler, Box3, PerspectiveCamera } from 'three'
import { nativeReport, wasmReport } from '../tools/runner.mjs'

const validate = new Ajv().compile(JSON.parse(readFileSync('docs/schemas/report-v1.json')))
const tolerance = 1e-5
function compare(a, b, path = 'result') {
  if (typeof a === 'number') {
    assert.ok(typeof b === 'number' && Math.abs(a - b) <= tolerance, path + ' ' + a + ' != ' + b)
  } else if (a && typeof a === 'object') {
    assert.deepEqual(Object.keys(a), Object.keys(b), path)
    for (const key of Object.keys(a)) compare(a[key], b[key], path + '.' + key)
  } else assert.equal(a, b, path)
}
function cli(status, ...args) {
  const r = spawnSync(process.execPath, ['tools/cli.mjs', ...args, '--json'], { encoding: 'utf8' })
  assert.equal(r.status, status, r.stderr + r.stdout)
  const response = JSON.parse(r.stdout)
  assert.equal(validate(response), true, JSON.stringify(validate.errors))
  assert.equal(response.ok, status === 0)
  return response
}

const versionInfo = cli(0, '--version')
assert.equal(versionInfo.version, JSON.parse(readFileSync('package.json')).version)
assert.equal(versionInfo.name, 'blood-web3d')
const broken = 'examples/pedestal'
const fixed = 'examples/pedestal-fixed'
const nested = 'examples/nested'
const [ball] = cli(0, 'inspect', broken, '--id', 'ball').objects
assert.equal(ball.id, 'ball')
assert.equal(ball.bounds.min[1], .9)
assert.equal(ball.visibility, 'unknown')
const [gap] = cli(1, 'validate', broken).diagnostics
assert.equal(gap.code, 'support.height_mismatch')
assert.equal(gap.gap_m, -.1)
assert.equal(gap.tolerance_m, .001)
assert.equal(gap.top_y_m, 1)
assert.equal(gap.bottom_y_m, .9)
assert.equal(cli(1, 'inspect', broken, '--id', 'missing').diagnostics[0].code, 'node.not_found')
assert.equal(cli(2, 'validate', broken, '--id', 'ball').diagnostics[0].code, 'cli.usage')
assert.equal(cli(2, 'inspect', 'examples/no-such-scene').diagnostics[0].code, 'cli.runner')
mkdirSync('out/bad-build', { recursive: true })
writeFileSync('out/bad-build/scene.blood', 'namespace blood3d\npub fn scene() -> Scene { missing_name() }\n')
assert.equal(cli(2, 'inspect', 'out/bad-build').diagnostics[0].code, 'cli.runner')
assert.equal(cli(0, 'validate', fixed).measurements[0].gap_m, 0)
assert.equal(cli(0, 'inspect', fixed).objects[0].bounds.min[1], 1)
console.log('CLI reports, JSON schema, exit codes and pedestal repair passed')

for (const folder of [nested, broken, fixed, 'examples/framed']) {
  compare(nativeReport(folder), wasmReport(folder))
  console.log('Native / Wasm agreement within', tolerance, folder)
}

// Independent checks for rotation order, nested nonuniform scale and WebGL projection.
const { objects, camera } = cli(0, 'inspect', nested)
assert.deepEqual(objects.map(o => o.id), ['box', 'pivot', 'root'])
const m = new Matrix4().makeTranslation(1, 0, -1).scale(new Vector3(2, 1, 1))
m.multiply(new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromEuler(new Euler(.2, .5, .1, 'ZYX'))))
m.multiply(new Matrix4().makeTranslation(.5, .25, 0))
compare(objects[0].world, m.toArray())
const box = new Box3(new Vector3(-.5, -1, -1.5), new Vector3(.5, 1, 1.5)).applyMatrix4(m)
for (const node of objects) compare(node.bounds, { min: box.min.toArray(), max: box.max.toArray() })
const eye = new PerspectiveCamera(60, 1.7, .1, 100)
eye.position.set(3, 4, 8)
eye.lookAt(0, 1, 0)
eye.updateMatrixWorld()
compare(camera.view, eye.matrixWorldInverse.toArray())
compare(camera.projection, eye.projectionMatrix.toArray())
console.log('Three.js reference transforms, bounds and camera passed')

const topics = cli(0, 'examples').topics
for (const name of ['relative_to','align_edge','face_target','distribute','coverage','passes']) {
  assert.equal(topics.find(t => t.name === name)?.example,'examples/shelf')
}
for (const t of topics) {
  assert.ok(existsSync(t.example + '/scene.blood'))
  assert.deepEqual(cli(0, 'describe', t.name).topics, [t])
}
assert.ok(cli(0, 'examples', 'support').topics.length > 0)
assert.equal(cli(2, 'describe', 'unknown').diagnostics[0].code, 'cli.unknown_topic')
cli(0, 'validate', 'examples/framed')
console.log('Searchable CLI examples and helper reference passed')

// Change the source of the base only. Use separate output directories so
// repeated runs cannot modify the reference fixtures.
const original = cli(0, 'inspect', broken).objects
const template = readFileSync(fixed + '/scene.blood', 'utf8')
const proof = []
for (const h of [1, 1.8]) {
  const dir = 'out/repair-' + h
  mkdirSync(dir, { recursive: true })
  const variant = h === 1 ? template : template
    .replace('0.0, 0.5, 0.0', '0.0, 0.9, 0.0')
    .replace('2.0, 1.0, 2.0', '2.0, 1.8, 2.0')
  writeFileSync(dir + '/scene.blood', variant)
  const [ball, base] = cli(0, 'inspect', dir).objects
  if (h === 1) assert.deepEqual(base, original[1])
  compare(base.bounds.min, [-1,0,-1])
  compare(base.bounds.max, [1,h,1])
  compare(ball.world.slice(12,15), [0,h+.5,0])
  const [measurement] = cli(0, 'validate', dir).measurements
  assert.ok(measurement.over_support && measurement.within_tolerance)
  assert.ok(Math.abs(measurement.gap_m) <= .001)
  const views = {}
  for (const pose of ['front', 'quarter']) {
    const { pixels } = cli(0, 'render', dir, '--pose', pose, '--out', dir + '/' + pose,
      '--require-visible', 'ball', '--require-visible', 'pedestal')
    assert.equal(pixels.length, 2)
    assert.ok(pixels.every(p => p.pixels > 0))
    views[pose] = pixels
  }
  proof.push({ height: h, measurement, views })
}
const hidden = cli(1, 'render', 'tests/fixtures/hidden', '--require-visible', 'target', '--out', 'out/failed-visibility')
assert.equal(hidden.diagnostics[0].code, 'visibility.hidden')
writeFileSync('out/repair.json', JSON.stringify(proof, null, 2) + '\n')
console.log('Repeated support repairs and pixel assertions passed')
