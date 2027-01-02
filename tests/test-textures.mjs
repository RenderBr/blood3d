import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../tools/server.mjs'

const {server,url} = await serve()
let browser
try {
  browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const result = await page.evaluate(async () => {
    const {acquireTexture} = await import('/textures.js')
    const {createResources,resourceCounts} = await import('/resources.js')
    const {context,backend,programFor} = await import('/world.js')
    const check = (ok,m) => { if (!ok) throw Error(m) }
    function invalid(fn,expected) {
      try { fn() } catch (error) {
        if (error.message.includes(expected)) return
        throw error
      }
      throw Error('Accepted invalid '+expected)
    }
    const canvas = Object.assign(document.createElement('canvas'),{width:8,height:8})
    const gl = context(canvas)
    const live = new Set()
    let allocations=0
    const create = gl.createTexture.bind(gl), remove = gl.deleteTexture.bind(gl)
    gl.createTexture = () => {
      const texture = create()
      live.add(texture)
      allocations++
      return texture
    }
    gl.deleteTexture = texture => {
      check(live.delete(texture),'double release')
      remove(texture)
    }
    function clean(message) {
      const error = gl.getError()
      check(!error,message+': WebGL error '+error)
    }
    function counts(expected) {
      check(resourceCounts(gl).textures===expected && live.size===expected,'unexpected live texture count '+live.size)
      clean('lifetime')
    }
    const scene = descriptor => createResources(gl,scope=>acquireTexture(gl,scope,descriptor))
    const programs = new Map()
    let samples=0
    function sample(texture,coord,expected,scale=1) {
      const target = texture.target
      const sampler = {'2d':'sampler2D','cube':'samplerCube','array':'sampler2DArray','3d':'sampler3D'}[target]
      if (!programs.has(target)) {
        programs.set(target,programFor(gl,{
          vertexShader:`void main(){
            gl_Position = vec4(gl_VertexID==1 ? 3. : -1.,gl_VertexID==2 ? 3. : -1.,0.,1.);
          }`,
          fragmentShader:`precision highp float;
            uniform highp ${sampler} tex;
            uniform vec3 point;
            uniform float scale;
            out vec4 pixel;
            void main(){
              pixel=vec4(scale*texture(tex,${target==='2d'?'point.xy':'point'}).rgb,1.);
            }`
        }))
      }
      const program = programs.get(target)
      gl.useProgram(program)
      texture.bind(1)
      gl.uniform1i(gl.getUniformLocation(program,'tex'),1)
      gl.uniform3fv(gl.getUniformLocation(program,'point'),coord)
      gl.uniform1f(gl.getUniformLocation(program,'scale'),scale)
      gl.drawArrays(gl.TRIANGLES,0,3)
      const p = new Uint8Array(4)
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p)
      clean('sample '+texture.descriptor.format+' '+target)
      check(expected.every((v,i)=>Math.abs(p[i]-v)<=1),
        'sample '+target+' '+texture.descriptor.format+' '+coord+' expected '+expected+', got '+p)
      samples++
    }
    const middle=[.5,.5,0]
    const pixel={width:1,height:1,data:[128,128,128,128]}
    for (const [change,reason] of [
      [{format:'bc7'},'unsupported format'],[{colorSpace:'p3'},'color space'],
      [{mipmaps:false,minFilter:'nearest-mipmap-linear'},'enable mipmaps'],
      [{data:[-1,256,1,1]},'range'],[{data:[]},'scalar count'],[{format:'r8',colorSpace:'srgb'},'requires'],
      [{width:0},'dimensions'],[{format:'depth16',minFilter:'linear'},'filtering'],
      [{target:'3d',format:'depth16'},'depth16'],[{data:new Uint16Array(4)},'wrong typed array'],
      [{target:'cube'},'six cube faces'],[{wrapT:'unknown'},'wrapping'],[{anisotropy:0},'anisotropy']
    ]) {
      invalid(()=>scene({...pixel,...change}),reason)
      counts(0)
    }
    // One texel, different color semantics. Only the color input is decoded.
    const linear = scene(pixel)
    const color = scene({...pixel,colorSpace:'srgb'})
    const alpha = scene({...pixel,colorSpace:'srgb',premultiplyAlpha:true})
    counts(3)
    sample(linear.current,middle,[128,128,128])
    sample(color.current,middle,[55,55,55])
    sample(alpha.current,middle,[28,28,28])
    linear.dispose(); color.dispose(); alpha.dispose()
    counts(0)

    const gray=scene({format:'rgb8',width:1,height:1,colorSpace:'srgb',data:[128,128,128]})
    sample(gray.current,middle,[55,55,55])
    gray.dispose()
    const srgbMips=scene({format:'rgb8',width:2,height:2,colorSpace:'srgb',mipmaps:true,
      data:new Uint8Array(12).fill(128)})
    sample(srgbMips.current,middle,[55,55,55])
    srgbMips.current.update({width:2,height:2,data:Array(12).fill(255)})
    sample(srgbMips.current,middle,[255,255,255])
    srgbMips.dispose()
    const hdr=scene({format:'rgba32f',width:1,height:1,data:[2,1,.25,1]})
    sample(hdr.current,middle,[255,128,32],.5)
    hdr.dispose()
    const depth=scene({format:'depth16',width:1,height:1,data:new Uint16Array([32768])})
    sample(depth.current,middle,[128,0,0])
    depth.current.update({width:1,height:1,data:[16384]})
    sample(depth.current,middle,[64,0,0])
    depth.dispose()
    for (const target of ['array','3d']) {
      const descriptor = {format:'r8',width:2,height:2,depth:2,target,flipY:true,
        minFilter:'nearest',magFilter:'nearest',data:[10,20,30,40,50,60,70,80]}
      const t = scene(descriptor)
      const slice = target==='3d' ? .75 : 1
      sample(t.current,[.25,.25,slice],[70,0,0])
      const start=allocations
      t.current.update({data:[132],width:1,height:1,x:0,y:1,z:1})
      sample(t.current,[.25,.25,slice],[132,0,0])
      sample(t.current,[.75,.25,slice],[80,0,0])
      check(descriptor.data[6]===132 && allocations===start,'partial layer overwrite')
      invalid(()=>t.current.update({data:[0],width:1,height:1,z:2}),'region')
      t.dispose()
    }
    const cube = scene({target:'cube',format:'rgb8',width:1,height:1,
      data:[[1,2,3],[4,5,6],[7,8,9],[10,11,12],[13,14,15],[16,17,18]]})
    sample(cube.current,[1,0,0],[1,2,3])
    sample(cube.current,[0,0,-1],[16,17,18])
    cube.current.update({data:[130,140,150],face:5,width:1,height:1})
    sample(cube.current,[0,0,-1],[130,140,150])
    cube.dispose()
    counts(0)

    // Check explicit sampler parameters and restore a nondefault unpack state.
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH,11)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true)
    const ext = gl.getExtension('EXT_texture_filter_anisotropic')
    const filter = scene({width:2,height:2,data:new Uint8Array(16).fill(255),mipmaps:true,
      wrapS:'repeat',wrapT:'mirror',anisotropy:ext?2:1})
    check(gl.getParameter(gl.UNPACK_ROW_LENGTH)===11 && gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),'leaked pixel store')
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH,0)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false)
    filter.current.bind(1)
    const param = name=>gl.getTexParameter(gl.TEXTURE_2D,name)
    check(param(gl.TEXTURE_MIN_FILTER)===gl.LINEAR_MIPMAP_LINEAR &&
      param(gl.TEXTURE_WRAP_S)===gl.REPEAT && param(gl.TEXTURE_WRAP_T)===gl.MIRRORED_REPEAT &&
      param(gl.TEXTURE_IMMUTABLE_LEVELS)===2 && (!ext || param(ext.TEXTURE_MAX_ANISOTROPY_EXT)===2),'sampler state')
    sample(filter.current,middle,[255,255,255])
    filter.dispose()

    const frame = document.createElement('canvas')
    frame.width=1; frame.height=2
    const ctx=frame.getContext('2d')
    ctx.fillStyle='#ff0000'; ctx.fillRect(0,0,1,1)
    ctx.fillStyle='#00ff00'; ctx.fillRect(0,1,1,1)
    const bitmap = await createImageBitmap(frame)
    const options = {data:bitmap,flipY:true,minFilter:'nearest',magFilter:'nearest'}
    const a=scene(options), b=scene({...options})
    counts(1)
    sample(a.current,[.5,.25,0],[0,255,0])
    sample(b.current,[.5,.75,0],[255,0,0])
    invalid(()=>a.current.replace({...pixel,data:[1]}),'scalar count')
    counts(1)
    sample(a.current,[.5,.25,0],[0,255,0])
    const dynamic={...options,data:frame}
    a.current.replace(dynamic)
    counts(2)
    ctx.fillStyle='#0000ff'; ctx.fillRect(0,0,1,2)
    const start=allocations
    a.current.refresh()
    check(allocations===start,'refresh reallocated storage')
    sample(a.current,middle,[0,0,255])
    sample(b.current,[.5,.75,0],[255,0,0])
    b.current.replace(dynamic)
    counts(1)
    bitmap.close()
    for (let i=0;i<30;i++) {
      a.current.replace({...pixel,data:[i,2,3,255]})
      counts(2)
      a.current.replace(dynamic)
      counts(1)
    }
    a.dispose(); b.dispose()
    counts(0)

    // Supply video frames locally via a canvas stream. No camera or network.
    const surface=document.createElement('canvas')
    surface.width=surface.height=16
    const paint=surface.getContext('2d')
    const stream=surface.captureStream(0)
    const video=document.createElement('video')
    video.muted=true
    video.srcObject=stream
    async function frameAt(color) {
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('video frame timed out')),5000)
        video.requestVideoFrameCallback(()=>{clearTimeout(timeout);resolve()})
        paint.fillStyle=color
        paint.fillRect(0,0,16,16)
        stream.getVideoTracks()[0].requestFrame()
      })
    }
    try {
      await Promise.all([video.play(),frameAt('#000000')])
      const feed=scene({data:video})
      sample(feed.current,middle,[0,0,0])
      await frameAt('#ffffff')
      feed.current.refresh()
      sample(feed.current,middle,[255,255,255])
      feed.dispose()
    } finally {
      stream.getTracks().forEach(track=>track.stop())
      video.srcObject=null
    }
    counts(0)

    // Rebuild from the caller's current descriptor and patched data.
    for (const program of programs.values()) gl.deleteProgram(program)
    programs.clear()
    let active = pixel
    const owner = createResources(gl,scope=>acquireTexture(gl,scope,active))
    const stale = owner.current
    active = {data:[3,4,5,255],width:1,height:1}
    owner.current.replace(active).update({width:1,height:1,data:[130,120,110,255]})
    const loss = gl.getExtension('WEBGL_lose_context')
    function event(type,action) {
      return new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('missing '+type)),5000)
        canvas.addEventListener(type,()=>{clearTimeout(timeout);resolve()},{once:true})
        action()
      })
    }
    await event('webglcontextlost',()=>loss.loseContext())
    live.clear()
    await event('webglcontextrestored',()=>setTimeout(()=>loss.restoreContext(),25))
    invalid(()=>stale.bind(1),'Expired')
    sample(owner.current,middle,[130,120,110])
    owner.dispose()
    counts(0)
    for (const program of programs.values()) gl.deleteProgram(program)
    return {samples,allocations,backend:backend(gl),live:live.size}
  })
  assert.deepEqual(errors,[])
  console.log('Texture color, depth, volumes, cube, sampler state, updates, sharing and recovery passed',result)
} finally {
  await browser?.close()
  server.close()
}
