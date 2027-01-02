import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import { buildRunner } from '../tools/runner.mjs'
import { serveBeach } from '../tools/server.mjs'

const quick=process.argv.includes('--quick')
const {server,url}=await serveBeach(0,buildRunner('bench/beach','report'))
const dir='out/beach'
mkdirSync(dir,{recursive:true})
let browser
try {
  browser=await chromium.launch(process.argv.includes('--software') ? {} : {channel:'chrome'})
  const page=await browser.newPage({viewport:{width:1536,height:1060}})
  page.on('pageerror',e=>console.error(e.message))
  page.on('console',msg=>{if(msg.type()==='error') console.error(msg.text())})
  await page.goto(url+'beach?benchmark')
  await page.waitForFunction(()=>window.beach||document.querySelector('#status').textContent.includes('Error'))
  if(!await page.evaluate(()=>!!window.beach)) throw Error(await page.innerText('#status'))
  for(const [name,time] of [['coast',0],['high',22.5],['low',67.5]]){
    await page.evaluate(t=>window.beach.seek(t),time)
    await page.locator('canvas').screenshot({path:dir+'/'+name+'.png'})
  }
  const result=await page.evaluate(quick=>window.beach.benchmark(quick),quick)
  result.browser=browser.version()
  writeFileSync(dir+(quick?'/smoke.json':'/benchmark.json'),JSON.stringify(result,null,2)+'\n')
  console.log(result.backend,result.triangles,'triangles',result.samples,'frames',result.checks)
  console.table(['blood3d','threejs'].map(name=>{
    const r=result[name]
    return {name,submit:r.submission_ms.median,gpu:r.gpu_ms?.median,
      sync:r.synchronized_ms.median,p95:r.synchronized_ms.p95}
  }))
} finally {await browser?.close();server.close()}
