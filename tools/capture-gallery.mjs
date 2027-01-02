// Capture the actual example pages and renderer, without the viewer overlays.
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { serve } from './server.mjs'
import { buildRunner } from './runner.mjs'

const dest='web/media/'
mkdirSync(dest,{recursive:true})
const preview=await serve(0,buildRunner('examples/still-life','report'),false,{
  report:()=>'',street:buildRunner('bench/street','report')
})
const b=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
try {
  const p=await b.newPage({viewport:{width:760,height:490}})
  const write=(key,data)=>writeFileSync(dest+key+'.jpg',Buffer.from(data.split(',')[1],'base64'))
  await p.goto(preview.url+'street?capture')
  const hero=await p.evaluate(async()=>{
    const app=await (await import('/street/main.js')).setup(1800,820,false,true)
    try {
      const c=app.frame(0)
      c.projection[8]=-.28
      app.engines[0].draw(c)
      return app.canvases[0].toDataURL('image/jpeg',.93)
    } finally { app.close() }
  })
  write('street',hero)
  await p.goto(preview.url+'?capture')
  await p.waitForFunction(()=>window.captureFrame)
  const scene=await p.evaluate(()=>window.captureFrame({width:760,height:490,pose:'home',passes:['color']}).images.color)
  await p.goto(preview.url+'depth')
  await p.waitForSelector('output[data-state=pass]')
  await p.locator('canvas').screenshot({path:dest+'depth.jpg',quality:94})
  write('viewer',await p.evaluate(async data=>{
    const img=new Image()
    img.src=data
    await img.decode()
    const c=Object.assign(document.createElement('canvas'),{width:760,height:490})
    c.getContext('2d').drawImage(img,0,0)
    return c.toDataURL('image/jpeg',.94)
  },scene))
  for(const name of ['textures','gltf','passes','drawing','text','procedural','controls','assets','interactive','custom-geometry','starter']) {
    const file=({'interactive':'interactive-test/motion.html','custom-geometry':'interactive-test/geometry.html',
      starter:'browser-test/gallery/scene.html'})[name]??'example-tests/'+name+'.html'
    await p.goto(pathToFileURL('out/'+file).href)
    await p.waitForSelector('body[data-frame=ready]')
    await p.addStyleTag({content:'nav,output{display:none !important}'})
    if(name==='interactive')await p.waitForFunction(()=>window.blood3dPlayer.tick>14)
    await p.screenshot({path:dest+name+'.jpg',quality:93})
  }
} finally { await b.close(); preview.server.close() }
