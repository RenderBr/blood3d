import { chromium } from 'playwright'
import { writeFileSync, readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { createHash } from 'node:crypto'
import { buildRunner } from '../tools/runner.mjs'
import { serve } from '../tools/server.mjs'
import { makeReport } from '../tools/report.mjs'

const path = buildRunner('examples/still-life', 'report')
const { server, url } = await serve(0, path, true)
const system = process.argv.includes('--chrome')
let browser
try {
  browser = await chromium.launch(system ? { channel: 'chrome', headless: true } : { headless: true })
  const page = await browser.newPage()
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()) })
  await page.goto(url + '?benchmark')
  const runs = []
  for (let i = 0; i < 3; i++) {
    if (i) await page.reload()
    runs.push(await page.evaluate(async round => (await import('/compare.js')).benchmark(round), i))
  }
  const data = structuredClone(runs[0])
  if (runs.some(run => run.backend !== data.backend)) throw new Error('Backend changed during benchmark')
  for (const [i, row] of data.results.entries()) {
    row.compileRuns = runs.map(run => run.results[i].compileMs)
    row.comparisons = runs.flatMap(run => run.results[i].comparisons)
    for (const key of row.paths) {
      for (const field of ['submission_ms', 'synchronized_ms', 'gpu_ms']) {
        const stats = runs.map(run => run.results[i][key][field])
        if (stats.some(x => !x)) { row[key][field] = null; continue }
        const samples = stats.flatMap(x => x.samples)
        const sorted = samples.toSorted((a, b) => a-b)
        row[key][field] = { median: sorted[sorted.length / 2], p95: sorted[Math.ceil(.95 * sorted.length) - 1],
          runMedians: stats.map(x => x.median), samples }
      }
    }
  }
  data.runs = runs.length
  const result = { ...data, browser: browser.version(), platform: process.platform, cpu: cpus()[0].model.trim(),
    blood: '0.0.30', wasmSHA256: createHash('sha256').update(readFileSync(path)).digest('hex') }
  const output = 'out/render-benchmark' + (system ? '-chrome' : '') + '.json'
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n')
  makeReport()
  console.log(result.browser, result.backend, output)
  for (const row of result.results) {
    console.log(row.name, row.sourceDraws, '->', row.draws, 'draws,', row.triangles, 'triangles, fast path', JSON.stringify(row.fast), 'max pixel delta', Math.max(...row.comparisons.map(x => x.max)))
    for (const key of row.paths) {
      const m = row[key]
      console.log(key, 'median ms | submit', m.submission_ms.median.toFixed(3),
        '| synchronized', m.synchronized_ms.median.toFixed(3), '| GPU', m.gpu_ms?.median.toFixed(3) ?? 'unavailable')
    }
  }
} finally {
  await browser?.close()
  server.close()
}
