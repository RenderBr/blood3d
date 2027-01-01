import { isDeepStrictEqual as equal } from 'node:util'
import { Matrix4, Vector4 } from 'three'

const near = (a, b) => Math.abs(a - b) < 1e-5
const same = (a, b) => a.length === b.length && a.every((v, i) => near(v, b[i]))
const at = node => node.world.slice(12, 15)
const mesh = n => [n.parent, n.shape, n.material, n.color, n.dimensions, n.world.slice(0,12)]
const compact = source => source.replace(/\/\/[^\n]*/g, '').replace(/\s/g, '').toLowerCase()

function corners(bounds, camera) {
  const vp = new Matrix4().fromArray(camera.projection).multiply(new Matrix4().fromArray(camera.view))
  return Array.from({ length: 8 }, (_, i) => {
    const xyz = [0,1,2].map(k => (i & (1 << k) ? bounds.max : bounds.min)[k])
    const { x, y, z, w } = new Vector4(...xyz, 1).applyMatrix4(vp)
    return w > 0 && Math.abs(z) <= w && Math.max(Math.abs(x), Math.abs(y)) <= 0.80001 * w
  })
}

export function grade(task, start, result) {
  const { report, frames } = result
  const get = (id, data = result) => data.report.objects.find(n => n.id === id)
  const pixels = (id, data = result) => data.frames['640x480']?.map.find(n => n.id === id)?.pixels
  const checks = { valid: !!report.camera && !report.diagnostics.length }
  const expected = task === 'build' ? ['globe', 'plinth'] : start.report.objects.map(n => n.id)
  checks.ids = equal(report.objects.map(n => n.id).sort(), expected.sort())
  if (!checks.ids || !report.camera) return checks
  if (task === 'build') {
    const p = get('plinth'), g = get('globe')
    checks.box = p.shape === 'box' && same(p.bounds.min, [-1.2,0,-0.8]) && same(p.bounds.max, [1.2,0.8,0.8])
    checks.sphere = g.shape === 'sphere' && same(g.bounds.min, [-0.45,0.8,-0.45]) && same(g.bounds.max, [0.45,1.7,0.45])
    checks.colors = p.color === 0x3164de && g.color === 0xff8032
    checks.visible = pixels('plinth') > 0 && pixels('globe') > 0
  } else if (task === 'repair') {
    const p = get('pearl'), base = get('stand')
    checks.stand = equal(base, get('stand', start))
    checks.mesh = equal(mesh(p), mesh(get('pearl', start)))
    checks.horizontal = [0,2].every(i => near(at(p)[i], at(get('pearl', start))[i]) &&
      at(p)[i] >= base.bounds.min[i] && at(p)[i] <= base.bounds.max[i])
    checks.gap = Math.abs(p.bounds.min[1] - base.bounds.max[1]) <= 0.0010001
    checks.rule = report.measurements.some(m => m.object === 'pearl' && m.support === 'stand' && near(m.tolerance_m, 0.001))
  } else if (task === 'reveal') {
    checks.target = equal(get('ember'), get('ember', start))
    checks.panel = equal(mesh(get('panel')), mesh(get('panel', start)))
    checks.view = equal(report.camera, start.report.camera) && equal(report.lighting, start.report.lighting)
    checks.revealed = pixels('ember', start) === 0 && pixels('ember') > 0 && pixels('panel') > 0
  } else if (task === 'frame') {
    checks.rig = expected.every(id => {
      const a = get(id), b = get(id, start)
      return equal(mesh(a), mesh(b)) && equal(a.world, b.world)
    })
    for (const size of ['960x480', '480x960']) {
      checks[size] = !!frames[size] && corners(get('rig', start).bounds, frames[size].manifest.camera).every(Boolean)
    }
  } else if (task === 'edit') {
    checks.color = get('tile-10').color === 0xff3399
    checks.onlyLiteral = compact(result.source) === compact(start.source).replace(/0x0088ee(?!.*0x0088ee)/, '0xff3399')
  } else throw Error('Unknown task')
  return checks
}

export const passed = checks => Object.keys(checks).length > 0 && Object.values(checks).every(v => v === true)
