import { readFileSync } from 'node:fs'
import Ajv from 'ajv'
import { assertionSampler } from './runner.mjs'

const schema = JSON.parse(readFileSync(new URL('../docs/schemas/assertions-v1.json', import.meta.url)))
const ajv = new Ajv()
const validate = ajv.compile(schema)

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'cli.assertions' })
}

function parse(spec) {
  if (!validate(spec)) invalid(ajv.errorsText(validate.errors))
  const { checks, times = [0], poses = ['home'], sizes = ['640x480'] } = spec
  if (sizes.some(s => s.split('x').some(n => Number(n) > 4096))) invalid('Use viewport dimensions from 1 to 4096.')
  if (times.some(t => !Number.isFinite(Math.fround(t)) || (t > 0 && Math.fround(t) === 0))) {
    invalid('Use times representable as finite f32 seconds.')
  }
  if (new Set(times.map(Math.fround)).size !== times.length) invalid('Use distinct f32 sample times.')
  for (const c of checks) {
    if (c.object === c.reference) invalid('Choose two distinct IDs for ' + c.kind + '.')
    if (c.min > c.max) invalid('Coverage min must be at most max.')
  }
  return { times, poses, sizes, bounds: checks.filter(c => c.reference), pixels: checks.filter(c => !c.reference) }
}

function record(result, check, observed, time, pose = null, size = null, reason) {
  const { kind, object, reference, tolerance = reference ? 0.001 : 0 } = check
  const expected = { min: check.min ?? 0 }
  if (kind === 'contact') expected.max = 0
  if (kind === 'coverage') expected.max = check.max
  const method = reference ? 'bounds' : 'pixels'
  const units = reference ? 'm' : 'fraction'
  const ok = observed !== null && observed >= expected.min - tolerance &&
    (expected.max === undefined || observed <= expected.max + tolerance)
  result.assertions.push({ kind, object, ...(reference && { reference }), time, pose, size,
    method, units, expected, observed, tolerance, ok })
  if (!ok) {
    const where = time + 's' + (pose ? ' ' + pose + ' ' + size : '')
    const range = expected.max === undefined ? '≥ ' + expected.min : '[' + expected.min + ', ' + expected.max + ']'
    const details = reason ?? 'Expected ' + range + ' ± ' + tolerance + ' ' + units + ', observed ' + observed + '.'
    result.diagnostics.push({ code: 'assertion.' + kind, object,
      ...(reference && { related_ids: [reference] }), hint: where + ' — ' + details })
  }
}

async function pixelFrame(session, pose, size, time, targets) {
  const [width, height] = size.split('x').map(Number)
  const { map, metadata } = await session.page.evaluate(opts => window.captureFrame(opts),
    { width, height, pose, time, passes: [], targets })
  if (metadata.capture_errors) throw Error(metadata.capture_errors[0].hint)
  const coverage = new Map(map.map(m => [m.id, m.pixels / (width * height)]))
  const visibility = new Map(metadata.visibilities.map(m => [m.id, m.visible_fraction]))
  return { coverage, visibility }
}

// Each time has one native report. Only views with pixel checks need WebGL.
export async function runAssertions(folder, spec) {
  const { bounds, pixels, times, poses, sizes } = parse(spec)
  const { timed, sample } = assertionSampler(folder)
  const pairs = bounds.map(({ object, reference }) => ({ object, reference }))
  const initial = sample(null, timed ? [] : pairs)
  const { diagnostics, measurements, camera } = initial.report
  const result = { diagnostics: [...diagnostics], measurements, assertions: [] }
  if (!camera) return result
  let browser, session
  try {
    for (const time of times) {
      const { report, relations } = timed ? sample(time, pairs) : initial
      if (timed) for (const d of report.diagnostics) {
        result.diagnostics.push({ ...d, hint: time + 's — ' + d.hint })
      }
      if (!report.camera) continue
      bounds.forEach((check, i) => {
        const relation = relations[i]
        const value = check.kind === 'containment' ? relation?.clearance_m : relation?.gap_m
        record(result, check, value ?? null, time, null, null,
          relation ? undefined : 'Choose two existing IDs with nonempty bounds.')
      })
      if (!pixels.length) continue
      const meshes = new Set(report.objects.filter(o => o.shape !== 'group').map(o => o.id))
      const valid = pixels.filter(c => meshes.has(c.object))
      const targets = [...new Set(valid.filter(c => c.kind === 'visibility').map(c => c.object))]
      if (valid.length && !session) {
        const { chromium } = await import('playwright')
        const { openScene } = await import('./render.mjs')
        browser = await chromium.launch()
        session = await openScene(browser, folder, false, true)
      }
      for (const pose of poses) for (const size of sizes) {
        const frame = valid.length ? await pixelFrame(session, pose, size, time, targets) : null
        for (const check of pixels) {
          const value = frame?.[check.kind].get(check.object)
          if (value === undefined && meshes.has(check.object)) throw Error('Missing mesh in sampled frame: ' + check.object)
          const reason = value === undefined ? 'Choose an existing mesh ID.' :
            value === null ? 'The isolated mesh covered no pixels. Check clipping and framing.' : undefined
          record(result, check, value ?? null, time, pose, size, reason)
        }
      }
    }
    return result
  } finally {
    try { await session?.close() }
    finally { await browser?.close() }
  }
}
