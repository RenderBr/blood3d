import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'

const {server,url} = await serve()
let browser
try {
  browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror',error=>errors.push(error.message))
  await page.route(url,route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const stats = await page.evaluate(async()=>{
    const {makeDrawingRenderer} = await import('/drawing.js')
    const {readPixels,context,backend} = await import('/world.js')
    const {resourceCounts} = await import('/resources.js')
    const canvas = document.body.appendChild(document.createElement('canvas'))
    const gl = context(canvas)
    function check(ok,message) { if (!ok) throw Error(message) }
    const background=0x151728
    const xyz = (x,y,z=0)=>[x/128-1,y/128-1,z]
    const marks = [
      {kind:'points',positions:[...xyz(40,28),...xyz(90,28)],width:20,color:0x33bbff},
      {kind:'sprite',positions:xyz(152,28),width:28,height:14,color:0xee9933},
      {kind:'sprite',positions:xyz(211,28),width:28,height:14,angle:Math.PI/2,color:0x93aa66},
      {kind:'line',positions:[...xyz(24,86),...xyz(96,86),...xyz(96,132)],width:16,color:0xf32639},
      {kind:'line',positions:[...xyz(16,164),...xyz(82,164),...xyz(82,220)],width:8,dash:12,gap:8,color:0x6abb95},
      {kind:'points',positions:xyz(180,104,-.5),width:16,color:0xe6d54b},
      {kind:'sprite',positions:xyz(180,104,.5),width:32,color:0x99a4ef},
      {kind:'segments',positions:[...xyz(138,180),...xyz(160,180),...xyz(196,180),...xyz(216,180)],width:6,color:0x6688bb}
    ]
    for (const bad of [
      {kind:'sprite',positions:[1,2]}, {kind:'points',positions:new Array(3)}, {kind:'line',positions:[1,2,3]},
      {...marks[3],gap:1}, {...marks[0],color:-1}, {...marks[2],height:Infinity},
      {kind:'segments',positions:marks[3].positions}, {...marks[0],width:0}
    ]) {
      let rejected=false
      try { makeDrawingRenderer(canvas,{marks:[bad]}) } catch { rejected=true }
      check(rejected && !resourceCounts(gl).owners,'invalid drawing reached GPU')
    }
    const eye=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
    const camera={projection:eye,view:eye}
    const draw=makeDrawingRenderer(canvas,{marks})
    const area=[]
    for (const scale of [1,2]) {
      canvas.style.cssText='width:256px;height:256px'
      canvas.width=canvas.height=256*scale
      const pixel=(data,x,y)=>{
        const i=(y*canvas.width+x)*4
        return data[i]*65536+data[i+1]*256+data[i+2]
      }
      draw.draw(camera)
      const colors=readPixels(gl)
      draw.draw(camera,true)
      const ids=readPixels(gl)
      const at=(x,y)=>pixel(colors,scale*x,scale*y)
      const pick=(x,y)=>draw.pick(pixel(ids,scale*x,scale*y))
      let covered=0
      for (let i=0;i<canvas.width*canvas.height;i++) {
        const x=i%canvas.width, y=Math.floor(i/canvas.width)
        const color=pixel(colors,x,y), code=pixel(ids,x,y)
        if (code) {
          const item=draw.pick(code)
          check(item && marks[item.mark].color===color,'mismatched ID coverage '+code+' at '+x+','+y)
          covered++
        } else check(color===background,'unpickable shaded pixel')
      }
      area.push(covered)
      function measure(x,y,dx,dy,mark,expected) {
        const count=Array.from({length:40*scale},(_,i)=>i-20*scale).filter(i=>
          pixel(colors,x*scale+i*dx,y*scale+i*dy)===marks[mark].color).length
        check(count===expected*scale,'size for mark '+mark+': '+count+' at '+scale+'x')
      }
      measure(40,28,1,0,0,20)
      measure(152,28,1,0,1,28)
      measure(152,28,0,1,1,14)
      measure(211,28,1,0,2,14)
      measure(211,28,0,1,2,28)
      measure(56,86,0,1,3,16)
      check(pick(40,28).index===0 && pick(90,28).index===1 && !pick(31,19),'point IDs and disc cutoff')
      check(at(100,82)===marks[3].color && at(103,79)===background && pick(96,114).mark===3,'round join')
      check(at(21,164)===marks[4].color && at(31,164)===background && at(82,172)===background &&
        at(82,181)===marks[4].color,'dash progression through corner')
      check(pick(180,104).mark===5 && pick(192,104).mark===6,'occluded sprite and near point')
      check(pick(144,180).index===0 && pick(207,180).index===1 && !pick(180,180),'independent segments')
      check(gl.getError()===gl.NO_ERROR,'drawing WebGL error')
    }
    // A change of CSS viewport with fixed drawing buffer changes projected lengths.
    canvas.style.width='512px'
    draw.draw(camera)
    const wider=readPixels(gl)
    const at=(x,y)=>wider[(2*y*canvas.width+x)*4]
    check(at(164,166)===0x15 && at(164,175)===0x6a,'dash length after CSS resize')
    const ext=gl.getExtension('WEBGL_lose_context')
    check(ext,'missing context loss extension')
    function until(type,trigger) {
      return new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error(type+' timed out')),5000)
        canvas.addEventListener(type,()=>{clearTimeout(timeout); resolve()},{once:true})
        trigger()
      })
    }
    await until('webglcontextlost',()=>ext.loseContext())
    check(draw.state==='lost' && !draw.draw(camera),'drawing failed to suspend')
    await until('webglcontextrestored',()=>setTimeout(()=>ext.restoreContext(),25))
    draw.draw(camera)
    check(readPixels(gl).every((v,i)=>v===wider[i]),'drawing changed on context restoration')
    draw.dispose()
    canvas.style.width='256px'
    const perspective={view:eye,projection:[1,0,0,0, 0,1,0,0, 0,0,-11/9,-1, 0,0,-20/9,0]}
    const deep=makeDrawingRenderer(canvas,{marks:[
      {kind:'points',positions:[-1,0,-2, 3,0,-6],width:16,color:0xffffff},
      {kind:'line',positions:[-1,1,1, 1,1,-3],width:8,color:0x77bb44},
      {kind:'sprite',positions:[0,0,1],width:64,color:0xcccccc}
    ]})
    deep.draw(perspective,true)
    const buffer=readPixels(gl)
    const id=(x,y)=>{
      const i=(y*canvas.width+x)*4
      return deep.pick(buffer[i]*65536+buffer[i+1]*256+buffer[i+2])
    }
    for (const center of [128,384]) {
      check(id(center-16,256)?.mark===0 && id(center+15,256)?.mark===0 &&
            !id(center-17,256) && !id(center+16,256),'point diameter changed with depth')
    }
    check(!id(256,256) && id(320,384)?.mark===1,'near-plane clipping')
    deep.dispose()
    check(gl.getError()===gl.NO_ERROR && !Object.values(resourceCounts(gl)).some(Boolean),'drawing resource leak')
    return {backend:backend(gl),area}
  })
  assert.deepEqual(errors,[])
  assert(Math.abs(stats.area[1]/stats.area[0]-4)<.05)
  console.log('Drawing scale, caps, joins, dash continuity, depth and picking passed',stats)
} finally {
  await browser?.close()
  server.close()
}
