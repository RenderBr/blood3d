import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { tasks } from '../bench/agents/tasks.mjs'
import { declarative } from '../bench/agents/source.mjs'
import { grade, passed } from '../bench/agents/grade.mjs'
import { observe, save } from '../bench/agents/observe.mjs'
import { summarize } from '../bench/agents/report.mjs'

const dir = process.argv[2]
if (!dir) throw Error('Pass a saved agent run directory')
const read = (...path) => readFileSync(join(dir,...path), 'utf8')
const run = JSON.parse(read('run.json'))
const summary = summarize(run)
assert(summary.agentGate, 'Incomplete trial matrix or missed agent threshold')
const browser = await chromium.launch()
try {
  for (const [key, task] of Object.entries(tasks)) {
    assert.equal(read('fixtures',key,'scene.blood'), task.source, 'Starter changed for ' + key)
    const start = await observe(browser, key, 'out/replay/' + key, task.source)
    for (const row of run.trials.filter(t => t.key === key)) {
      assert(read(row.id,'prompt.txt').includes(task.prompt))
      assert(row.agent.usage && !row.agent.calls.length && row.agent.code === 0, row.id)
      const source = read(row.id,'response.blood')
      assert(declarative(source), row.id)
      const result = await observe(browser, key, 'out/replay/' + row.id, source)
      const checks = grade(key,start,result)
      assert.deepEqual(checks, row.checks, row.id)
      assert.equal(passed(checks), row.pass, row.id)
    }
    console.log('Reproduced all six results for ' + key)
  }
  save('out/replay/summary.json',summary)
} finally { await browser.close() }
