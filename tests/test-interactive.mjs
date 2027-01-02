import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Match the standalone workspace. Only the harness uses Node and Playwright.
const work = resolve('out/interactive-test')
const path = file => resolve(work,file)
const run = (dir,...args) => execFileSync('blood',[...args,'--frozen','--offline','--db',path('store')],{
  cwd:path(dir), windowsHide:true, stdio:'inherit'
})
function build() {
  mkdirSync(work,{recursive:true})
  cpSync('examples/browser/interactive',work,{recursive:true})
  cpSync('src',path('blood3d/src'),{recursive:true})
  cpSync('package.lock',path('package.lock'))
  const manifest = readFileSync('package.blood','utf8').replace(/toolchain: "[^"]+"/,'')
  writeFileSync(path('blood3d/package.blood'),manifest)
  run('motion','build','--target','wasm32-unknown-unknown','--emit','cdylib','--release','-o','../gallery/motion.wasm')
  const app = new WebAssembly.Module(readFileSync(path('gallery/motion.wasm')))
  assert.deepEqual(WebAssembly.Module.imports(app),[])
  run('gallery','run')
  cpSync(path('gallery/scene.html'),path('motion.html'))
  cpSync('examples/browser/custom-geometry/main.blood',path('gallery/main.blood'))
  run('gallery','run')
  cpSync(path('gallery/scene.html'),path('geometry.html'))
}
build()
const browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
try {
  const page = await browser.newPage({offline:true, hasTouch:true, viewport:{width:640,height:480}})
  await page.addInitScript(()=>{
    const gl = WebGL2RenderingContext.prototype
    for (const key of ['drawElements','drawElementsInstanced']) {
      const original = gl[key]
      gl[key] = function(...args) {
        window.submittedTick = window.blood3dPlayer?.tick
        return original.apply(this,args)
      }
    }
  })
  page.setDefaultTimeout(8000)
  const errors=[], requests=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>requests.push(r.url()))
  async function open(name) {
    const url = pathToFileURL(path(name+'.html')).href
    await page.goto(url)
    await page.waitForSelector('body[data-frame]')
    assert.equal(await page.getAttribute('body','data-frame'),'ready',await page.innerText('output'))
    assert.deepEqual(requests.splice(0),[url])
    assert.deepEqual(errors,[])
  }
  await open('motion')
  await page.waitForFunction(()=>window.blood3dPlayer.tick >= 2)
  // Observe after the player's animation callback, before the next refresh.
  const lag = await page.evaluate(async()=>{
    const player = window.blood3dPlayer
    const deltas = []
    let last = player.tick
    for (let frame=0; frame<120 && deltas.length<5; frame++) {
      await new Promise(requestAnimationFrame)
      if (player.tick!==last) deltas.push(player.tick-window.submittedTick)
      last=player.tick
    }
    return deltas
  })
  assert.deepEqual(lag,[0,0,0,0,0])
  await page.click('#pause')
  await page.evaluate(()=>{
    const p = window.blood3dPlayer
    p.record()
    p.advance(250)
  })
  const before = await page.evaluate(()=>window.blood3dPlayer.state())
  assert(Math.abs(before[0]-.25)<1e-5 && before[1]===1)
  const image = () => page.screenshot({clip:{x:100,y:80,width:440,height:300}})
  const forward = await image()
  // A miss leaves direction unchanged. A hit at the current projected center reverses it.
  await page.mouse.click(30,30)
  assert.deepEqual(await page.evaluate(()=>window.blood3dPlayer.state()),before)
  await page.mouse.click(349,231)
  assert.equal(await page.evaluate(()=>window.blood3dPlayer.state()[1]),-1)
  await page.evaluate(()=>window.blood3dPlayer.advance(500))
  const backward = await image()
  assert(!forward.equals(backward),'The motion module must change the rendered image')
  await page.touchscreen.tap(291,249)
  assert.equal(await page.evaluate(()=>window.blood3dPlayer.state()[1]),1)
  await page.keyboard.press('Space')
  assert.equal(await page.evaluate(()=>window.blood3dPlayer.state()[1]),-1)
  await page.setViewportSize({width:500,height:600})
  await page.waitForFunction(()=>document.querySelector('canvas').width===500)
  const replay = await page.evaluate(()=>{
    const p = window.blood3dPlayer
    const expected = p.advance(250)
    const log = JSON.parse(JSON.stringify(p.stopRecording()))
    return {log, expected, slow:p.replay(log,1000/30), fast:p.replay(log,1000/144)}
  })
  assert.equal(replay.log.ticks,60)
  assert(Math.abs(replay.expected[0]+.5)<1e-5)
  assert.deepEqual(replay.slow,replay.expected)
  assert.deepEqual(replay.fast,replay.expected)
  for (const kind of [1,2,3,4,6,8,10,11]) assert(replay.log.events.some(e=>e.kind===kind),'Missing input '+kind)
  assert(replay.log.events.some(e=>e.kind===2 && e.picked===0))
  assert(replay.log.events.some(e=>e.kind===6 && e.picked===0))
  writeFileSync(path('replay.json'),JSON.stringify(replay,null,2)+'\n')
  await page.click('#pause')
  await page.waitForFunction(()=>window.blood3dPlayer.tick>60)
  await page.evaluate(()=>{ window.blood3dPlayer.dispose(); window.blood3dPlayer.dispose() })
  assert(await page.isDisabled('#pause'))
  await page.setViewportSize({width:640,height:480})
  await open('geometry')
  // Read in the same animation frame as the redraw, before the canvas is discarded.
  const colors = await page.evaluate(async()=>{
    const gl = document.querySelector('canvas').getContext('webgl2')
    const pixel = new Uint8Array(4)
    function color(x,y) {
      gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
      return pixel[0]*65536 + pixel[1]*256 + pixel[2]
    }
    function sample(button) {
      document.querySelector(button).click()
      return new Promise(resolve=>requestAnimationFrame(()=>resolve([color(350,210),color(290,270)])))
    }
    return [await sample('#reset'),await sample('#ids')]
  })
  assert.deepEqual(colors,[[0xe58a3d,0x49a5d2],[0x9e3779,0x9e3779]])
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
  console.log('Offline Blood input, picking, pause, replay at 30/144 Hz, disposal and custom mesh colors passed')
} finally {
  await browser.close()
}
