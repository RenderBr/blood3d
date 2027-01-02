import { Matrix4, Box3, Vector3, REVISION } from 'three'
import { cpus } from 'node:os'
import { writeFileSync } from 'node:fs'
import { buildRunner, loadWasm } from '../tools/runner.mjs'

const e = loadWasm(buildRunner(null, 'benchmark'))
const tolerance = 1e-5
const samples = 21
const report = {
  workload: 'parent × local matrix and world AABB for unit boxes, packed f32 input/output',
  blood: '0.0.30 --release wasm32', threeRevision: REVISION, node: process.version,
  platform: process.platform, cpu: cpus()[0].model, tolerance, samples, results: []
}

function measure(run, iterations) {
  const start = performance.now()
  for (let i = 0; i < iterations; i++) run(i)
  return (performance.now() - start) / iterations
}

function stats(raw) {
  const sorted = raw.toSorted((a,b) => a-b)
  return { median_ms: sorted[Math.floor(samples / 2)], p95_ms: sorted[Math.ceil(samples * .95) - 1], raw_ms: raw }
}

function compare(count) {
  const length = 16 * (count + 1)
  const inputPtr = e.blood_alloc(length * 4, 16) >>> 0
  const outputPtr = e.blood_alloc(count * 22 * 4, 16) >>> 0
  if (!inputPtr || !outputPtr) throw new Error('Benchmark allocation failed')
  const input = new Float32Array(e.memory.buffer, inputPtr, length)
  const output = new Float32Array(e.memory.buffer, outputPtr, count * 22)
  const ref = new Float32Array(output.length)
  const parent = new Matrix4(), local = new Matrix4(), world = new Matrix4()
  const unit = new Box3(new Vector3(-.5,-.5,-.5), new Vector3(.5,.5,.5))
  const box = new Box3()
  parent.makeRotationY(.41).toArray(input)
  for (let i = 0; i < count; i++) {
    local.makeRotationZ(i * .13).scale(new Vector3(1 + i % 5, .5 + i % 3, 2))
      .setPosition(i % 17 - 8, i % 13, i % 7).toArray(input, 16 * (i + 1))
  }
  const jsInput = input.slice()
  function three(step) {
    jsInput[12] = (step % 32) * .0625
    parent.fromArray(jsInput)
    for (let i = 0; i < count; i++) {
      local.fromArray(jsInput, (i + 1) * 16)
      world.multiplyMatrices(parent, local).toArray(ref, i * 22)
      box.copy(unit).applyMatrix4(world)
      box.min.toArray(ref, i * 22 + 16)
      box.max.toArray(ref, i * 22 + 19)
    }
  }
  function blood(step) {
    input[12] = (step % 32) * .0625
    e.benchmark(inputPtr, length, outputPtr, output.length)
  }
  let maxError = 0
  function verify(step) {
    blood(step)
    three(step)
    for (let i = 0; i < output.length; i++) {
      const error = Math.abs(output[i] - ref[i])
      if (!(error <= tolerance)) throw new Error('Mismatch at float ' + i + ' for ' + count + ' boxes')
      maxError = Math.max(maxError, error)
    }
  }
  verify(0)
  verify(29)
  const iterations = Math.max(20, Math.ceil(200000 / count))
  for (const run of [blood, three]) measure(run, iterations * 4)
  const b = [], t = []
  for (let i = 0; i < samples; i++) {
    if (i % 2 === 0) b.push(measure(blood, iterations))
    t.push(measure(three, iterations))
    if (i % 2 === 1) b.push(measure(blood, iterations))
  }
  verify(17)
  e.blood_free(inputPtr, length * 4)
  e.blood_free(outputPtr, count * 22 * 4)
  return { count, iterations, maxError, blood: stats(b), three: stats(t) }
}

for (const count of [100, 1000, 10000]) {
  const row = compare(count)
  report.results.push(row)
  console.log(count, 'boxes, median ms per update | Blood', row.blood.median_ms.toFixed(5),
    '| Three.js', row.three.median_ms.toFixed(5), '| max error', row.maxError)
}
writeFileSync('out/benchmark.json', JSON.stringify(report, null, 2) + '\n')
