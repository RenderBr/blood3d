import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

// Compile the README example against the local library and frozen math
// dependency. This exercises the same public API as a fetched dependency.
function buildExample() {
  const work = resolve('out/browser-test')
  const path = name => resolve(work,name)
  const read = file => readFileSync(file,'utf8').replaceAll('\r','')
  mkdirSync(path('gallery'),{recursive:true})
  cpSync('src',path('blood3d/src'),{recursive:true})
  cpSync('package.lock',path('package.lock'))
  const manifest = read('package.blood')
  const pin = manifest.match(/toolchain: "[^"]+"/)[0]
  writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
  writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
  writeFileSync(path('gallery/package.blood'),
    'Package { name: "gallery", entry: "gallery.main", caps: [.Fs], deps: [Dep { name: "blood3d" }] }')
  const example = read('browser/main.blood')
  assert(read('README.md').includes(example.trim()), 'Keep README and browser/main.blood in sync')
  writeFileSync(path('gallery/main.blood'),example)
  execFileSync('blood',['run','--frozen','--offline','--db',path('store')],{
    cwd:path('gallery'), windowsHide:true, stdio:'inherit'
  })
  return path('gallery/scene.html')
}

const url = pathToFileURL(process.argv[2] ?? buildExample()).href
const browser = await chromium.launch()
try {
  const page = await browser.newPage({offline:true,viewport:{width:800,height:600}})
  const requests = [], errors = []
  page.on('request',r=>requests.push(r.url()))
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(15000)
  await page.goto(url)
  await page.waitForSelector('body[data-frame]')
  assert.equal(await page.getAttribute('body','data-frame'),'ready',await page.innerText('output'))
  const canvas = page.locator('canvas')
  const capture = async () => {
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    // Exclude focus outlines and the floating toolbar from pixel comparisons.
    return page.screenshot({clip:{x:100,y:80,width:600,height:440}})
  }
  const first = await capture()
  await page.click('#ids')
  assert(!(await capture()).equals(first))
  await page.click('#ids')
  await canvas.press('ArrowRight')
  assert(!(await capture()).equals(first))
  await page.click('#reset')
  assert((await capture()).equals(first),'Reset should restore the authored view')
  await page.click('#plus')
  assert(!(await capture()).equals(first))
  await page.click('#spin')
  const moving = await capture()
  assert(!(await capture()).equals(moving))
  await page.click('#reset')
  assert((await capture()).equals(first),'Reset should restore the authored view')
  await page.setViewportSize({width:390,height:760})
  await page.waitForFunction(()=>document.querySelector('canvas').width===390)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[url])
  console.log('Standalone file passed offline rendering, ID, camera, resize and network checks')
} finally { await browser.close() }
