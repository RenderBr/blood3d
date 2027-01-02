import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import Ajv from 'ajv'
import { runAssertions } from '../tools/assertions.mjs'

const fixture = 'tests/fixtures/assertions'
const output = 'out/assertions'
mkdirSync(output, { recursive: true })
const validate = new Ajv().compile(JSON.parse(readFileSync('docs/schemas/report-v1.json')))
const noBrowser = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: output + '/unavailable' }
function cli(status, folder, spec, env = process.env) {
  if (typeof spec !== 'string') {
    writeFileSync(output + '/checks.json', JSON.stringify({ schema_version: 1, ...spec }))
    spec = output + '/checks.json'
  }
  const child = spawnSync(process.execPath,
    ['tools/cli.mjs', 'validate', folder, '--assert', spec, '--json'], { encoding: 'utf8', env })
  assert.equal(child.status, status, child.stderr + child.stdout)
  const report = JSON.parse(child.stdout)
  assert.ok(validate(report), JSON.stringify(validate.errors))
  assert.equal(report.ok, status === 0)
  return report
}

const framed = cli(0, 'examples/framed', 'examples/framed/checks.json')
assert.equal(framed.measurements[0].gap_m, 0)
assert.equal(framed.assertions.length, 3 + 2 * 2 * 2)
assert.deepEqual([...new Set(framed.assertions.map(r => r.pose))], [null, 'home', 'quarter'])
assert(framed.assertions.every(r => r.ok))

const panel = { object: 'panel', reference: 'marker' }
const bounds = cli(0, fixture, { sizes: ['240x320','320x240'], poses: ['quarter','side'], checks: [
  { kind: 'contact', object: 'panel', reference: 'floor', tolerance: 0 },
  { kind: 'containment', object: 'panel', reference: 'stand', tolerance: 0 },
  { kind: 'separation', ...panel, min: 2, tolerance: 0 },
  { kind: 'no_intersection', object: 'panel', reference: 'floor', tolerance: 0 }
] }, noBrowser)
assert.deepEqual(bounds.assertions.map(r => r.observed), [0, 0, 2, 0])
assert(bounds.assertions.every(r => r.method === 'bounds' && r.units === 'm' && r.pose === null && r.size === null))
const failures = cli(1, fixture, { checks: [
  { kind: 'contact', ...panel },
  { kind: 'containment', ...panel },
  { kind: 'separation', ...panel, min: 2.125, tolerance: 0.124 },
  { kind: 'no_intersection', object: 'stand', reference: 'panel' },
  { kind: 'contact', object: 'unknown', reference: 'marker' },
  { kind: 'separation', ...panel, min: 2.125, tolerance: 0.125 }
] }, noBrowser)
assert.deepEqual(failures.assertions.map(r => r.ok), [false, false, false, false, false, true])
assert.deepEqual(failures.assertions.map(r => r.observed), [2, -3, 2, -1, null, 2])
assert.equal(failures.diagnostics.length, 5)

const portrait = cli(1, fixture, fixture + '/portrait.json')
assert.deepEqual(portrait.assertions.map(r => [r.size, r.ok]), [['320x240', true], ['240x320', false]])
assert.equal(portrait.assertions[1].observed, 0)
const clip = cli(1, fixture, fixture + '/mid-clip.json')
assert.deepEqual(clip.assertions.filter(r => !r.ok).map(r => [r.time, r.kind, r.observed]), [[1, 'visibility', 0]])
assert.equal(clip.assertions.find(r => r.time === 1 && r.method === 'bounds').observed, 0.5)

const visibility = { kind: 'visibility', object: 'panel', min: 0.5 }
const timeline = cli(1, 'tests/fixtures/timeline', { sizes: ['320x240'], times: [0, 0.6, 2], checks: [
  visibility, { ...visibility, min: 0.5001 }, { ...visibility, min: 0.625, tolerance: 0.125 },
  { ...visibility, object: 'far', min: 0 }, { ...visibility, object: 'missing' },
  { kind: 'coverage', object: 'far', min: 0, max: 0 }
] })
const half = timeline.assertions.filter(r => r.time === 0.6)
assert.deepEqual(half.map(r => r.observed), [0.5, 0.5, 0.5, null, null, 0])
assert.deepEqual(half.map(r => r.ok), [true, false, true, false, false, true])
assert.equal(timeline.assertions[0].observed, 0)
assert.equal(timeline.assertions.at(-6).observed, 1)
assert(timeline.assertions.every(r => r.method === 'pixels' && r.units === 'fraction'))

const invalid = { checks: [visibility] }
assert.equal(cli(2, fixture, { ...invalid, times: [-1] }).diagnostics[0].code, 'cli.assertions')
assert.equal(cli(2, fixture, invalid, noBrowser).diagnostics[0].code, 'cli.runner')
for (const spec of [{ checks: [] }, { poses: ['unknown'] }, { sizes: ['8192x1'] }, { times: [1e39] },
  { times: [1e-60] }, { times: [1, 1 + 1e-9] },
  { checks: [{ ...visibility, tolerance: -0.1 }] }, { checks: [{ ...visibility, min: 2 }] },
  { checks: [{ ...visibility, kind: 'coverage', max: 0.1 }] }, { checks: [{ ...visibility, unknown: true }] },
  { checks: [{ kind: 'separation', ...panel }] }, { checks: [{ kind: 'contact', object: 'x', reference: 'x' }] }]) {
  await assert.rejects(runAssertions(fixture, { schema_version: 1, ...invalid, ...spec }), { code: 'cli.assertions' })
}
console.log('Scene assertions passed for bounds, visibility, viewport coverage and fixed timeline samples')
