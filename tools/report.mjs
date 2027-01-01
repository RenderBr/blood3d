import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const web = name => readFileSync(new URL('../web/' + name, import.meta.url))
const out = fileURLToPath(new URL('../out/', import.meta.url))

export function renderReport(hosted = true) {
  const reports = []
  for (const [suffix, label] of [['-chrome','System Chrome'], ['', 'Pinned Chromium']]) {
    const file = out + 'render-benchmark' + suffix + '.json'
    if (existsSync(file)) reports.push({ workload: 'grid', label, ...JSON.parse(readFileSync(file, 'utf8')) })
  }
  for (const [folder,label] of [['lod/','Chrome · LOD'], ['','System Chrome'], ['software/','Pinned Chromium']]) {
    const file = out + 'street/' + folder + 'benchmark.json'
    if (existsSync(file)) reports.push({ ...JSON.parse(readFileSync(file, 'utf8')), workload: folder==='lod/' ? 'lod' : 'street', label })
  }
  const html = web('report.html').toString()
  const data = JSON.stringify(reports).replaceAll('<', '\\u003c')
  return html.replace('__REPORT_DATA__', () => data)
    .replace('<!--SITE-->', hosted ? '<link rel="stylesheet" href="/site.css"><header class="site" data-page="/benchmarks"></header><script src="/site.js"></script>' : '')
    .replace('__GRID__', web('grid.jpg').toString('base64'))
    .replace('__STREET__', web('street.jpg').toString('base64'))
}

export function makeReport() {
  mkdirSync(out, {recursive:true})
  writeFileSync(out + 'render-report.html', renderReport(false))
}
