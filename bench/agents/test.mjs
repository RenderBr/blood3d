import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { tasks } from './tasks.mjs'
import { solutions } from './controls.mjs'
import { observe } from './observe.mjs'
import { grade, passed } from './grade.mjs'
import { declarative } from './source.mjs'
import { summarize } from './report.mjs'

const trials = []
for (const key of Object.keys(tasks)) for (const mode of ['preview','full']) for (let attempt = 1; attempt <= 3; attempt++) {
  const pass = mode === 'full' && attempt <= 2
  trials.push({ key, mode, attempt, id: [key,mode,attempt].join('-'), checks: { test: pass }, pass,
    failedBuilds: 0, agent: { ms: 1, calls: [] } })
}
assert(summarize({ trials }).agentGate)
assert(!summarize({ trials: trials.slice(1) }).agentGate)
assert(!summarize({ trials: [trials[1], ...trials.slice(1)] }).agentGate)
const miss = trials.find(t => t.pass)
miss.checks.test = miss.pass = false
assert(!summarize({ trials }).agentGate)

const browser = await chromium.launch()
try {
  for (const [key, task] of Object.entries(tasks)) {
    const folder = 'out/agent-check/' + key
    assert(declarative(task.source) && declarative(solutions[key]))
    assert(!declarative(solutions[key].replace('nodes:', 'loop {} nodes:')))
    const start = await observe(browser, key, folder + '/start', task.source)
    const fixed = await observe(browser, key, folder + '/solution', solutions[key])
    assert(!passed(grade(key, start, start)), key + ' accepted unchanged starter')
    const checks = grade(key, start, fixed)
    assert(passed(checks), key + ' ' + JSON.stringify(checks))

    const bad = structuredClone(fixed)
    const object = id => bad.report.objects.find(n => n.id === id)
    if (key === 'build') bad.frames['640x480'].map[0].pixels = 0
    if (key === 'repair') object('pearl').bounds.min[1] += 0.002
    if (key === 'reveal') object('ember').world[12] += 0.1
    if (key === 'frame') bad.frames['480x960'] = start.frames['480x960']
    if (key === 'edit') bad.source = bad.source.replace('0x0088ee', '0xff3399')
    assert(!passed(grade(key, start, bad)), key + ' accepted invalid change')
    console.log(key + ' • rejected starter and near miss, accepted reference')
  }
} finally { await browser.close() }
