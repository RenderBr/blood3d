import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {serve} from '../tools/server.mjs'

const path=name=>resolve('out/nodes-test',name)
const read=file=>readFileSync(file,'utf8')
const dir=path('gallery')
mkdirSync(dir,{recursive:true})
cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
writeFileSync(path('gallery/package.blood'),read('examples/browser/interactive/gallery/package.blood')
  .replace('gallery.main','gallery.probe.main'))
cpSync('tests/fixtures/nodes/probe.blood',path('gallery/probe.blood'))
cpSync('examples/browser/nodes/main.blood',path('gallery/main.blood'))
const manifest=read('package.blood')
const pin=manifest.match(/toolchain: "[^"]+"/)[0]
writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{cwd:dir,windowsHide:true,stdio:'inherit'})


async function probe(programs) {
  const {createBackend}=await import('/backends.js')
  const {createNodePass,nodeStorage,nodeCapabilities}=await import('/nodes.js')
  const width=67,height=5
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  async function reject(fn,code) {
    try {await fn()} catch(error){if(error.code===code)return;throw error}
    throw Error('Expected '+code)
  }
  const image={width,height,data:new Uint8Array(4*width*height)}
  const history={width,height,data:new Uint8Array(image.data.length)}
  const bands=new Uint8Array(image.data.length)
  const gradient=new Uint8Array(image.data.length)
  for(let i=0;i<width*height;i++){
    const x=(i%width+.5)/width,y=(Math.floor(i/width)+.5)/height
    const d=Math.hypot(x-.25,y+.25),s=Math.sin(d),ramp=(y+.25)%1
    bands.set([Math.cos(y+.25)**2/2,s*s*(3-2*s),x>.25?Math.sqrt(ramp):s,1].map(v=>Math.round(v*255)),4*i)
    gradient.set([x<.5?x:y,x<.5?y:x,.75*y*y/(2*x*x+y*y),1].map(v=>Math.round(v*255)),4*i)
    image.data.set([i%256,i%width,200,255],4*i)
    history.data.set([40,255-i%256,i%11,255],4*i)
  }
  const filtered=image.data.map((v,i)=>Math.round(v*.75+history.data[i]*.25))
  function error(actual,expected){
    check(actual.length===expected.length,'Unexpected readback length')
    const d=Math.max(...actual.map((v,i)=>Math.abs(v-expected[i])))
    check(Number.isFinite(d) && d<=1,'Pixel mismatch '+d+' '+actual.slice(0,12))
    return d
  }
  const [procedural,filter,kernel,view,math]=programs
  async function run(options) {
    const canvas=Object.assign(document.createElement('canvas'),{width,height})
    const host=await createBackend({...options,canvas})
    const result={kind:host.kind,adapter:host.capabilities.adapter,compute:'untested'}
    const passes=[]
    const make=async(...args)=>{
      const pass=await createNodePass(host,...args)
      passes.push(pass)
      return pass
    }
    let store
    try {
      const p=await make(procedural)
      result.gradient=error(await p.run({control:.75,read:true}),gradient)
      const bandPass=await make(math)
      result.math=error(await bandPass.run({time:.25,read:true}),bands)
      await reject(()=>make(filter,{image}),'nodes.binding')
      const fx=await make(filter,{image,history})
      result.temporal=error(await fx.run({control:.25,read:true}),filtered)
      error(await fx.run({control:0,read:true}),image.data)
      fx.dispose()
      await reject(()=>fx.run(),'nodes.binding')
      if(!nodeCapabilities(host).compute) {
        await reject(()=>make(kernel),'nodes.unsupported')
        await reject(()=>make(view),'nodes.unsupported')
        await reject(()=>nodeStorage(host,new Float32Array(4)),'nodes.unsupported')
        return result
      }
      const reference=new Float32Array(width*4)
      for(let i=0;i<width;i++)reference.set([i/100,.1,.25,1],i*4)
      await reject(()=>nodeStorage(host,new Float32Array(5)),'nodes.binding')
      store=nodeStorage(host,reference)
      const step=await make(kernel,{storage:store})
      const draw=await make(view,{storage:store})
      for(let tick=0;tick<8;tick++){
        await step.run({control:.125})
        for(let j=0;j<width;j++){
          reference[4*j+1]+=j*.001*.125
          reference[4*j]+=reference[4*j+1]*.125
        }
      }
      // Same GPU buffer, no CPU readback or re-upload between dispatch and draw.
      const pixels=await draw.run({read:true})
      const expected=new Uint8Array(pixels.length).map((_,i)=>Math.round(reference[i%reference.length]*255))
      result.computePixels=error(pixels,expected)
      const records=await store.read()
      result.compute=Math.max(...records.map((v,i)=>Math.abs(v-reference[i])))
      check(result.compute<1e-6,'Storage mismatch '+result.compute)
      store.dispose()
      await reject(()=>draw.run(),'nodes.binding')
      return result
    } finally {
      for(const p of passes)p.dispose()
      store?.dispose()
      host.dispose()
    }
  }
  return [await run({backend:'webgl2'}),await run({backend:'auto',gpu:null}),await run({backend:'auto'})]
}

const {server,url}=await serve()
let browser
try {
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage({viewport:{width:768,height:576}})
  page.setDefaultTimeout(20000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,500))})
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const programs=JSON.parse(read(path('gallery/programs.json')))
  const runs=await page.evaluate(probe,programs)
  console.log(runs)
  assert.equal(runs[0].kind,'webgl2')
  assert.equal(runs[1].kind,'webgl2')
  if(runs[2].kind!=='webgpu')console.log('WebGPU unavailable. Compute remains untested on this browser.')
  const capture=async name=>{
    await page.goto(pathToFileURL(path('gallery/'+name+'.html')).href)
    await page.locator('body[data-frame]').waitFor()
    assert.equal(await page.locator('body').getAttribute('data-frame'),'ready',await page.locator('output').innerText())
  }
  await capture('material')
  const shot=await page.locator('canvas').screenshot({path:path('material.png')})
  const center=await page.evaluate(async data=>{
    const image=new Image()
    image.src='data:image/png;base64,'+data
    await image.decode()
    const canvas=Object.assign(document.createElement('canvas'),{width:image.width,height:image.height})
    const ctx=canvas.getContext('2d')
    ctx.drawImage(image,0,0)
    return [...ctx.getImageData(Math.floor(image.width/2),Math.floor(image.height/2),1,1).data]
  },shot.toString('base64'))
  console.log('Material center',center)
  assert(center[0]>240 && Math.abs(center[1]-128)<3 && center[2]===0)
  await capture('scene')
  await page.click('#pause')
  assert.equal(await page.innerText('#pause'),'Resume')
  const before=await page.locator('canvas').screenshot({type:'jpeg',quality:92,path:path('nodes.jpg')})
  await page.locator('#effect').press('End')
  const changed=await page.locator('canvas').screenshot({type:'jpeg',quality:92})
  assert(!before.equals(changed))
  await page.click('#pause')
  assert.equal(await page.innerText('#pause'),'Pause')
  assert.deepEqual(errors,[])
  writeFileSync(path(process.argv.includes('--chrome')?'chrome.json':'chromium.json'),JSON.stringify({browser:browser.version(),runs,center},null,2))
} finally {await browser?.close();server.close()}
