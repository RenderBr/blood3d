import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '../../tools/server.mjs'
import { buildRunner } from '../../tools/runner.mjs'
import { times, view, parse, program } from './fixtures.mjs'

export const browserFlags = ['--use-angle=swiftshader','--enable-unsafe-swiftshader']
export const launch = () => chromium.launch({args:browserFlags})

// Called by Playwright in a fresh context. No candidate strings execute here.
async function render({engine,rows,view,times}) {
  const T = await import('/three.module.js')
  const {loadWorld,drawsFor,makeRenderer} = await import('/world.js')
  const {compileDraws} = await import('/batches.js')
  const {width,height,eye,target,fov,background} = view
  const camera = new T.PerspectiveCamera(fov,width/height,0.1,100)
  camera.position.set(...eye)
  camera.lookAt(...target)
  camera.updateMatrixWorld()
  const frame = {projection:camera.projectionMatrix.elements,view:camera.matrixWorldInverse.elements,eye}
  const root = engine==='blood' ? await loadWorld('/world.wasm') : null
  const frames = []
  for(const t of times) {
    const canvas = Object.assign(document.createElement('canvas'),{width,height})
    const gl = canvas.getContext('webgl2',{alpha:false,antialias:false,preserveDrawingBuffer:true})
    const backend = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
    if(!/SwiftShader/.test(backend)) throw Error('Expected SwiftShader')
    let calls, objects, dispose
    if(root) {
      const world = root.sample(t)
      if(world.scene.diagnostics.length) throw Error(JSON.stringify(world.scene.diagnostics))
      // Blood's report is sorted by ID. Submit in the author's order in both hosts.
      const byId = new Map(drawsFor(world.scene).map(draw=>[draw.id,draw]))
      const draws = rows.map(row=>byId.get(row.id))
      const renderer = makeRenderer(canvas,compileDraws({...world,fast:false,cullFaces:false},draws),draws)
      renderer.draw(frame,false,true)
      calls = renderer.stats.calls
      objects = world.scene.objects.map(o=>({id:o.id,shape:o.shape,position:o.world.slice(12,15),
        size:o.dimensions.slice(0,o.shape==='sphere'?1:3),color:o.color}))
      dispose = ()=>{ renderer.dispose(); world.dispose() }
    } else {
      const renderer = new T.WebGLRenderer({canvas,context:gl})
      renderer.setSize(width,height,false)
      renderer.setClearColor(background)
      const scene = new T.Scene()
      objects = []
      for(let i=0;i<rows.length;) {
        const shape = rows[i].shape
        let end = i+1
        while(end<rows.length && rows[end].shape===shape) end++
        const geo = shape==='box' ? new T.BoxGeometry() : new T.SphereGeometry(1,48,24)
        const mesh = new T.InstancedMesh(geo,new T.MeshBasicMaterial(),end-i)
        mesh.frustumCulled = false
        for(let j=i;j<end;j++) {
          const {id,color,position:[x,y,z],speed,size} = rows[j]
          const matrix = new T.Matrix4().makeScale(...(shape==='box'?size:Array(3).fill(size[0])))
          mesh.setMatrixAt(j-i,matrix.setPosition(x+t*speed,y,z))
          mesh.setColorAt(j-i,new T.Color(color))
          mesh.getMatrixAt(j-i,matrix)
          const tint = new T.Color()
          mesh.getColorAt(j-i,tint)
          objects.push({id,shape,position:matrix.elements.slice(12,15),color:tint.getHex(),
            size:matrix.elements.filter((_,k)=>k===0 || (shape==='box' && (k===5 || k===10)))})
        }
        scene.add(mesh)
        i=end
      }
      renderer.render(scene,camera)
      calls = renderer.info.render.calls
      dispose = ()=>{ for(const m of scene.children){ m.geometry.dispose(); m.material.dispose(); m.dispose() }
        renderer.dispose() }
    }
    const pixels = new Uint8Array(width*height*4)
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    let foreground = 0
    for(let i=0;i<pixels.length;i+=4)
      if((pixels[i]<<16 | pixels[i+1]<<8 | pixels[i+2])!==background) foreground++
    if(gl.getError()!==gl.NO_ERROR || !foreground || !calls) throw Error('Invalid or blank frame')
    frames.push({t,calls,objects,foreground,png:canvas.toDataURL().split(',')[1]})
    dispose()
    gl.getExtension('WEBGL_lose_context').loseContext()
  }
  root?.dispose()
  return frames
}

export async function observe(browser,dir,engine,task,text) {
  mkdirSync(dir,{recursive:true})
  const rows = parse(engine,text)
  writeFileSync(join(dir,'input.txt'),text)
  let wasm
  if(engine==='blood') {
    writeFileSync(join(dir,'scene.blood'),program(rows))
    wasm = buildRunner(dir,'report')
  }
  const {server,url} = await serve(0,wasm)
  let page
  try {
    page = await browser.newPage()
    await page.route(url,route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
    await page.goto(url)
    const frames = await page.evaluate(render,{engine,rows,view,times:task==='animation'?times:[0]})
    for(const frame of frames) {
      writeFileSync(join(dir,frame.t+'.png'),Buffer.from(frame.png,'base64'))
      delete frame.png
    }
    writeFileSync(join(dir,'frames.json'),JSON.stringify(frames,null,2))
    return frames
  } finally { await page?.close(); server.close() }
}
