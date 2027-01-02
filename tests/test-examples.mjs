import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

// Exercise the actual public package. Each example runs as the gallery app
// with filesystem access, while the dependency itself remains host-free.
const work = resolve('out/example-tests')
const path = name => resolve(work,name)
const read = file => readFileSync(file,'utf8')
mkdirSync(path('gallery/assets'),{recursive:true})
cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
const manifest = read('package.blood')
const pin = manifest.match(/toolchain: "[^"]+"/)[0]
writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
const examples = ['assets','text','drawing','procedural','textures','controls','passes','gltf','lighting','materials','product','shaders','post']
cpSync('examples/browser/gltf/assets/camera.glb',path('gallery/camera.glb'))
function compile(file) {
  cpSync(file,path('gallery/main.blood'))
  execFileSync('blood',['run','--frozen','--offline','--db',path('store')],{
    cwd:path('gallery'), windowsHide:true, stdio:'inherit'
  })
}
for (const name of examples) {
  compile('examples/browser/'+name+'/main.blood')
  cpSync(path('gallery/scene.html'),path(name+'.html'))
}

const requests = []
const server = createServer((req,res) => {
  requests.push(req.url)
  const types = {'/hosted.html':'text/html','/assets/ring.json':'application/json'}
  if (!Object.hasOwn(types,req.url)) return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':types[req.url], 'Cache-Control':'no-store'})
  res.end(readFileSync(path('gallery'+req.url)))
})
let browser
try {
  const bytes = readFileSync(path('gallery/assets/ring.json'))
  assert(bytes.length>10000)
  const embedded = read(path('assets.html')), hosted = read(path('gallery/hosted.html'))
  assert(embedded.includes(bytes.toString('base64')))
  assert(!hosted.includes(bytes.toString('base64')) && hosted.length < embedded.length - bytes.length)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page = await browser.newPage({offline:true,viewport:{width:720,height:540}})
  // Check the actual packaged Blood export, including its inlined renderer.
  await page.addInitScript(() => {
    const api = WebGL2RenderingContext.prototype
    const submit = api.drawElementsInstanced
    window.instanceCounts = []
    api.drawElementsInstanced = function(...args) {
      window.instanceCounts.push(args[4])
      return submit.apply(this,args)
    }
  })
  page.setDefaultTimeout(12000)
  const errors = [], urls = []
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>urls.push(r.url()))
  async function capture(name,url) {
    await page.goto(url)
    await page.waitForSelector('body[data-frame]')
    assert.equal(await page.getAttribute('body','data-frame'),'ready',await page.innerText('output'))
    assert.deepEqual(errors,[])
    const shot = await page.screenshot({path:path(name+'.png'),clip:{x:0,y:0,width:720,height:460}})
    if (name==='raw' || name==='image') {
      const colors = await page.evaluate(async data=>{
        const view = new Image()
        view.src='data:image/png;base64,'+data
        await view.decode()
        const ctx = Object.assign(document.createElement('canvas'),{width:720,height:460}).getContext('2d')
        ctx.drawImage(view,0,0)
        return [300,420].map(x=>Array.from(ctx.getImageData(x,180,1,1).data))
      },shot.toString('base64'))
      assert.deepEqual(colors,[[32,82,91,255],[244,190,124,255]])
    } else assert(shot.length>2400,name+' appears empty')
    return shot
  }
  let offline
  for (const name of examples) {
    const url = pathToFileURL(path(name+'.html')).href
    const shot = await capture(name,url)
    if (name==='assets') {
      offline = shot
      assert.equal(await page.evaluate(async()=>new TextDecoder().decode(await window.blood3dAssets.load('info'))),
        'Shared offline and hosted example')
    }
    if (['passes','gltf','lighting','materials','shaders'].includes(name)) {
      const frame=async()=>{
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
        return page.screenshot({clip:{x:0,y:0,width:720,height:460}})
      }
      if (name==='shaders') {
        await page.click('#pause')
        assert.equal(await page.innerText('#pause'),'Resume')
      }
      const still=name==='shaders'?await frame():shot
      const toggle=async()=>{
        await page.click('#ids')
        return frame()
      }
      assert(!still.equals(await toggle()),'Expected a different ID pass')
      assert(still.equals(await toggle()),'ID state leaked into the next frame')
      if (name==='shaders') {
        await page.setViewportSize({width:390,height:844})
        await frame()
        const portrait = await page.screenshot({clip:{x:0,y:260,width:390,height:324}})
        const inset = await page.evaluate(async encoded=>{
          const img = new Image()
          img.src = 'data:image/png;base64,'+encoded
          await img.decode()
          const ctx = Object.assign(document.createElement('canvas'),{width:390,height:324}).getContext('2d')
          ctx.drawImage(img,0,0)
          const pixels = ctx.getImageData(0,0,390,324).data
          let margin = 195
          for(let i=0;i<pixels.length;i+=4) {
            if(pixels[i]===8 && pixels[i+1]===12 && pixels[i+2]===28) continue
            const x = i/4%390
            margin = Math.min(margin,x,389-x)
          }
          return margin
        },portrait.toString('base64'))
        assert(inset>=8 && inset<120,'Expected the pearl to fit a portrait screen, inset '+inset)
        await page.setViewportSize({width:720,height:540})
        await frame()
        await page.click('#pause')
        assert(!still.equals(await frame()),'Expected displacement after resume')
      }
      assert.deepEqual(errors,[])
    }
    if (name==='controls') {
      assert.deepEqual(await page.evaluate(()=>window.instanceCounts.slice(0,2)),[2,3],
        'Expected one batch of two spheres followed by three boxes')
      assert.equal(await page.inputValue('#mode'),'drag')
      assert.equal(await page.locator('#mode option').count(),11)
      await page.mouse.move(360,270)
      await page.mouse.down()
      await page.mouse.move(510,160,{steps:6})
      await page.mouse.up()
      assert.equal(await page.innerText('output'),'Coral')
      await page.mouse.click(510,160)
      assert.equal(await page.innerText('output'),'Coral')
      await page.selectOption('#mode','transform')
      await page.selectOption('#transform','scale')
      assert.equal(await page.evaluate(()=>window.blood3dControls.mode),'transform')
      const eye = () => page.evaluate(()=>Array.from(window.blood3dControls.frame.eye))
      const home = await eye()
      await page.click('#plus')
      assert.notDeepEqual(await eye(),home)
      await page.click('#reset')
      assert.deepEqual(await eye(),home)
      assert.equal(await page.evaluate(()=>window.blood3dControls.selected),-1)
      assert.deepEqual(errors,[])
    }
    assert.deepEqual(urls.splice(0),[url])
  }
  const png = await page.evaluate(()=>{
    const tile = Object.assign(document.createElement('canvas'),{width:2,height:2})
    const ctx = tile.getContext('2d')
    ctx.fillStyle='#20525b'
    ctx.fillRect(0,0,2,2)
    ctx.fillStyle='#f4be7c'
    ctx.fillRect(0,1,1,1)
    ctx.fillRect(1,0,1,1)
    return tile.toDataURL().split(',')[1]
  })
  writeFileSync(path('gallery/glaze.png'),Buffer.from(png,'base64'))
  compile('tools/texture_image.blood')
  const tileURLs = ['raw','image'].map(n=>pathToFileURL(path('gallery/'+n+'.html')).href)
  const raw = await capture('raw',tileURLs[0])
  const image = await capture('image',tileURLs[1])
  assert(raw.equals(image),'Embedded PNG and numeric texels differ')
  assert.deepEqual(urls.splice(0),tileURLs)
  await page.context().setOffline(false)
  const url = 'http://127.0.0.1:'+server.address().port+'/hosted.html'
  const external = await capture('hosted',url)
  assert(offline.equals(external),'Hosted and embedded geometry produced different pixels')
  assert.deepEqual(requests,['/hosted.html','/assets/ring.json'])
  await page.route('**/assets/ring.json',r=>r.fulfill({status:404}))
  await page.goto(url)
  await page.waitForSelector('body[data-frame=error]')
  assert.match(await page.innerText('output'),/asset\.http.*ring/)
  assert(await page.evaluate(()=>window.blood3dAssets.disposed))
  assert.deepEqual(errors,[])
  console.log('Blood geometry, controls, texture, multipass, lighting, materials, glTF and asset examples rendered offline. Hosted pixels matched and missing asset cleanup passed.')
} finally {
  await browser?.close()
  server.close()
}
