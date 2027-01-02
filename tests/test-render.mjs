import assert from 'node:assert/strict'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { serveSite } from '../tools/site.mjs'
import { checkSite } from './check-site.mjs'
import { Matrix4, Vector3 } from 'three'
import { capture, openScene, renderOptions } from '../tools/render.mjs'
import { nativeReport } from '../tools/runner.mjs'

const browser = await chromium.launch()
const result = {}
async function testScene(name, folder, test, interactive = false) {
  const session = await openScene(browser, folder, interactive)
  const errors = []
  session.page.on('pageerror', e => errors.push(e.message))
  try {
    await test(session)
    assert.deepEqual(errors, [])
    console.log(name + ' passed')
  } finally { await session.close() }
}

async function pixels(session, file) {
  const data = await readFile(file, 'base64')
  return session.page.evaluate(async src => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + src
    await image.decode()
    const w = image.width, h = image.height
    const ctx = new OffscreenCanvas(w, h).getContext('2d')
    ctx.drawImage(image, 0, 0)
    function rgb(x,y) {
      const [r,g,b] = ctx.getImageData(x,y,1,1).data
      return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6,'0')
    }
    return { center: rgb(w/2,h/2), corner: rgb(2,2) }
  }, data)
}

try {
  for (const entry of await readdir('examples', { withFileTypes: true })) {
    // The browser exporters and depth package have their own integration tests.
    if (!entry.isDirectory() || ['browser','depth'].includes(entry.name)) continue
    const folder = 'examples/' + entry.name
    const inspection = nativeReport(folder)
    const expected = entry.name === 'pedestal' ? ['support.height_mismatch'] : []
    assert.deepEqual(inspection.diagnostics.map(d => d.code), expected, folder)
    await testScene(folder, folder, async session => {
      const { map } = await capture(session, renderOptions(['--out', 'out/' + folder]))
      assert(map.some(item => item.pixels > 0), folder + ' rendered no geometry')
    })
  }
  assert.equal(renderOptions(['--size','0x480']), null)
  assert.deepEqual(renderOptions(['--passes','depth']).passes, ['depth'])
  assert.equal(renderOptions(['--passes','unknown']), null)
  for (const name of ['hidden','revealed']) {
    const folder = 'tests/fixtures/' + name
    const scene = nativeReport(folder)
    assert.equal(scene.objects.find(o => o.id === 'target').frustum, 'inside')
    await testScene(name, folder, async session => {
      const opts = renderOptions(['--out','out/' + name])
      const { map, manifest } = await capture(session, opts)
      const target = map.find(entry => entry.id === 'target')
      const screen = map.find(entry => entry.id === 'screen')
      const id = await pixels(session, opts.out + '/id.png')
      const color = await pixels(session, opts.out + '/color.png')
      assert.equal(id.corner, '#000000')
      assert.equal(color.corner, '#151728')
      assert.equal(id.center, name === 'hidden' ? screen.color : target.color)
      assert.equal(target.pixels === 0, name === 'hidden')
      assert.ok(screen.pixels > 0)
      if (name === 'revealed') {
        assert.equal(color.center, '#ff5623')
        const wide = await capture(session, { ...opts, width: 960, out: 'out/wide' })
        assert.equal(wide.map.find(o => o.id === 'target').pixels, target.pixels)
        const p = wide.manifest.camera.projection
        assert.ok(Math.abs(p[0] * 2 - p[5]) < 1e-5)
        result.widePixels = wide.map.find(o => o.id === 'target').pixels
      }
      const again = await capture(session, opts)
      assert.deepEqual(again.manifest.images, manifest.images)
      result[name] = { frustum: 'inside', pixels: target.pixels, id, color }
    })
  }
  await testScene('two poses', 'examples/pedestal-fixed', async session => {
    const frames = []
    for (const pose of ['front', 'quarter']) {
      const frame = await capture(session, renderOptions(['--pose', pose, '--out', 'out/' + pose]))
      assert.ok(frame.map.every(o => o.pixels > 0))
      frames.push(frame)
    }
    assert.notEqual(frames[0].manifest.images.color.sha256, frames[1].manifest.images.color.sha256)
    assert.deepEqual(frames[0].map.map(o => o.color), frames[1].map.map(o => o.color))
  })
  await testScene('fit all eight corners', 'examples/framed', async session => {
    const folder = 'examples/framed'
    const scene = nativeReport(folder)
    const bounds = scene.objects.find(o => o.id === 'assembly').bounds
    for (const [size, pose] of [['960x480','home'],['480x960','quarter']]) {
      const { manifest, map } = await capture(session, renderOptions(['--size',size,'--pose',pose,'--out','out/fit-' + size]))
      const camera = manifest.camera
      const vp = new Matrix4().fromArray(camera.projection).multiply(new Matrix4().fromArray(camera.view))
      let extent = 0
      for (let i = 0; i < 8; i++) {
        const xyz = [0,1,2].map(k => (i & (1 << k) ? bounds.max : bounds.min)[k])
        const point = new Vector3(...xyz).applyMatrix4(vp)
        extent = Math.max(extent, Math.abs(point.x), Math.abs(point.y))
        assert.ok(Math.abs(point.z) <= 1)
      }
      assert.ok(extent <= 0.80001 && extent >= .799, 'Expected a tight 10% margin, got extent ' + extent)
      assert.ok(map.every(o => o.pixels > 0))
    }
  })
  await testScene('interactive controls', 'examples/still-life', async ({ page }) => {
    const canvas = page.locator('canvas')
    const values = () => page.locator('.row code').allTextContents()
    const ready = () => page.locator('body[data-frame=ready]').waitFor()
    const start = await values()
    async function savedFrame() {
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save').click()])
      return readFile(await download.path())
    }
    async function switchTo(engine) {
      const before = await values()
      // Save the actual framebuffer, excluding focus rings and floating controls.
      const shot = await savedFrame()
      await page.locator('button[data-engine=' + engine + ']').click()
      await page.locator('body[data-engine=' + engine + ']').waitFor({ timeout: 5000 })
      await ready()
      assert.deepEqual(await values(), before)
      assert.ok(shot.equals(await savedFrame()), 'Pixel differences after switching to ' + engine)
    }
    assert.equal(start.length, 13)
    assert.ok(start.every(x => x !== '0'))
    await page.screenshot({ path: 'out/viewer.png', fullPage: true })
    const image = await canvas.screenshot()
    await page.locator('#id').click()
    assert.notDeepEqual(await canvas.screenshot(), image)
    await switchTo('three')
    await page.locator('#color').click()
    await switchTo('blood')
    await canvas.press('ArrowRight')
    await page.waitForFunction(initial => Array.from(document.querySelectorAll('.row code'), el => el.textContent)
      .some((value, i) => value !== initial[i]), start)
    await ready()
    await switchTo('three')
    await page.locator('#home').click()
    assert.deepEqual(await values(), start)
    const bounds = await canvas.boundingBox()
    await page.mouse.move(bounds.x + 100, bounds.y + 110)
    await page.mouse.down()
    await page.mouse.move(bounds.x + 240, bounds.y + 150, { steps: 5 })
    await page.mouse.up()
    await page.waitForFunction(initial => document.querySelector('.row code').textContent !== initial, start[0])
    await ready()
    assert.notDeepEqual(await values(), start)
    await page.setViewportSize({ width: 390, height: 820 })
    await page.waitForFunction(() => document.querySelector('canvas').width < 390)
    await switchTo('blood')
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
    await page.screenshot({ path: 'out/mobile.png', fullPage: true })
  }, true)
  const { server, url } = await serveSite(0)
  const page = await browser.newPage()
  try {
    await checkSite(page, url)
  } finally {
    await page.close()
    server.close()
  }
  await writeFile('out/visibility.json', JSON.stringify(result, null, 2) + '\n')
  console.log(result)
} finally { await browser.close() }
