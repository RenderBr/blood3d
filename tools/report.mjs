import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const web = name => readFileSync(new URL('../web/' + name, import.meta.url))
const out = fileURLToPath(new URL('../out/', import.meta.url))

const recorded=JSON.parse(web('recorded.json'))
const sample=(file,key)=>existsSync(out+file) ? JSON.parse(readFileSync(out+file)) : recorded[key]
export const streetResult=lod=>JSON.stringify(sample('street/'+(lod?'lod/':'')+'benchmark.json',lod?'lod':'street'))

export function renderReport(hosted = true) {
  const reports = []
  for (const [suffix, label] of [['-chrome','System Chrome'], ['', 'Pinned Chromium']]) {
    const result=sample('render-benchmark'+suffix+'.json',suffix?'grid':'software')
    reports.push({ workload:'grid',label:'Saved · '+label,...result })
  }
  for (const [folder,label] of [['lod/','Chrome · LOD'], ['','System Chrome'], ['software/','Pinned Chromium']]) {
    const key=folder==='lod/'?'lod':'street'
    const result=sample('street/'+folder+'benchmark.json',folder==='software/'?null:key)
    if(result) reports.push({...result, workload:key,label:'Saved · '+label})
  }
  const extra=JSON.stringify({math:sample('benchmark.json','math'),
    graph:sample('conformance/timing.json','graph'),agents:recorded.agents,
    instances:JSON.parse(web('instances-recorded.json'))}).replaceAll('<','\\u003c')
  const html = web('report.html').toString()
  const data = JSON.stringify(reports).replaceAll('<', '\\u003c')
  return html.replace('__REPORT_DATA__', () => data)
    .replace('<!--SITE-->', () => hosted ? `<link rel="stylesheet" href="/site.css">
      <link rel="stylesheet" href="/results.css">
      <header class="site" data-page="benchmarks"></header><script src="/site.js"></script>
      <script type="application/json" id="supplement">${extra}</script>
      <script type="module" src="/results.js"></script>` : '')
    .replace('__GRID__', web('grid.jpg').toString('base64'))
    .replace('__STREET__', web('street.jpg').toString('base64'))
}

export function makeReport() {
  mkdirSync(out, {recursive:true})
  writeFileSync(out + 'render-report.html', renderReport(false))
}
