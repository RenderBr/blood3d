import assert from 'node:assert/strict'

// Shared by the source preview and extracted, dependency-free demo.
export async function checkSite(page, url) {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (!r.ok()) errors.push(r.url()) })
  page.setDefaultTimeout(60000)
  await page.goto(url)
  await page.locator('body[data-frame=ready]').waitFor()
  await page.click('button[data-engine=three]')
  await page.locator('body[data-engine=three]').waitFor()
  // SwiftShader can take seconds per frame. Start paused and advance the
  // timeline explicitly so the compositor doesn't queue frames during input.
  const street = await page.getAttribute('nav a[href="/street"]', 'href')
  await page.goto(new URL(street + '?pause', url).href)
  await page.locator('body[data-engine=three][data-ready]').waitFor()
  const time = await page.evaluate(() => {
    const play = document.getElementById('play')
    play.click()
    const playing = play.getAttribute('aria-label') === 'Pause camera track'
    play.click()
    const track = document.getElementById('track')
    track.value = '23'
    track.dispatchEvent(new Event('input'))
    return playing && track.value
  })
  assert.equal(time, '23')
  await page.click('button[data-engine=blood]')
  assert.equal(await page.inputValue('#track'), time)
  assert.equal(await page.locator('#frame canvas:visible').count(), 1)
  assert.equal(await page.inputValue('#detail'),'adaptive')
  const count=Number((await page.innerText('#triangles')).replaceAll(',',''))
  assert(count>0 && count<1659496)
  assert(Number(await page.innerText('#draws'))>0)
  await page.click('#cinema')
  assert.equal(await page.locator('.site').isVisible(), false)
  await page.keyboard.press('Escape')
  await page.getByRole('link',{name:'View charts'}).click()
  await page.locator('#tests a[href="#lod"][aria-current]').waitFor()
  if (await page.locator('#mode').isVisible()) {
    await page.selectOption('#mode','blood')
    assert.match(await page.innerText('main .title strong'), /Adaptive vs full/)
    await page.selectOption('#mode','neither')
    assert.match(await page.innerText('#desc'), /full detail/)
    await page.selectOption('#mode','both')
  }
  await page.locator('.workloads a[href="#street"][aria-current]').waitFor()
  await page.setViewportSize({ width:390, height:844 })
  for (const scene of ['street','grid']) {
    await page.click('.workloads a[href="#' + scene + '"]')
    await page.locator('.workloads a[href="#' + scene + '"][aria-current]').waitFor()
    assert.equal(await page.locator('#open').evaluate(a=>a.pathname+a.search), scene === 'street' ? '/street?detail=full' : '/')
    if (await page.locator('#backend option').count()) {
      if (await page.locator('#mode').isVisible()) {
        await page.selectOption('#mode','blood')
        assert.match(await page.innerText('main .title strong'), / vs /)
        await page.selectOption('#mode','neither')
        assert.match(await page.innerText('#desc'), /original draw lists/)
        await page.selectOption('#mode','both')
      }
      await page.selectOption('#stat','p95')
      await page.selectOption('#metric','submission_ms')
      // Saved grid runs hold three scenes, or four since the 64×64 grid.
      const charts = await page.locator('main section').count()
      assert(scene === 'street' ? charts === 1 : charts === 3 || charts === 4)
      assert.equal(await page.locator('main .bar').count(), 2 * charts)
    } else {
      assert.match(await page.innerText('#method'), /No .* timings yet/)
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.click('nav a[href="/depth"]')
  await page.locator('body[data-engine=blood] output[data-state=pass]').waitFor()
  assert.deepEqual(errors, [])
  console.log('Navigation, renderer selection, Golden Hour playback and benchmark charts passed')
}
