import assert from 'node:assert/strict'

// Shared by the source preview and extracted, dependency-free demo.
export async function checkSite(page, url) {
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (!r.ok()) errors.push(r.url()) })
  page.setDefaultTimeout(60000)
  await page.goto(url)
  await page.waitForSelector('.card')
  assert.equal(await page.locator('.card').count(),26)
  await page.fill('input[type=search]','camera')
  await page.click('.card[href="?demo=gltf"]')
  await page.frameLocator('iframe').locator('body[data-frame=ready]').waitFor()
  await page.click('.brand')
  const street = await page.getAttribute('.card[href="/street"]','href')
  const beach=await page.getAttribute('.card[href="/beach"]','href')
  await page.goto(new URL(beach+'?pause',url).href)
  await page.locator('body[data-frame=ready]').waitFor()
  await page.locator('#clock').evaluate(el=>{el.value='22.5';el.dispatchEvent(new Event('input'))})
  assert.match(await page.innerText('#tide'), /15 cm/)
  await page.click('button[data-engine=three]')
  await page.locator('body[data-engine=three]').waitFor()
  assert.equal(await page.inputValue('#clock'),'22.5')
  await page.locator('#clock').evaluate(el=>{el.value='67.5';el.dispatchEvent(new Event('input'))})
  assert.match(await page.innerText('#tide'), /-15 cm/)
  await page.click('button[data-engine=blood]')
  assert.equal(await page.inputValue('#clock'),'67.5')
  await page.click('.brand')
  await page.click('.card[href="/viewer"]')
  await page.locator('body[data-frame=ready]').waitFor()
  await page.click('button[data-engine=three]')
  await page.locator('body[data-engine=three]').waitFor()
  // SwiftShader can take seconds per frame. Start paused and advance the
  // timeline explicitly so the compositor doesn't queue frames during input.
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
    assert.equal(await page.locator('#open').evaluate(a=>a.pathname+a.search), scene === 'street' ? '/street?detail=full' : '/viewer')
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
  for(const key of ['math','graph','agents','instances']) {
    await page.click('.suite a[href="#'+key+'"]')
    await page.locator('#extra .bar').first().waitFor()
  }
  await page.click('.brand')
  await page.click('.card[href="/depth"]')
  await page.locator('body[data-engine=blood] output[data-state=pass]').waitFor()
  assert.deepEqual(errors, [])
  console.log('Navigation, renderer selection, Golden Hour playback and benchmark charts passed')
}
