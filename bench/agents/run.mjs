import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { tasks } from './tasks.mjs'
import { observe, save } from './observe.mjs'
import { declarative } from './source.mjs'
import { grade, passed } from './grade.mjs'
import { budget, briefing, submit } from './agent.mjs'
import { report } from './report.mjs'

if (process.argv[2] !== '--live') throw Error('Pass --live to spend Codex usage on 30 independent submissions')
const root = 'out/agents/' + new Date().toISOString().replace(/[:.]/g,'-')
mkdirSync(root, { recursive: true })
console.log(root)
const version = tool => execFileSync(tool, ['--version'], { encoding: 'utf8', windowsHide: true }).trim()
const lock = JSON.parse(readFileSync('package-lock.json'))
const versions = { node: process.version, platform: process.platform, blood: version('blood'),
  codex: version('codex'), linker: version('wasm-ld'), playwright: lock.packages['node_modules/playwright'].version }
const browser = await chromium.launch()
versions.browser = browser.version()
const trials = []
const starters = {}
const queue = []
const flush = () => save(join(root, 'run.json'), { budget, versions, trials })
try {
  for (const [key, task] of Object.entries(tasks)) {
    starters[key] = await observe(browser,key,join(root,'fixtures',key),task.source)
    if (!starters[key].report.camera || passed(grade(key,starters[key],starters[key]))) throw Error('Invalid starter ' + key)
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    for (const key of Object.keys(tasks)) {
      const modes = (attempt + queue.length / 2) % 2 ? ['preview','full'] : ['full','preview']
      for (const mode of modes) queue.push({ key, mode, attempt })
    }
  }
  async function trial({ key, mode, attempt }) {
    const id = [key, mode, attempt].join('-')
    const dir = join(root,id)
    mkdirSync(dir)
    const start = starters[key]
    const prompt = briefing(tasks[key],start,mode)
    const { source, ...agent } = await submit(dir,prompt,join(root,'fixtures',key),Object.keys(start.frames))
    const row = { id, key, mode, attempt, agent, packet: mode === 'full' ?
      ['source','preview','reference','inspect','validate','pixels'] : ['source','preview'],
      failedBuilds: 0, checks: {}, pass: false }
    trials.push(row)
    if (source) writeFileSync(join(dir,'response.blood'),source)
    if (agent.error) row.error = agent.error
    else if (agent.calls.length) row.error = 'Unscheduled agent tool call'
    else if (!declarative(source)) row.error = 'Outside declarative syntax'
    else {
      const before = performance.now()
      try {
        const result = await observe(browser,key,dir,source)
        row.checks = grade(key,start,result)
        row.pass = passed(row.checks)
      } catch (error) {
        row.failedBuilds = error.buildFailed ? 1 : 0
        row.error = error.message.slice(0,1200)
      }
      row.evaluationMs = Math.round(performance.now() - before)
    }
    flush()
    console.log(id, row.pass ? 'PASS' : 'FAIL', agent.ms, row.error ?? '')
    return row
  }
  const first = await trial(queue.shift())
  if (first.agent.error || !first.agent.usage || first.agent.calls.length) throw Error('Check Codex transport and usage before continuing')
  async function worker() {
    while (queue.length) {
      const row = await trial(queue.shift())
      if (row.agent.error && trials.slice(-3).every(r => r.agent.error)) {
        queue.length = 0
        console.error('Stopped after repeated transport failures')
      }
    }
  }
  await Promise.all([worker(),worker(),worker()])
} finally { flush(); await browser.close() }
if (!report(root).agentGate) process.exitCode = 1
