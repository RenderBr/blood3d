import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { wasmReport } from '../../tools/runner.mjs'
import { openScene, capture, renderOptions } from '../../tools/render.mjs'

export function save(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

// Candidates only run in WebAssembly, with no imports from the host.
export async function observe(browser, task, dir, source) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'scene.blood'), source)
  const report = wasmReport(dir)
  save(join(dir, 'inspection.json'), report)
  const frames = {}
  if (report.camera) {
    const session = await openScene(browser, dir)
    try {
      const sizes = task === 'frame' ? ['960x480', '480x960'] : ['640x480']
      for (const size of sizes) {
        frames[size] = await capture(session, renderOptions(['--size', size, '--out', join(dir, size)]))
      }
    } finally { await session.close() }
  }
  return { source, report, frames }
}
