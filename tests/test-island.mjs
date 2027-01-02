import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'

const path=file=>resolve('out/island-test',file)
const read=file=>readFileSync(file,'utf8')
const build=(dir,...args)=>execFileSync('blood',[...args,'--offline','--frozen','--db',path('store')],{
  cwd:path(dir),stdio:'inherit',windowsHide:true
})
for(const dir of ['motion','gallery']) mkdirSync(path(dir),{recursive:true})
cpSync('src',path('blood3d/src'),{recursive:true})
cpSync('package.lock',path('package.lock'))
writeFileSync(path('blood3d/package.blood'),read('package.blood').replace(/toolchain: "[^"]+"/,''))
cpSync('examples/browser/interactive/workspace.blood',path('workspace.blood'))
cpSync('examples/browser/island/main.blood',path('gallery/main.blood'))
writeFileSync(path('gallery/package.blood'),read('examples/browser/animation/gallery/package.blood')
  .replace('gallery.main','gallery.probe.main'))
writeFileSync(path('motion/package.blood'),'Package {name:"motion",caps:[],ffi:Ffi {symbols:["island"]},deps:[Dep {name:"blood3d"}]}')
cpSync('tests/fixtures/island/probe.blood',path('gallery/probe.blood'))
cpSync('tests/fixtures/island/sample.blood',path('motion/sample.blood'))
build('gallery','run')
build('motion','build','--target','wasm32-unknown-unknown','--emit','cdylib','--release','-o','island.wasm')
const module=new WebAssembly.Module(readFileSync(path('motion/island.wasm')))
assert.deepEqual(WebAssembly.Module.imports(module),[])
const e=new WebAssembly.Instance(module).exports
e.__wasm_call_ctors?.()
function sample(seed) {
  const n=e.island(seed,0,0)
  assert(n>0)
  const ptr=e.blood_alloc(n,16)
  assert(ptr)
  try {
    assert.equal(e.island(seed,ptr,n),n)
    return new TextDecoder().decode(new Uint8Array(e.memory.buffer,ptr,n))
  } finally {e.blood_free(ptr,n)}
}
const text=sample(27)
assert.equal(text===sample(27),true,'Wasm regeneration drifted')
const native=JSON.parse(read(path('gallery/native.json')))
const wasm=JSON.parse(text)
const other=JSON.parse(sample(29))
let maxError=0
function compare(a,b) {
  if(typeof a==='number') {
    maxError=Math.max(maxError,Math.abs(a-b))
    assert(Math.abs(a-b)<.00002)
  } else if(a && typeof a==='object') {
    assert.deepEqual(Object.keys(a),Object.keys(b))
    for(const key of Object.keys(a)) compare(a[key],b[key])
  } else assert.equal(a,b)
}
compare(native,wasm)
assert.equal(wasm.length,5)
assert.equal(new Set(wasm[1].water).size,4)
assert.notDeepEqual(wasm[1].water,other[1].water)
assert.notDeepEqual(wasm[3].info.anchors,other[3].info.anchors)
for(const [i,{info}] of wasm.entries()) {
  assert.deepEqual(info.parts.map(p=>p.code),other[i].info.parts.map(p=>p.code))
  for(const key of ['vertices','triangles','bytes']) assert.equal(info[key],info.parts.reduce((n,p)=>n+p[key],0))
}
console.log('All five recipes match native/Wasm meshes and metadata, max absolute error',maxError)

const browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
try {
  const page=await browser.newPage({offline:true,viewport:{width:768,height:512}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(/^https?:/.test(r.url())) errors.push(r.url())})
  await page.addInitScript(()=>{
    const queue=new Map()
    let next=0
    window.requestAnimationFrame=fn=>{queue.set(++next,fn);return next}
    window.cancelAnimationFrame=id=>queue.delete(id)
    window.islandTest={queue,paint(time) {
      const funcs=[...queue.values()]
      queue.clear()
      for(const fn of funcs) fn(time)
    }}
  })
  const results=[]
  for(const file of ['coarse','scene']) {
    await page.goto(pathToFileURL(path('gallery/'+file+'.html')).href)
    await page.waitForFunction(()=>window.islandTest.queue.size||document.body.dataset.frame==='error',null,{polling:50})
    assert.notEqual(await page.locator('body').getAttribute('data-frame'),'error',(await page.locator('output').textContent()).slice(0,800))
    const frame=await page.evaluate(()=>{
      const canvas=document.querySelector('canvas')
      const gl=canvas.getContext('webgl2')
      function read() {
        const data=new Uint8Array(canvas.width*canvas.height*4)
        gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,data)
        return data
      }
      function codes(pixels) {
        const map={}
        for(let i=0;i<pixels.length;i+=4) {
          const id=pixels[i]*65536+pixels[i+1]*256+pixels[i+2]
          map[id]=(map[id]||0)+1
        }
        return map
      }
      const paint=window.islandTest.paint
      paint(100)
      const first=read()
      const jpg=canvas.toDataURL('image/jpeg',.92)
      for(let t=200;t<=900;t+=100) paint(t)
      const last=read()
      let changes=0,sky=0,sea=0,green=0
      for(let i=0;i<first.length;i+=4) {
        const [r,g,b]=first.subarray(i,i+3)
        if(Math.abs(r-last[i])+Math.abs(g-last[i+1])+Math.abs(b-last[i+2])>20) changes++
        if(i>first.length*.8 && r>200 && g>145) sky++
        if(b>r+44 && g>r+25) sea++
        if(g>r+22 && g>b+18) green++
      }
      document.querySelector('#pause').click()
      document.querySelector('#ids').click()
      paint(1000)
      const ids=codes(read())
      const paused=document.querySelector('#pause').textContent
      document.querySelector('#pause').click()
      paint(1100); paint(1200)
      return {jpg,paused,ids,moved:codes(read()),changes,sky,sea,green}
    })
    const {jpg,ids,moved,paused,...values}=frame
    writeFileSync(path(file+'.jpg'),Buffer.from(jpg.split(',')[1],'base64'))
    console.log(file,values,ids)
    assert.equal(paused,'Resume')
    assert(values.changes>5000 && values.sky>8000 && values.sea>40000 && values.green>1800)
    assert.equal(Object.keys(ids).length,11)
    assert(!ids[0])
    assert.notDeepEqual(ids,moved)
    results.push(ids)
  }
  assert.deepEqual(Object.keys(results[0]),Object.keys(results[1]))
  assert.notDeepEqual(results[0],results[1])
  assert.deepEqual(errors,[])
} finally {await browser.close()}
