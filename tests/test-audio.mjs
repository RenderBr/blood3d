import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {serve} from '../tools/server.mjs'

const path=name=>resolve('out/audio-test',name)
function build() {
  mkdirSync(path('gallery'),{recursive:true})
  cpSync('src',path('blood3d/src'),{recursive:true})
  cpSync('package.lock',path('package.lock'))
  cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
  cpSync('examples/browser/audio/main.blood',path('gallery/main.blood'))
  const manifest=readFileSync('package.blood','utf8')
  const pin=manifest.match(/toolchain: "[^"]+"/)[0]
  writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
  writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
  execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
    cwd:path('gallery'),windowsHide:true,stdio:'inherit'
  })
}

build()

// One-second tone, silent except between samples 6000 and 17999.
function tone() {
  const rate=48000
  const pcm=Buffer.alloc(44+rate*2)
  pcm.write('RIFF')
  pcm.writeUInt32LE(pcm.length-8,4)
  pcm.write('WAVEfmt ',8)
  pcm.writeUInt32LE(16,16)
  pcm.writeUInt16LE(1,20)
  pcm.writeUInt16LE(1,22)
  pcm.writeUInt32LE(rate,24)
  pcm.writeUInt32LE(rate*2,28)
  pcm.writeUInt16LE(2,32)
  pcm.writeUInt16LE(16,34)
  pcm.write('data',36)
  pcm.writeUInt32LE(rate*2,40)
  for(let i=6000;i<18000;i++)pcm.writeInt16LE(Math.round(16384*Math.sin(2*Math.PI*440*i/rate)),44+i*2)
  return pcm
}

async function signal(encoded) {
  const {createAudioScene}=await import('/audio.js')
  const check=(ok,label)=>{if(!ok)throw Error(label)}
  function matrix(x,z,sign=1) {
    return [sign,0,0,0,0,2,0,0,0,0,sign*3,0,x,0,z,1]
  }
  const rms=(samples,start=.15,end=.35)=>{
    const window=samples.slice(start*48000,end*48000)
    return Math.sqrt(window.reduce((sum,n)=>sum+n*n,0)/window.length)
  }
  async function measure(x,z,options={},listener=1,sign=1) {
    const context=new OfflineAudioContext(2,48000,48000)
    const host=createAudioScene({listener:'head',gain:1,sources:[{id:'tone',node:'bead',encoded,...options}]},{context})
    const report={objects:[{id:'head',world:matrix(0,0,listener)},{id:'bead',world:matrix(x,z,sign)}]}
    host.update(report)
    await host.play()
    const output=await context.startRendering()
    const left=output.getChannelData(0),right=output.getChannelData(1)
    const pose=host.inspect()
    check(pose.listener.forward[2]===-listener && pose.sources[0].pose.forward[2]===sign,'normalized listener -Z / emitter +Z')
    await host.dispose()
    return {left:rms(left),right:rms(right),before:rms(left,0,.11),after:rms(left,.40,.60)}
  }
  const left=await measure(-1,0),right=await measure(1,0)
  const turned=await measure(-1,0,{},-1)
  check(left.left>.34 && left.right<.0001 && right.left<.0001 && right.right>.34,'hard left and right')
  check(turned.right>.34 && turned.left<.0001,'turning the listener reverses the stereo image')
  check(left.before<.0001 && left.after<.0001,'WAV silence outside authored interval')
  const far=await measure(-4,0),exp=await measure(-4,0,{distance_model:'exponential',rolloff:2})
  const linear=await measure(-4,0,{distance_model:'linear',max_m:7})
  check(Math.abs(left.left/far.left-4)<.01 && Math.abs(left.left/exp.left-16)<.01 && Math.abs(left.left/linear.left-2)<.01,'distance models')
  const cone={cone_inner:30,cone_outer:50,outer_gain:.1}
  const front=await measure(0,-1,cone),rear=await measure(0,-1,cone,1,-1)
  check(Math.abs(front.left/rear.left-10)<.01,'directional cone attenuation')
  const damped=await measure(-1,0,{filter:'lowpass',frequency:40})
  check(damped.left<left.left*.05,'filter attenuates 440 Hz')
  const context=new OfflineAudioContext(2,48000,48000)
  const host=createAudioScene({sources:[{id:'music',url:'tone.wav'}]},{context})
  await host.load()
  host.seek(.125)
  host.rate(2)
  host.gain(1)
  host.gain(.5,'music')
  host.loop(true)
  await host.play()
  const result=(await context.startRendering()).getChannelData(0)
  check(rms(result,.01,.11)>.17 && rms(result,.01,.11)<.18 && rms(result,.15,.48)<.0001 &&
    rms(result,.51,.61)>.17,'rate, gain, seek and repeat')
  host.dispose()
  return {left,right,turned,far,exp,linear,front,rear,damped}
}

async function streams() {
  const {createAudioScene}=await import('/audio.js')
  const check=(ok,label)=>{if(!ok)throw Error(label)}
  const events=[]
  const host=createAudioScene({fft_size:256,sources:[{id:'stream',stream:true,url:'tone.wav',looping:true}]},
    {onEvent:e=>events.push(e.type)})
  await host.activate()
  await host.load()
  host.seek(.2)
  await host.play()
  for(let i=0;i<100 && host.inspect().sources[0].offset<.25;i++)await new Promise(resolve=>setTimeout(resolve,20))
  host.pause()
  const paused=host.inspect().sources[0]
  check(paused.offset>.2 && paused.status==='paused' && paused.duration===1,'playing, seeking and pausing a stream '+JSON.stringify(paused))
  host.rate(.5)
  host.loop(false)
  host.filter('highpass',200)
  host.seek(.9)
  await host.play()
  for(let i=0;i<200 && !events.includes('ended');i++)await new Promise(resolve=>setTimeout(resolve,20))
  check(events.includes('ended'),'end event')
  await host.suspend()
  check(host.inspect().state==='suspended','suspend context')
  await host.activate()
  check(host.inspect().state==='running','resume context')
  await host.dispose()
  await host.dispose()
  check(host.context.state==='closed','owned audio context closed')
  const context=new AudioContext()
  for(const stream of [false,true]) {
    const damaged=createAudioScene({sources:[{id:'bad',stream,url:'bad.wav'}]},
      {context,onEvent:e=>events.push(e.type)})
    let failed=false
    try{await damaged.load()}catch{failed=true}
    check(failed && damaged.inspect().sources[0].status==='error' && events.at(-1)==='error','invalid media event')
    damaged.dispose()
  }
  check(context.state!=='closed','injected context retained')
  await context.close()
  return events
}

const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch({channel:process.argv.includes('--chrome')?'chrome':undefined,args:['--mute-audio']})
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const wav=tone()
  await page.route(url,route=>route.fulfill({contentType:'text/html',body:'<button>Start</button>'}))
  await page.route(url+'tone.wav',route=>{
    const range=route.request().headers().range
    if(!range)return route.fulfill({contentType:'audio/wav',body:wav})
    const start=Number(range.match(/^bytes=(\d+)-/)[1])
    return route.fulfill({status:206,contentType:'audio/wav',body:wav.subarray(start),
      headers:{'Accept-Ranges':'bytes','Content-Range':'bytes '+start+'-'+(wav.length-1)+'/'+wav.length}})
  })
  await page.route(url+'bad.wav',route=>route.fulfill({contentType:'audio/wav',body:Buffer.from('damaged')}))
  await page.goto(url)
  await page.locator('button').click()
  console.table(await page.evaluate(signal,wav.toString('base64')))
  console.log('Stream and error events',await page.evaluate(streams))
  await page.close()

  const demo=await browser.newPage({offline:true,viewport:{width:768,height:512}})
  demo.on('pageerror',e=>errors.push(e.message))
  demo.on('request',r=>{if(r.url().startsWith('http'))errors.push(r.url())})
  await demo.goto(pathToFileURL(path('gallery/scene.html')).href)
  await demo.locator('body[data-frame=ready]').waitFor()
  assert(await demo.evaluate(()=>!window.blood3dAudio.player))
  await demo.locator('#play').click()
  await demo.waitForFunction(()=>document.querySelector('#play').innerText==='Pause')
  await demo.waitForFunction(()=>window.blood3dAudio.player.analyse().some(n=>n>10))
  const first=await demo.evaluate(()=>window.blood3dAudio.player.inspect())
  assert.equal(first.sources.length,8)
  assert(first.sources.every(s=>s.node && s.status==='playing' && s.duration===8))
  const test=await demo.evaluate(async()=>{
    const host=window.blood3dAudio.player
    const sound=host.inspect().sources[0]
    const report=JSON.parse(document.querySelector('#data').textContent)[0]
    const mesh=report.objects.find(o=>o.id===sound.node)
    const y=mesh.world[13]
    const xyz=mesh.world.slice(12,15)
    const moved=xyz.every((v,i)=>i===1 || v===sound.pose.position[i])
    host.seek(.5)
    const wave=host.analyse(undefined,true)
    return {moved,y,length:wave.length,listener:host.inspect().listener}
  })
  assert(test.moved && test.length===1024)
  await demo.waitForFunction(y=>window.blood3dAudio.player.inspect().sources[0].pose.position[1]>y+.03,test.y)
  await demo.locator('#play').click()
  const second=await demo.evaluate(()=>window.blood3dAudio.player.inspect())
  assert(second.sources.every(s=>s.status==='paused'))
  assert.notDeepEqual(first.listener.position,second.listener.position)
  await demo.locator('#reset').click()
  assert.equal(await demo.locator('#seek').inputValue(),'0')
  await demo.setViewportSize({width:360,height:640})
  assert(await demo.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  assert.equal(await demo.evaluate(async()=>{
    await window.blood3dAudio.dispose()
    return window.blood3dAudio.player.context.state
  }),'closed')
  assert.deepEqual(errors,[])
  console.log('Offline gallery, activation, camera, reactive emitter, seek, analyser and teardown passed')
} finally {await browser?.close();server.close()}
