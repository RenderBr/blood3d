import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { buildRunner } from '../tools/runner.mjs'
import { serveStreet } from '../tools/server.mjs'
import { period } from '../web/street/motion.js'

// Fixed presentation timestamps avoid replaying browser scheduling hitches.
const fps=30, frames=period*fps
const useThree=process.argv.includes('--three')
const engine=useThree?'three':'blood'
const file='out/street/golden-hour-'+engine+'.mp4'
mkdirSync('out/street',{recursive:true})
const {server,url}=await serveStreet(0,buildRunner('bench/street','report'))
let browser, encoder
try {
  browser=await chromium.launch({channel:'chrome'})
  const page=await browser.newPage()
  await page.goto(url+'?capture')
  await page.evaluate(async index=>{
    const {setup}=await import('/street/main.js')
    const scene=await setup(900,1200)
    const renderer=scene.engines[index]
    window.frameAt=time=>{
      renderer.draw(scene.frame(time))
      if(renderer.gl.isContextLost())throw Error('Lost WebGL context')
      return scene.canvases[index].toDataURL('image/jpeg',.96).split(',')[1]
    }
  },Number(useThree))
  encoder=spawn('ffmpeg',['-v','error','-y','-f','image2pipe','-framerate',String(fps),
    '-vcodec','mjpeg','-i','pipe:0','-an','-c:v','libx264','-preset','fast','-crf','16',
    '-pix_fmt','yuv420p','-movflags','+faststart',file],{windowsHide:true,stdio:['pipe','ignore','inherit']})
  const done=once(encoder,'close')
  for(let i=0;i<frames;i++){
    const data=await page.evaluate(seconds=>window.frameAt(seconds),i/fps)
    if(!encoder.stdin.write(Buffer.from(data,'base64')))await once(encoder.stdin,'drain')
    if(i%300===0)console.log(engine,i,'/',frames)
  }
  encoder.stdin.end()
  const [code]=await done
  if(code!==0)throw Error('FFmpeg exit '+code)
  console.log(file)
} finally {
  if(encoder?.exitCode===null)encoder.kill()
  await browser?.close()
  server.close()
}
