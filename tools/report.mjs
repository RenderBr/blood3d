import { existsSync, readFileSync, writeFileSync } from 'node:fs'

export function makeReport() {
  const reports = []
  for (const [suffix, label] of [['-chrome','System Chrome'], ['', 'Pinned Chromium']]) {
    const file = 'out/render-benchmark' + suffix + '.json'
    if (existsSync(file)) reports.push({ label, ...JSON.parse(readFileSync(file, 'utf8')) })
  }
  const html = readFileSync(new URL('../web/report.html', import.meta.url), 'utf8')
  const data = JSON.stringify(reports).replaceAll('<', '\\u003c')
  writeFileSync('out/render-report.html', html.replace('__REPORT_DATA__', () => data))
}
