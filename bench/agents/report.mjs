import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tasks } from './tasks.mjs'
import { passed } from './grade.mjs'
import { save } from './observe.mjs'

export function summarize({ trials }) {
  const keys = Object.keys(tasks)
  const modes = ['preview','full']
  const expected = keys.flatMap(k => modes.flatMap(m => [1,2,3].map(n => [k,m,n].join('-'))))
  const complete = trials.length === expected.length && expected.every(id => trials.some(t =>
    t.id === id && [t.key,t.mode,t.attempt].join('-') === id && t.pass === (!t.error && passed(t.checks))))
  const summary = {}
  for (const mode of modes) {
    const rows = trials.filter(t => t.mode === mode)
    const sum = f => rows.reduce((n, t) => n + f(t), 0)
    summary[mode] = {
      tasks: Object.fromEntries(keys.map(k => [k, rows.filter(t => t.key === k && t.pass).length])),
      passes: rows.filter(t => t.pass).length, attempts: rows.length,
      failedBuilds: sum(t => t.failedBuilds), toolCalls: sum(t => t.agent.calls.length),
      agentMs: sum(t => t.agent.ms), missingUsage: rows.filter(t => !t.agent.usage).length,
      input: sum(t => t.agent.usage?.input_tokens ?? 0),
      cachedInput: sum(t => t.agent.usage?.cached_input_tokens ?? 0),
      output: sum(t => t.agent.usage?.output_tokens ?? 0)
    }
  }
  const failures = trials.filter(t => !t.pass).map(t => ({
    id: t.id, reason: t.error || Object.keys(t.checks).filter(k => !t.checks[k]).join(', ')
  }))
  const agentGate = complete && Object.values(summary.full.tasks).every(n => n >= 2)
  return { complete, agentGate, ...summary, failures }
}

const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const seconds = ms => (ms/1000).toFixed(1) + ' s'

export function report(dir) {
  const data = JSON.parse(readFileSync(join(dir,'run.json')))
  const result = summarize(data)
  const { full, preview, failures } = result
  save(join(dir,'summary.json'),result)
  const names = { build:'Two-color pedestal', repair:'Support contact', reveal:'Occlusion', frame:'Nested framing', edit:'Selective edit' }
  const blocks = Object.keys(tasks).map(key => {
    const rows = data.trials.filter(t => t.key === key).sort((a,b) => a.mode.localeCompare(b.mode) || a.attempt-b.attempt)
    const images = path => (key === 'frame' ? ['960x480','480x960'] : ['640x480']).map(size => {
      const url = path + '/' + size
      if (!existsSync(join(dir,url,'color.png'))) return ''
      return `<a href="${url}/color.png"><img alt="${size}" loading="lazy" src="${url}/color.png"></a>`
    }).join('')
    const cards = rows.map(t => {
      const reason = failures.find(f => f.id === t.id)?.reason
      const size = key === 'frame' ? '480x960' : '640x480'
      const links = [['prompt.txt','Prompt'],['response.blood','Source'],['inspection.json','Inspection'],[size+'/ids.json','IDs']]
        .filter(([path]) => existsSync(join(dir,t.id,path))).map(([path,name]) => `<a href="${t.id}/${path}">${name}</a>`).join(' · ')
      return `<article><b>${t.mode === 'full' ? 'Full' : 'Preview'} · ${t.attempt}</b>
        <strong class="${t.pass ? 'ok':'fail'}">${t.pass?'Pass':'Fail'}</strong>
        <div class="images">${images(t.id)}</div>
        ${reason ? '<pre>'+esc(reason)+'</pre>' : ''}
        ${seconds(t.agent.ms)} · ${t.agent.usage?.output_tokens ?? 'Unknown'} output tokens<br>${links}
        <details><summary>Checks and usage</summary><pre>${esc(JSON.stringify(t,null,2))}</pre></details></article>`
    }).join('')
    return `<section><h2>${names[key]}</h2><p>${esc(tasks[key].prompt)}</p>
      <details><summary>Starter view</summary><div class="images">${images('fixtures/'+key)}</div></details>
      <div class="grid">${cards}</div></section>`
  }).join('')
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>blood-web3d • Agent evaluation</title>
    <style>
    body{max-width:1020px;margin:auto;padding:4vw;background:#f6f5f1;color:#20233b;font:16px/1.55 system-ui}
    h1{font-size:clamp(30px,5vw,54px);letter-spacing:-.05em;line-height:1.1;margin:16px 0}
    h2{margin:0}section{border-top:1px solid #ccced8;margin-top:35px;padding-top:22px}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,268px),1fr));gap:14px;margin-top:15px}
    article{background:white;border-radius:12px;padding:16px;font-size:14px;min-width:0}
    strong{float:right}.ok{color:#00755c}.fail{color:#b53a26}summary,a{cursor:pointer;color:#5241b5}
    .images{display:flex;gap:5px;margin:12px 0;max-width:500px}.images a{flex:1;min-width:0}
    img{width:100%;height:145px;object-fit:contain;background:#151728;border-radius:5px}
    pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}small{letter-spacing:.08em}
    </style><small>BLOOD-WEB3D &nbsp; / &nbsp; V0.1</small><h1>Scene editing benchmark</h1>
    ${esc(data.budget.model)} · ${data.budget.reasoning} reasoning · one submission · ${data.budget.seconds} s limit
    <div class="grid">${[['Full',full],['Preview',preview]].map(([name,stats]) =>
      `<article><h2>${name} · ${stats.passes}/${stats.attempts}</h2>
      ${stats.input.toLocaleString('en-US')} input · ${stats.output.toLocaleString('en-US')} output tokens<br>
      ${seconds(stats.agentMs)} summed agent time · ${stats.failedBuilds} failed builds</article>`).join('')}</div>
    <p>Agent threshold ${result.complete ? result.agentGate ? 'met' : 'missed' : 'pending'}. Each task needs two of three full passes.
    These small samples measure one-shot edits with precomputed feedback. They do not establish a performance advantage.</p>
    <a href="summary.json">Totals and failures</a> · <a href="run.json">Run data and versions</a>${blocks}</html>`
  writeFileSync(join(dir,'index.html'),html)
  console.log(JSON.stringify(result,null,2))
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('Specify an out/agents/<run> folder')
  if (!report(process.argv[2]).agentGate) process.exitCode = 1
}
