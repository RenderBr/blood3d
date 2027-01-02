import { chromium } from 'playwright'
import { buildRunner } from '../tools/runner.mjs'
import { serveStreet } from '../tools/server.mjs'
import { writeLodReport } from '../tools/lod-report.mjs'
import { makeReport } from '../tools/report.mjs'
import { createHash } from 'node:crypto'
import { cpus } from 'node:os'
import { mkdirSync,writeFileSync,readFileSync } from 'node:fs'

const args=process.argv.slice(2)
const live=args.includes('--serve')
const adaptive=args.includes('--lod')
const wasm=buildRunner('bench/street','report')
if(live) {
  const {serveSite}=await import('../tools/site.mjs')
  const {url}=await serveSite(Number(process.env.PORT||0))
  console.log('Golden Hour at '+url+'street')
}
else {
  const {server,url}=await serveStreet(0,wasm)
  let browser
  try {
    const software=args.includes('--software')
    const large=args.includes('--large')
    const dir='out/street'+(adaptive?'/lod':'')+(software?'/software':'')+(large?'/large':'')
    mkdirSync(dir,{recursive:true})
    browser=await chromium.launch(software?{}:{channel:'chrome'})
    const page=await browser.newPage()
    page.on('console',msg=>{if(['error','warning'].includes(msg.type()))console.error(msg.text())})
    page.on('pageerror',err=>console.error(err))
    await page.goto(url+'?capture')
    const result=await page.evaluate(async ({scale,baselines,adaptive})=>{
      window.test=await (await import('/street/main.js')).setup(768*scale,1024*scale,baselines,adaptive)
      return test.capture(test.frame())
    },{adaptive,scale:large?2:1,baselines:!args.includes('--capture')})
    for(const [index,image] of result.images.entries()){
      const name=result.info.paths[index]
      writeFileSync(dir+'/'+name+'.png',Buffer.from(image.split(',')[1],'base64'))
    }
    delete result.images
    console.log(result.info,result.comparison)
    const metadata={wasmSHA256:createHash('sha256').update(readFileSync(wasm)).digest('hex'),
      browser:browser.version(),cpu:cpus()[0].model,platform:process.platform}
    writeFileSync(dir+'/scene.json',JSON.stringify({...metadata,...result},null,2))
    if(!args.includes('--capture')){
      const opts=args.includes('--quick')?{rounds:1,samples:6,warmups:2}:{}
      const timings=await page.evaluate(config=>test.run(config),opts)
      const output={...metadata,...timings}
      console.log(timings.comparisons)
      if(adaptive) console.log('Visibility across timed frames',timings.info.visible)
      for(const name of timings.info.paths)console.log(name,timings[name])
      writeFileSync(dir+(args.includes('--quick')?'/smoke.json':'/benchmark.json'),JSON.stringify(output,null,2))
      if(adaptive && !args.includes('--quick'))writeLodReport(dir,output)
      if(!args.includes('--quick')&&!large)makeReport()
    }
    await page.evaluate(()=>test.close())
  } finally {await browser?.close();server.close()}
}
