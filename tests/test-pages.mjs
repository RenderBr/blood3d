// Exercise the actual static tree under the project prefix without a dev-server fallback.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, relative, sep } from 'node:path'
import { chromium } from 'playwright'

const dir=process.argv[2]
if(!dir) throw Error('Pass the output directory from build-pages.mjs')
const prefix='/blood3d/'
const types={html:'text/html',js:'text/javascript',css:'text/css',wasm:'application/wasm',jpg:'image/jpeg',png:'image/png',json:'application/json'}
const files=new Map()
for(const item of readdirSync(dir,{recursive:true,withFileTypes:true})) {
  if(!item.isFile()) continue
  const file=join(item.parentPath,item.name)
  const path=prefix+relative(dir,file).split(sep).join('/')
  files.set(path,file)
  if(item.name==='index.html') files.set(path.slice(0,-10),file)
}
const server=createServer((req,res)=>{
  const file=files.get(req.url.split('?')[0])
  if(!file) return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':types[file.split('.').at(-1)]||'application/octet-stream'})
  res.end(readFileSync(file))
})
const browser=await chromium.launch({args:['--mute-audio'],channel:process.argv.includes('--chrome')?'chrome':undefined})
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const root='http://127.0.0.1:'+server.address().port+prefix
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('response',r=>{if(!r.ok())errors.push(r.url())})
  page.setDefaultTimeout(30000)
  await page.goto(root)
  const cards=await page.locator('.card').evaluateAll(as=>as.map(a=>a.href))
  assert.equal(cards.length,29)
  assert(await page.evaluate(()=>[...document.images].every(img=>img.naturalWidth)))
  await page.click('button[aria-label="Next feature"]')
  assert.equal(await page.innerText('h1'),'Sunset portal')
  await page.getByRole('button',{name:'Assets'}).click()
  assert.equal(await page.locator('.card').count(),4)
  const demo=async href=>{
    await page.goto(href)
    await page.frameLocator('iframe').locator('body[data-frame=ready]').waitFor()
  }
  for(const href of cards) {
    assert(href.startsWith(root))
    if(href.includes('?demo=')) {
      await demo(href)
      const key=new URL(href).searchParams.get('demo')
      if(key==='layers') {
        const frame=page.frameLocator('iframe')
        await page.locator('iframe').evaluate(el=>el.scrollIntoView({block:'center'}))
        await frame.locator('#labels').click()
        assert.equal(await frame.locator('#labels').getAttribute('aria-pressed'),'false')
      }
      if(key==='audio') {
        const frame=page.frameLocator('iframe')
        await page.locator('iframe').evaluate(el=>el.scrollIntoView({block:'center'}))
        await frame.locator('#play').click()
        await frame.locator('#play').filter({hasText:'Pause'}).waitFor()
        await frame.locator('#reset').click()
      }
      if(key==='backends') {
        const frame=page.frameLocator('iframe')
        await page.locator('iframe').evaluate(el=>el.scrollIntoView({block:'center'}))
        await frame.locator('#backend').selectOption('webgl2')
        await frame.locator('body[data-frame=ready][data-backend=webgl2]').waitFor()
        await frame.locator('#ids').click()
        assert.equal(await frame.locator('#ids').getAttribute('aria-pressed'),'true')
      }
      if(key==='instances') {
        const frame=page.frameLocator('iframe')
        await page.locator('iframe').evaluate(el=>el.scrollIntoView({block:'center'}))
        await frame.locator('#adaptive').click()
        await frame.locator('canvas').evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
        assert(await frame.locator('canvas').evaluate(()=>window.blood3dInstances.stats().reduced>0))
      }
      if(['post','animation','rigs','nodes','island','xr'].includes(key)) {
        const frame=page.frameLocator('iframe')
        await page.locator('iframe').evaluate(el=>el.scrollIntoView({block:'center'}))
        await frame.locator('#pause').click()
        assert.equal(await frame.locator('#pause').innerText(),'Resume')
        if(key==='post') {
          const select=frame.getByLabel('Bypass an effect')
          await select.selectOption('0')
          assert.equal(await select.inputValue(),'0')
          await frame.locator('#effects').click()
          assert.equal(await frame.locator('#effects').getAttribute('aria-pressed'),'false')
        }
        await frame.locator('#pause').click()
        assert.equal(await frame.locator('#pause').innerText(),'Pause')
      }
    }
    else if(href===root+'beach/') {
      await page.goto(href+'?pause')
      await page.locator('body[data-frame=ready]').waitFor()
      await page.click('[data-engine=three]')
      await page.locator('body[data-engine=three]').waitFor()
      await page.click('[data-engine=blood]')
      await page.locator('body[data-engine=blood]').waitFor()
    }
    else if(href===root+'street/') {
      await page.goto(href+'?pause')
      await page.locator('body[data-ready]').waitFor()
      await page.getByRole('link',{name:'View charts'}).click()
      assert.equal(page.url(),root+'benchmarks/#lod')
    } else {
      await page.goto(href)
      await page.locator(href===root+'depth/'?'output[data-state=pass]':'body[data-frame=ready]').waitFor()
    }
    assert.deepEqual(errors,[],href+' '+errors.join(', '))
  }
  await demo(root+'?demo=assets&hosted')
  for(const name of ['framed','nested','pedestal','pedestal-fixed','shelf']) {
    await page.goto(root+'viewer/?scene='+name)
    await page.locator('body[data-frame=ready]').waitFor()
    assert.equal(await page.inputValue('#example'),name)
  }
  for(const name of ['gltf','product','texture','procedural','lod','parity']) {
    await page.goto(root+'?compare='+name)
    const frame=page.frameLocator('iframe')
    await frame.locator('body').waitFor()
    if(name==='product'){
      await frame.locator('select').selectOption('Lagoon')
      assert.equal(await frame.locator('.pair:visible img.left').getAttribute('src'),'blood-lagoon.png')
      await frame.locator('input').press('End')
      assert.equal(await frame.locator('html').evaluate(el=>el.style.getPropertyValue('--split')),'100%')
    }
    assert(await frame.locator('body').evaluate(el=>el.innerText.length>100))
    assert(await frame.locator('img').evaluateAll(imgs=>imgs.every(img=>img.naturalWidth)))
  }
  await page.setViewportSize({width:390,height:844})
  for(const route of ['', '?demo=passes', '?demo=post', '?demo=animation', '?demo=rigs', '?demo=instances', '?demo=backends', '?demo=nodes', '?demo=island', '?demo=xr', '?demo=layers', '?demo=audio', '?demo=product', '?demo=shaders', '?compare=product', '?compare=texture', ...['math','graph','agents','instances','street','lod','grid'].map(s=>'benchmarks/#'+s)]) {
    await page.goto(root+route)
    if(route.startsWith('benchmarks')) await page.locator('.bar:visible').first().waitFor()
    if(route.startsWith('benchmarks')) {
      const [file]=await Promise.all([page.waitForEvent('download'),page.click('#export')])
      assert.equal(file.suggestedFilename(),'blood3d-'+route.split('#')[1]+'.json')
      assert(JSON.parse(readFileSync(await file.path(),'utf8')))
    }
    if(route==='benchmarks/#instances') {
      const charts=page.locator('#charts')
      const initial=await charts.innerText()
      assert(initial.includes('Triangles'))
      await page.locator('#instance-scene').selectOption('street')
      await page.getByLabel('Statistic',{exact:true}).selectOption('p95')
      assert.notEqual(await charts.innerText(),initial)
    }
    if(route==='benchmarks/#graph') {
      await page.locator('#fixtures select').first().selectOption('occluded')
      await page.locator('#fixtures select').last().selectOption('ids')
      await page.evaluate(()=>Promise.all([...document.querySelectorAll('.frames img')].map(img=>img.decode())))
      assert.equal(await page.locator('.frames img[src*="occluded-ids"]').count(),3)
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),route)
  }
  if(process.argv.includes('--quick')) {
    await page.click('#quick')
    await page.waitForSelector('#quick:enabled',{timeout:120000})
    assert.match(await page.innerText('#progress'),/Quick run complete/)
    assert.equal(await page.locator('main section').count(),4)
  }
  assert.deepEqual(errors,[])
  console.log('Static gallery, viewer scenes, comparison assets and mobile benchmarks passed')
} finally {
  server.close()
  await browser.close()
}
