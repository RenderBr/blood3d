import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { buildRunner } from '../tools/runner.mjs'
import { serve, serveStreet } from '../tools/server.mjs'

const { server, url } = await serve(0, buildRunner('examples/still-life','report'), true)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(url+'?benchmark')
  const result = await page.evaluate(async () => {
    const { makeRenderer, loadWorld, drawsFor, readPixels, programFor, context } = await import('/world.js')
    const { resourceCounts, createResources } = await import('/resources.js')
    const { compileDraws } = await import('/batches.js')
    const check = (ok, what) => { if (!ok) throw Error(what) }
    const same = (a,b) => a.length === b.length && a.every((v,i) => v === b[i])
    const canvas = () => Object.assign(document.createElement('canvas'), {width:240,height:180})
    const world = await loadWorld('/world.wasm')
    const draws = drawsFor(world.scene)
    const plan = compileDraws(world, draws)
    const camera = world.camera(4/3)
    const first = canvas(), second = canvas()
    const gl = context(first)
    const live = new Set()
    let doubleDeletes = 0
    // Check real WebGL calls independently of the renderer's own accounting.
    for (const type of ['Buffer','Program','Texture','VertexArray','Framebuffer','Renderbuffer','Shader']) {
      const create = gl['create'+type].bind(gl), remove = gl['delete'+type].bind(gl)
      gl['create'+type] = (...args) => {
        const obj = create(...args)
        if (obj) live.add(obj)
        return obj
      }
      gl['delete'+type] = obj => {
        if (obj && !live.delete(obj)) doubleDeletes++
        remove(obj)
      }
    }
    function baseline() {
      check(!live.size && !doubleDeletes,'Leaked or double-deleted WebGL objects')
      check(Object.values(resourceCounts(gl)).every(n=>n===0),'Resource counters did not return to baseline')
      check(gl.getError()===gl.NO_ERROR,'WebGL error')
    }
    const ext = gl.getExtension('WEBGL_lose_context')
    check(ext,'WEBGL_lose_context unavailable')
    async function event(name, trigger) {
      await new Promise((resolve,reject) => {
        const timeout = setTimeout(()=>reject(Error('No '+name)),5000)
        first.addEventListener(name,()=>{ clearTimeout(timeout); resolve() },{once:true})
        trigger()
      })
    }
    async function lose() {
      await event('webglcontextlost',()=>ext.loseContext())
      live.clear()
      check(!resourceCounts(gl).buffers && !resourceCounts(gl).programs,'Lost handles still counted')
    }
    async function restore() {
      await event('webglcontextrestored',()=>setTimeout(()=>ext.restoreContext(),25))
    }

    // Dynamic streams retain source order across batches and singleton draws.
    // The first two boxes coincide to exercise the equal-depth ID tie.
    {
      const objects = Array.from({length:24},(_,i)=>({
        id:String(i), shape:i===20?'sphere':'box', color:i%2?0xe54731:0x3399ee,
        material:i%3?'lit':'unlit', dimensions:[.45,.45,.45],
        world:[1,0,0,0,0,1,0,0,0,0,1,0,((i||1)%6-2.5)*.65,.5,Math.floor(i/6)-1.5,1]
      }))
      const report = {objects}
      const source = {...world,scene:{...world.scene,objects}}
      const moving = makeRenderer(first,{...source,dynamic:true})
      const direct = makeRenderer(second,{...source,fast:false})
      check(moving.stats.calls===3 && moving.stats.direct===1,'Incorrect dynamic batch boundaries')
      const writes = []
      const upload = gl.bufferSubData
      gl.bufferSubData = function(...args) {
        writes.push(args[4])
        return upload.apply(this,args)
      }
      function compare() {
        for (const ids of [false,true]) {
          direct.draw(camera,ids)
          moving.draw(camera,ids)
          check(same(readPixels(gl),readPixels(direct.gl)),'Dynamic batch changed color or IDs')
        }
      }
      compare()
      check(!writes.length,'Unchanged instances were uploaded')
      for (const i of [2,18,20,23]) objects[i].world[13]+=1
      objects[18].dimensions[0]*=-1
      objects[23].world[9]=.2
      const bad = structuredClone(report)
      bad.objects.at(-1).world[5]=1e100
      let rejected=false
      try { moving.updateTransforms(bad) } catch { rejected=true }
      check(rejected && moving.draws[2].matrix[13]===.5,'Non-finite update partially applied')
      for (const r of [moving,direct]) {
        check(r.updateTransforms(report)===4 && !r.updateTransforms(report),'Wrong changed transform count')
      }
      compare()
      check(same(writes,[16,16,16]),'Sparse edits must upload only the three changed instance matrices')
      writes.length=0
      for (const r of [moving,direct]) for (let i=1;i<10;i++) r.draws[i].matrix[12]+=.5
      compare()
      check(writes.length===1,'Adjacent edits were not combined')
      gl.bufferSubData=upload
      await lose()
      for (const r of [moving,direct]) r.draws[1].matrix[13]+=1
      direct.draw(camera,true)
      await restore()
      check(same(readPixels(gl),readPixels(direct.gl)),'Restored ID pass missed an edit made during loss')
      compare()
      moving.dispose()
      direct.dispose()
      baseline()
    }

    // Track sparse writes across bit 31, a singleton and a mixed run. Count
    // matrix reads as well as comparing frames to catch accidental full scans.
    {
      const objects = Array.from({length:98},(_,i)=>({
        id:String(i), shape:i===64 || (i>=82 && i%2===0) ? 'sphere' : 'box',
        color:i%2?0xe54731:0x3399ee, material:'unlit', dimensions:[.2,.2,.2],
        world:[1,0,0,0,0,1,0,0,0,0,1,0,(i%10-4.5)*.45,.5,(Math.floor(i/10)-4.5)*.45,1]
      }))
      const source = {...world,scene:{...world.scene,objects}}
      const tracked = makeRenderer(first,{...source,dynamic:true,trackedTransforms:true})
      check(tracked.stats.calls===4,'Expected two runs of boxes, a sphere and a batch of pairs')
      const direct = makeRenderer(second,{...source,fast:false})
      let reads = 0
      const uploads = []
      const write = gl.bufferSubData
      gl.bufferSubData = function(...args) {
        uploads.push([args[1],args[4]])
        return write.apply(this,args)
      }
      for (const draw of tracked.draws) {
        const matrix=draw.matrix
        Object.defineProperty(draw,'matrix',{get(){ reads++; return matrix }})
      }
      const values = new Float32Array(24)
      function edit(i) {
        direct.draws[i].matrix[13]+=.25
        values.set(direct.draws[i].matrix,5)
        tracked.setMatrix(i,values,5)
      }
      function compare() {
        for (const ids of [false,true]) {
          direct.draw(camera,ids)
          tracked.draw(camera,ids)
          check(same(readPixels(gl),readPixels(direct.gl)),'Tracked changes altered color or IDs')
        }
      }
      compare()
      check(!uploads.length,'Initial tracked draw uploaded redundant matrices')
      // Bad input must neither publish a partial pose nor dirty an upload.
      const originalMatrix=tracked.draws[0].matrix.slice()
      for (const invalid of [NaN,Infinity,-Infinity]) for (let j=0;j<16;j++) {
        const input=new Float32Array(16).fill(2)
        input[j]=invalid
        let rejected=false
        try { tracked.setMatrix(0,input) } catch { rejected=true }
        check(rejected && same(originalMatrix,tracked.draws[0].matrix),'Invalid float32 edit committed')
      }
      compare()
      check(!uploads.length,'Rejected edit dirtied the instance buffer')
      const extremes=new Float32Array(16).fill(3.4028234663852886e38)
      extremes[0]=-0
      tracked.setMatrix(0,extremes)
      check(extremes.every((v,i)=>Object.is(v,tracked.draws[0].matrix[i])),'Finite values changed')
      tracked.setMatrix(0,originalMatrix)
      // A gap after a dense range must retain all earlier edits, including
      // the partial words at either end. Also grow the range backwards.
      for (let i=58;i>=7;i--) edit(i)
      for (const i of [70,2,32,60,92]) edit(i)
      compare()
      for (const r of [tracked,direct]) check(r.updateTransforms({objects})===56,'Sparse transition count')
      compare()
      uploads.length=0
      for (let i=0;i<64;i++) edit(i)
      compare()
      check(uploads.length===1 && uploads[0][0]===0 && uploads[0][1]===64*16,
        'Contiguous changes must stream only matrices in a single upload')
      for (const r of [tracked,direct]) check(r.updateTransforms({objects})===64,'Dense update count')
      compare()
      gl.bufferSubData=write
      for (const i of [96,31,32,64,65,63,31,97]) edit(i)
      reads=0
      compare()
      check(reads<=7,'Tracked draw scanned unchanged matrices or read the same edit twice')
      reads=0
      compare()
      check(!reads,'Clean draw visited tracked matrices')
      for (const args of [[-1,values],[98,values],[0,values,9],[1,Array(16).fill(1e99)]]) {
        let rejected=false
        try { tracked.setMatrix(...args) } catch { rejected=true }
        check(rejected,'Invalid tracked matrix accepted')
      }
      compare()
      for (const r of [tracked,direct]) check(r.updateTransforms({objects})===7,'Invalid tracked report')
      compare()
      edit(62)
      await lose()
      edit(93)
      direct.draw(camera,true)
      await restore()
      check(same(readPixels(gl),readPixels(direct.gl)),'Lost pending tracked edits during restoration')
      compare()
      tracked.dispose()
      let refused=false
      try { tracked.setMatrix(0,originalMatrix) } catch { refused=true }
      check(refused,'Disposed renderer accepted a transform')
      direct.dispose()
      baseline()
    }

    // Alternating input, singleton and same-shape runs must coexist in the
    // same program without changing the draw order or the tracked offsets.
    {
      const shapes=[...Array(8).fill(['box','sphere']).flat(),'plane','box','box','box',
        ...Array(4).fill(['sphere','plane']).flat(),'box']
      const objects = shapes.map((shape,i)=>({
        id:String(i),shape,color:i%2 ? 0x29aaff : 0xf04e42,
        material:i%3?'lit':'unlit',dimensions:[.4,.4,.4],
        world:[1,0,0,0,0,1,0,0,0,0,1,0,(i%6-2.5)*.68,.5,Math.floor(i/6)-2,1]
      }))
      // Duplicate two boxes at identical depth and force different materials.
      objects[2].world=objects[0].world.slice()
      objects[2].color=0x47f08c
      const source={...world,scene:{...world.scene,objects}}
      const direct=makeRenderer(second,{...source,fast:false})
      const paired=makeRenderer(first,{...source,dynamic:true,trackedTransforms:true})
      check(paired.stats.calls===5 && paired.stats.direct===2,'Mixed runs did not coalesce')
      check(paired.stats.triangles===direct.stats.triangles,'Mixed pairing changed triangle count')
      function compare() {
        for (const ids of [false,true]) {
          direct.draw(camera,ids)
          paired.draw(camera,ids)
          check(same(readPixels(gl),readPixels(direct.gl)),'Mixed geometry changed color or IDs')
        }
      }
      compare()
      for (const index of [0,1,16,18,20,27,28]) {
        const matrix=direct.draws[index].matrix
        matrix[13]+=.6
        matrix[0]*=-1
        paired.setMatrix(index,matrix)
      }
      compare()
      paired.rebuild()
      compare()
      paired.dispose()
      direct.dispose()
      baseline()
    }

    // One context can share immutable source arrays and programs across scenes.
    const a = makeRenderer(first,{...plan,fast:false},draws)
    a.draw(camera)
    const original = readPixels(gl)
    const counts = a.resources
    const dark = {...plan.scene, lighting:{...plan.scene.lighting,ambient:0,directional:0,background:0}}
    const b = makeRenderer(first,{...plan,scene:dark,fast:false},draws)
    check(counts.buffers>0 && counts.programs>0,'Expected live renderer resources')
    check(b.resources.buffers===counts.buffers && b.resources.programs===counts.programs,'No GPU sharing')
    b.draw(camera)
    check(!same(readPixels(gl),original),'Lighting should differ')
    a.draw(camera)
    check(same(readPixels(gl),original),'Switching renderers leaked shared uniforms or VAO state')
    const c = makeRenderer(second,{...plan,fast:false},draws)
    c.draw(camera)
    check(c.resources.owners===1 && same(readPixels(c.gl),original),'Canvas isolation')
    b.dispose(); b.dispose()
    a.draw(camera)
    check(same(readPixels(gl),original),'Disposing a peer invalidated the survivor')
    a.dispose()
    baseline()
    c.draw(camera)
    check(same(readPixels(c.gl),original),'Disposal on one canvas affected another')
    c.dispose()

    // Allocate a complete render target and share its attachments by identity.
    function target(scope, key) {
      const texture = scope.texture(key,t=>{
        gl.bindTexture(gl.TEXTURE_2D,t)
        gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,8,8)
      })
      const depth = scope.renderbuffer(key,r=>{
        gl.bindRenderbuffer(gl.RENDERBUFFER,r)
        gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,8,8)
      })
      const framebuffer = scope.framebuffer(key,f=>{
        gl.bindFramebuffer(gl.FRAMEBUFFER,f)
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth)
        check(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE,'Incomplete target')
        gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      })
      return {texture,framebuffer}
    }
    for (let i=0;i<5;i++) {
      const key = {}
      let next = key
      const one = createResources(gl,s=>target(s,key))
      const two = createResources(gl,s=>target(s,next))
      check(one.current.framebuffer===two.current.framebuffer && resourceCounts(gl).textures===1,'Target sharing')
      next = {}
      two.rebuild()
      check(resourceCounts(gl).textures===2 && one.current.texture!==two.current.texture,'Target replacement')
      one.dispose(); one.dispose()
      check(gl.isTexture(two.current.texture) && resourceCounts(gl).framebuffers===1,'Incorrect target disposal')
      two.dispose()
      const r = makeRenderer(first,plan,draws)
      r.draw(camera)
      check(r.stats.path==='fast','Exercise lazy sphere resources')
      r.rebuild(); r.draw(camera)
      r.dispose(); r.dispose()
      baseline()
    }

    // Mid-construction failure must roll back all allocations, including shaders.
    let rejected = false
    try {
      createResources(gl,s=>{
        target(s,{})
        programFor(gl,{vertexShader:'invalid',fragmentShader:''},s)
      })
    } catch { rejected = true }
    check(rejected,'Invalid shader accepted')
    baseline()

    // Loss drops stale handles. Restore resources before repainting the last
    // visible renderer, even when a different renderer was created last.
    const r = makeRenderer(first,plan,draws)
    const other = makeRenderer(first,{...plan,scene:dark},draws)
    const gone = makeRenderer(first,plan,draws)
    const sharedKey = {}
    const offscreen = createResources(gl,s=>target(s,sharedKey))
    const oldTexture = offscreen.current.texture
    r.draw(camera)
    const fast = readPixels(gl)
    await lose()
    check(r.state==='lost' && r.draw(camera)===false,'Lost state did not suspend drawing')
    gone.dispose()
    await restore()
    check(r.state==='ready' && other.state==='ready' && gone.state==='disposed','Restoration state')
    check(same(fast,readPixels(gl)),'Restored frame differs')
    check(oldTexture!==offscreen.current.texture && gl.isTexture(offscreen.current.texture),'Texture was not recreated')
    other.draw(camera)
    r.draw(camera,true)
    const ids = readPixels(gl)
    await lose(); await restore()
    check(same(ids,readPixels(gl)),'Restored ID frame differs')
    other.dispose(); r.dispose(); offscreen.dispose()
    baseline()

    // Missing CPU data is explicit and recoverable after the caller refills it.
    const geometry = new Map(plan.geometry)
    const broken = makeRenderer(first,{...plan,geometry},draws)
    broken.draw(camera,false,true)
    await lose()
    geometry.clear()
    await restore()
    check(broken.state==='failed' && /Missing retained geometry/.test(broken.error?.message),'Missing restore diagnostic')
    check(!live.size,'Partial restoration leaked resources')
    for (const [shape,data] of plan.geometry) geometry.set(shape,data)
    broken.rebuild()
    broken.draw(camera,false,true)
    check(same(original,readPixels(gl)),'Recovery after replacing source data failed')
    broken.dispose()
    world.dispose(); world.dispose()
    baseline()
    return {sharedBuffers:counts.buffers, sharedPrograms:counts.programs, live:live.size, doubleDeletes}
  })
  assert.deepEqual(errors,[])
  console.log('Resource sharing, replacement, disposal and WebGL restoration passed',result)
  // The full street builds several large geometry sets. Keep the separate
  // stress test opt-in so the regular suite also fits on small machines.
  if (process.argv.includes('--street')) {
    const street = await serveStreet(0,buildRunner('bench/street','report'))
    try {
      for (const adaptive of [true,false]) {
        await page.goto(street.url+'?capture')
        const paths = await page.evaluate(async adaptive => {
          const { setup } = await import('/street/main.js')
          const { readPixels } = await import('/world.js')
          const app = await setup(192,256,!adaptive,adaptive)
          try {
            const paths = []
            for (let i=0;i<app.engines.length;i+=2) {
              const engine = app.engines[i], gl = engine.gl
              engine.draw(app.frame(23))
              const original = readPixels(gl)
              if (engine.resources.textures!==(engine.vertexPacking ? 3 : 2)) throw Error('Incorrect texture count')
              const once = name => new Promise((resolve,reject) => {
                const timeout = setTimeout(()=>reject(Error('No '+name)),10000)
                gl.canvas.addEventListener(name,()=>{clearTimeout(timeout);resolve()},{once:true})
              })
              const ext = gl.getExtension('WEBGL_lose_context')
              const loss = once('webglcontextlost')
              ext.loseContext()
              await loss
              const restored = once('webglcontextrestored')
              setTimeout(()=>ext.restoreContext(),30)
              await restored
              if (engine.error) throw engine.error
              if (!readPixels(gl).every((v,k)=>original[k]===v)) throw Error('Changed street image')
              paths.push(app.info.paths[i])
            }
            return paths
          } finally { app.close() }
        },adaptive)
        console.log(adaptive?'Adaptive':'Full detail',paths,'restored with identical pixels')
      }
      assert.deepEqual(errors,[])
    } finally { street.server.close() }
  }
} finally {
  await browser.close()
  server.close()
}
