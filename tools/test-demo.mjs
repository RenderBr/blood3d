import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'
import { checkSite } from './check-site.mjs'

const cwd = process.argv[2]
if (!cwd) throw Error('Pass an extracted demo folder')
const browser = await chromium.launch()
const demo = spawn(process.execPath, ['start.mjs'], { cwd, env: { ...process.env, PORT: '0' },
  windowsHide: true, stdio: ['ignore','pipe','inherit'] })
try {
  const lines = createInterface({ input: demo.stdout })
  const { value } = await lines[Symbol.asyncIterator]().next()
  const url = value?.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]
  assert(url, 'Demo did not print a local URL')
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (!r.ok()) errors.push(r.url()) })
  await page.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort())
  for (const path of ['viewer', 'depth']) {
    await page.goto(url + path)
    for (const engine of ['blood','three','blood']) {
      await page.locator('button[data-engine=' + engine + ']').click()
      await page.locator('body[data-engine=' + engine + '][data-frame]').waitFor()
      if (path==='depth') {
        assert.equal(await page.locator('output').getAttribute('data-state'), 'pass')
        assert.equal(await page.locator('#overlap').textContent(), '#FF754D')
      } else {
        await page.locator('body[data-frame=ready]').waitFor()
        const counts = await page.locator('.row code').allTextContents()
        assert.equal(counts.length, 13)
        assert(counts.every(count => parseInt(count,10) > 0))
      }
      assert.deepEqual(errors, [])
    }
  }
  await checkSite(page, url)
  assert.deepEqual(errors, [])
  console.log('Extracted demo passed on both renderers')
} finally {
  demo.kill()
  await browser.close()
}
