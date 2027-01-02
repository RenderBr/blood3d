import test from 'node:test'
import assert from 'node:assert/strict'
import {createPlayer} from '../web/interaction.js'

// Exercise scheduler and ABI failures without a browser or the Blood compiler.
// The offline example covers the corresponding real WebAssembly and DOM path.
function fixture(breakOn = -1, hooks = {}, cameraOffset = null) {
  const view = new EventTarget(), frames = new Map()
  let seq = 0, draws = 0, freed = 0, updates = 0
  view.requestAnimationFrame = fn => { frames.set(++seq,fn); return seq }
  view.cancelAnimationFrame = id => frames.delete(id)
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument:{defaultView:view}, clientWidth:320, clientHeight:200,
    getBoundingClientRect:() => ({left:10,top:40,width:320,height:200}),
    focus() {}
  })
  const events = [], errors = [], statuses = []
  const memory = new WebAssembly.Memory({initial:1})
  const length = cameraOffset===null?3:13
  const app = {
    memory, app_state_size:() => length, blood_alloc:() => 16,
    blood_free(ptr,bytes) {
      assert.equal(ptr,16)
      assert.equal(bytes,(length+11+17*2)*4)
      freed++
    },
    app_step(ptr,n,input,inputLength,output,capacity) {
      assert.equal(n,length)
      assert.equal(inputLength,11)
      assert.equal(capacity,34)
      const event = Array.from(new Float32Array(memory.buffer,input,inputLength))
      events.push(event)
      const [kind,time,dt,x,y,w,h,picked] = event
      if (kind === breakOn) return 3
      if (kind === 12) memory.grow(1)
      const state = new Float32Array(memory.buffer,ptr,n)
      if (cameraOffset!==null) {
        state.set([time,1,5, 0,0,0, 0,1,0, .8],3)
        return 0
      }
      if (kind === 0) state[0] += dt*state[1]
      if (kind === 1) state[2] = w/h
      if (kind === 2 || kind === 6) state[1] += picked+1+x+y
      if (kind === 10) state[1] *= -1
      if (kind === 12) state[1] = 1
      if (kind === 0 || kind === 12) {
        const record = new Float32Array(memory.buffer,output,17)
        record.fill(0)
        record[0] = 1
        record[1] = record[6] = record[11] = record[16] = 1
        record[13] = state[0]
        return 1
      }
      return 0
    }
  }
  if (cameraOffset!==null) app.app_camera_offset=()=>cameraOffset
  const player = createPlayer(canvas,{exports:app},{
    count:2, pick:() => 1, draw:() => draws++, fail:error => errors.push(error),
    status(paused,disposed) { statuses.push([paused,disposed]) },
    update(index,matrix) {
      assert.equal(index,1)
      assert.equal(matrix.length,16)
      assert.equal(matrix[15],1)
      updates++
    },
    ...hooks
  })
  return {
    player, canvas, view, events, frames, errors, statuses, app,
    counts:() => ({draws,updates,freed}),
    frame(now) {
      assert.equal(frames.size,1)
      const callback = frames.get(seq)
      frames.clear()
      callback(now)
    },
    input(name,props = {}) {
      canvas.dispatchEvent(Object.assign(new Event(name),{
        clientX:90,clientY:140,pointerId:5,pointerType:'mouse',button:0,buttons:1,...props
      }))
    }
  }
}

test('batched Wasm edits refresh views after growth and paint once per dirty frame', () => {
  const edits = [], paints = []
  const f = fixture(-1,{
    updateFrom(index,data,offset) {
      edits.push({index,data,offset,x:data[offset+12]})
    },
    drawFrame(now) { paints.push([now,edits.length]) }
  })
  const {player,app} = f
  const original = app.app_step
  let step = 0
  app.app_step = (...args) => {
    const changed = original(...args)
    if (!changed || ++step>2) return changed
    // The first tick in a slow display frame moves two objects. The second
    // grows memory and returns only one, leaving a stale second record.
    if (step===2) app.memory.grow(1)
    const data = new Float32Array(app.memory.buffer,args[4],34)
    data[13]=step
    if (step===2) {
      data[30]=NaN
      return 1
    }
    data.copyWithin(17,0,17)
    data[17]=0
    data[30]=20
    return 2
  }
  f.frame(10)
  f.frame(20)
  assert.deepEqual(paints,[])
  f.frame(45)
  assert.deepEqual(f.errors,[])
  assert.deepEqual(edits.map(({index,offset,x})=>[index,offset,x]),[
    [1,1,0], [1,1,1], [0,18,20], [1,1,2]
  ])
  assert.equal(edits[0].data,edits[1].data)
  assert.equal(edits[1].data,edits[2].data)
  assert.notEqual(edits[2].data,edits[3].data)
  assert.equal(edits[3].data.buffer,app.memory.buffer)
  assert.deepEqual(paints,[[45,4]])
  f.frame(46)
  assert.deepEqual(paints,[[45,4]])
  f.frame(63)
  assert.equal(f.events.at(-1)[1],Math.fround(3/60))
  assert.equal(edits[4].data,edits[3].data)
  assert.deepEqual(paints,[[45,4],[63,5]])
  player.pause()
  player.advance(20)
  assert.equal(f.counts().draws,2) // initialization and manual advance
  assert.equal(paints.length,2)
  player.dispose()
})

test('bad trailing matrix is rejected before publishing any batched edits', () => {
  const edits = []
  const f = fixture(-1,{updateFrom(index) { edits.push(index) }})
  const {app} = f
  const original = app.app_step
  app.app_step = (...args) => {
    if (!original(...args)) return 0
    const data = new Float32Array(app.memory.buffer,args[4],34)
    data[17]=0
    data[33]=NaN
    return 2
  }
  f.frame(10)
  f.frame(30)
  assert.deepEqual(edits,[1]) // initial pose only
  assert.match(f.errors[0].message,/non-finite/)
  assert.equal(f.frames.size,0)
  assert.equal(f.counts().freed,1)
})

test('Wasm matrix validation accepts finite float32 extremes and checks every component', () => {
  const edits = []
  const {app,player} = fixture(-1,{updateFrom(index) { edits.push(index) }})
  player.pause()
  const max = (2-2**-23)*2**127
  let invalid = 0, value
  app.app_step = (ptr,n,input,length,output) => {
    const data = new Float32Array(app.memory.buffer,output,34)
    data[0]=0
    data.fill(max,1,17)
    data[17]=1
    data.fill(-max,18)
    if (invalid) data[17+invalid]=value
    return 2
  }
  player.advance(1000/60)
  assert.deepEqual(edits,[1,0,1])
  for (value of [Infinity,-Infinity,NaN]) {
    for (invalid=1;invalid<=16;invalid++) {
      assert.throws(()=>player.advance(1000/60),/non-finite/)
    }
  }
  assert.deepEqual(edits,[1,0,1])
  player.dispose()
})

test('fixed simulation, paused input, resize, replay and Wasm memory growth', () => {
  const f = fixture(), p = f.player
  assert.deepEqual(f.events.map(e => e[0]),[12,1])
  f.frame(10)
  f.frame(60)
  assert.equal(p.tick,3)
  assert.deepEqual(f.counts(),{draws:2,updates:4,freed:0})
  p.pause()
  assert.equal(f.frames.size,0)
  p.record()
  f.input('pointerdown')
  assert.deepEqual(f.events.at(-1),[2,0,0,.25,.5,320,200,1,5,0,1])
  p.advance(100)
  f.input('pointerdown',{pointerType:'touch'})
  f.input('keydown',{keyCode:65})
  f.canvas.clientWidth = 640
  f.view.dispatchEvent(new Event('resize'))
  p.advance(900)
  const log = JSON.parse(JSON.stringify(p.stopRecording()))
  assert.deepEqual(log.events.map(e => [e.kind,e.tick]),[[2,0],[6,6],[10,6],[1,6]])
  assert.equal(log.ticks,60)
  const state = p.state()
  assert(state[0] < 0)
  assert.equal(state[2],Math.fround(3.2))
  assert.deepEqual(p.replay(log,1000/30),state)
  assert.deepEqual(p.replay(log,Array(144).fill(1000/144)),state)
  assert(p.paused)
  assert.equal(f.frames.size,0)
  p.resume()
  p.resume()
  f.frame(10000)
  assert.equal(p.tick,60)
  f.frame(10017)
  assert.equal(p.tick,61)
  p.dispose()
  p.dispose()
  assert.equal(f.events.at(-1)[0],13)
  assert.equal(f.counts().freed,1)
  assert.equal(f.frames.size,0)
  const sent = f.events.length
  f.input('pointerdown')
  f.view.dispatchEvent(new Event('resize'))
  assert.equal(sent,f.events.length)
  assert.throws(() => p.resume(),/disposed/)
  assert.deepEqual(f.errors,[])
  assert.deepEqual(f.statuses,[[false,false],[true,false],[false,false],[true,true]])
})

test('invalid app output cancels animation and releases the Wasm allocation', () => {
  const f = fixture(0)
  f.frame(1)
  f.frame(20)
  assert.equal(f.errors.length,1)
  assert.match(f.errors[0].message,/too many/)
  assert.equal(f.frames.size,0)
  assert.equal(f.counts().freed,1)
  assert(f.player.disposed)
  assert.deepEqual(f.statuses.at(-1),[true,true])
})

test('replay pauses a running player and reflects the paused state in the UI', () => {
  const f = fixture()
  f.player.record()
  f.frame(10)
  f.frame(60)
  const log = f.player.stopRecording()
  f.player.replay(log)
  assert.equal(f.frames.size,0)
  assert.deepEqual(f.statuses,[[false,false],[true,false]])
  f.player.dispose()
  assert.deepEqual(f.statuses.at(-1),[true,true])
})
test('camera-only updates draw without model records and reject invalid state',()=>{
  const views=[]
  const camera=lens=>views.push(Array.from(lens))
  assert.throws(()=>fixture(-1,{},3),/camera hook/)
  assert.throws(()=>fixture(-1,{camera},4),/ten state floats/)
  const f=fixture(-1,{camera},3)
  f.player.pause()
  f.app.memory.grow(1)
  f.player.advance(250)
  assert.equal(views.at(-1)[0],.25)
  assert.deepEqual(f.counts(),{draws:2,updates:0,freed:0})
  f.app.app_step=(ptr,n)=>{
    new Float32Array(f.app.memory.buffer,ptr,n)[12]=NaN
    return 0
  }
  assert.throws(()=>f.player.advance(250),/Invalid animated camera/)
  assert.equal(f.counts().draws,2)
  f.player.dispose()
  assert.equal(f.counts().freed,1)
})
