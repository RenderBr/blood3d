import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { serve } from '../tools/server.mjs'

const version = tool => execFileSync(tool, ['--version'], { encoding: 'utf8' }).split(/\r?\n/)[0]
const blood = version('blood')
assert.match(blood, /^blood 0\.0\.30 /)
const wasm = await readFile('web/scene.wasm')
assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), [])
const report = {
  blood, linker: version(process.env.BLOOD_WASM_LD || 'wasm-ld'), clang: version(process.env.BLOOD_CC || 'clang'),
  wasmSHA256: createHash('sha256').update(wasm).digest('hex'),
  frames: []
}
const { server, url } = await serve()
let browser
try {
  await mkdir('out', { recursive: true })
  browser = await chromium.launch({ headless: true })
  report.chromium = browser.version()
  assert.equal(report.chromium, '161.0.8219.4')
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(url)
  await page.locator('body[data-frame]').waitFor({ timeout: 10000 })
  const read = async () => {
    const json = await page.locator('body').getAttribute('data-frame')
    if (json === 'error') throw new Error(await page.locator('output').innerText())
    return JSON.parse(json)
  }
  await read()

  // Independent RGB8 oracle. Also test the negative control so a missing
  // far triangle or an ignored draw-order toggle cannot pass by accident.
  const near = '#ff754d', far = '#8982ff', background = '#131525'
  let reference
  for (const engine of ['blood','three']) {
    await page.locator('button[data-engine=' + engine + ']').click()
    await page.locator('body[data-engine=' + engine + ']').waitFor()
    for (const depth of [true, false]) {
      await page.locator('#depth').setChecked(depth)
      for (const nearFirst of [true, false]) {
        const first = nearFirst ? 'near' : 'far'
        await page.locator('input[value=' + first + ']').check()
        const frame = await read()
        assert.equal(frame.engine, engine)
        assert.equal(frame.nearFirst, nearFirst)
        assert.equal(frame.depth, depth)
        assert.ok(frame.depthBits > 0)
        assert.deepEqual(frame.pixels, {
          near, far, background, overlap: depth || !nearFirst ? near : far
        })
        const file = (engine === 'blood' ? '' : 'three-') + first + '-first-depth-' + (depth ? 'on' : 'off') + '.png'
        const png = await page.locator('canvas').screenshot({ path: 'out/' + file })
        const sha256 = createHash('sha256').update(png).digest('hex')
        reference ??= sha256
        assert.equal(sha256 === reference, depth || !nearFirst, 'Unexpected image difference for ' + file)
        report.frames.push({ ...frame, file, sha256 })
        console.log(file, frame.pixels)
      }
    }
  }
  await page.locator('button[data-engine=blood]').click()
  await page.locator('body[data-engine=blood]').waitFor()
  assert.equal((await read()).depth, false)
  await page.locator('#depth').check()
  await page.locator('input[value=near]').check()
  assert.equal((await read()).pixels.overlap, near)
  await page.screenshot({ path: 'out/demo.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log('Chromium', report.chromium, report.frames[0].renderer)
  await writeFile('out/manifest.json', JSON.stringify(report, null, 2) + '\n')
} finally {
  await browser?.close()
  server.close()
}
