// One registry per WebGL context. A key identifies immutable content for the
// lifetime of its owners. Give changed content a new key, even on the same GPU.
const gpuPools = new WeakMap()
const gpuTypes = ['Buffer','VertexArray','Texture','Program','Framebuffer','Renderbuffer']

export function resourceCounts(gl) {
  const pool = gpuPools.get(gl)
  const counts = { owners:pool?.owners.size ?? 0 }
  for (const type of gpuTypes) counts[type[0].toLowerCase()+type.slice(1)+'s'] = pool?.live[type].size ?? 0
  return counts
}

function gpuPool(gl) {
  if (gpuPools.has(gl)) return gpuPools.get(gl)
  const live = Object.fromEntries(gpuTypes.map(type => [type, new Map()]))
  const owners = new Set()
  const pool = {live, owners, active:null, last:null, lost:false}
  function lost(event) {
    event.preventDefault()
    pool.lost = true
    pool.active = null
    // WebGL invalidated every handle. Never delete a stale handle in a new
    // generation, even if its owner was disposed while the context was lost.
    for (const map of Object.values(live)) map.clear()
    for (const owner of owners) owner.lost()
  }
  function restored() {
    pool.lost = false
    for (const owner of owners) owner.restore()
    // Rebuild all owners first, including post-processing passes. Only the
    // last renderer which drew to this canvas gets to repaint its frame.
    pool.last?.redraw()
  }
  gl.canvas.addEventListener('webglcontextlost',lost)
  gl.canvas.addEventListener('webglcontextrestored',restored)
  pool.detach = () => {
    gl.canvas.removeEventListener('webglcontextlost',lost)
    gl.canvas.removeEventListener('webglcontextrestored',restored)
    gpuPools.delete(gl)
  }
  gpuPools.set(gl,pool)
  return pool
}

// The builder runs synchronously on creation, replacement and restoration.
// Do not cache raw handles across these calls. Resources acquired later by
// the same scope (e.g. lazily uploaded sphere tiers) have the same lifetime.
export function createResources(gl, build) {
  if (gl.isContextLost()) throw Error('Cannot allocate resources while the WebGL context is lost')
  const pool = gpuPool(gl)
  let state, value, error, cleanup
  function release() {
    pool.active = null
    value = null
    if (!cleanup) return
    const stack = cleanup
    cleanup = null
    let failure
    for (let i=stack.length-1; i>=0; i--) {
      try { stack[i]() } catch (cause) { failure ??= cause }
    }
    if (failure) throw failure
  }
  function rebuild() {
    if (state === 'disposed') throw Error('GPU resources have been disposed')
    if (pool.lost || gl.isContextLost()) throw Error('WebGL context lost')
    try { release() }
    catch (cause) { state = 'failed'; error = cause; throw cause }
    error = null
    const stack = cleanup = []
    // An initializer runs only for the first user of a key on this context.
    function acquire(type, key = Symbol(), init, detachable = false) {
      if (stack !== cleanup) throw Error('Expired GPU resource scope')
      const map = pool.live[type]
      let entry = map.get(key)
      if (!entry) {
        const handle = gl['create'+type]()
        if (!handle) throw Error('Failed to allocate WebGL '+type)
        entry = {handle,refs:0}
        map.set(key,entry)
      }
      entry.refs++
      function drop() {
        if (--entry.refs === 0) {
          map.delete(key)
          gl['delete'+type](entry.handle)
        }
      }
      stack.push(drop)
      // Replacements can fail while the scope is already active. Roll back
      // the failed acquisition immediately, leaving the previous lease live.
      function detach() {
        if (stack !== cleanup) return
        const at = stack.indexOf(drop)
        if (at < 0) return
        stack.splice(at,1)
        drop()
      }
      try { if (entry.refs === 1) init?.(entry.handle) }
      catch (error) { detach(); throw error }
      if (!detachable) return entry.handle
      let released = false
      return {
        get handle() {
          if (released || stack !== cleanup) throw Error('Expired GPU resource lease')
          return entry.handle
        },
        release() { released = true; detach() }
      }
    }
    const scope = {
      buffer: (key,init) => acquire('Buffer',key,init),
      vertexArray: () => acquire('VertexArray'),
      texture: (key,init) => acquire('Texture',key,init),
      textureLease: (key,init) => acquire('Texture',key,init,true),
      program: (key,init) => acquire('Program',key,init),
      framebuffer: (key,init) => acquire('Framebuffer',key,init),
      renderbuffer: (key,init) => acquire('Renderbuffer',key,init),
      onDispose(fn) {
        if (stack !== cleanup) throw Error('Expired GPU resource scope')
        stack.push(fn)
      }
    }
    try {
      value = build(scope)
      state = 'ready'
    } catch (cause) {
      state = 'failed'
      error = cause
      release()
      throw cause
    }
  }
  function dispose() {
    if (state === 'disposed') return
    state = 'disposed'
    try { release() }
    finally {
      if (pool.last === owner) pool.last = null
      pool.owners.delete(owner)
      if (!pool.owners.size) pool.detach()
    }
  }
  const owner = {
    lost() {
      value = cleanup = null
      state = 'lost'
    },
    restore() {
      try { rebuild() }
      catch (cause) {
        state = 'failed'
        error = new Error('WebGL restoration failed: '+cause.message, {cause})
      }
    },
    redraw() {
      try { value?.redraw?.() }
      catch (cause) { error = cause; state = 'failed' }
    }
  }
  pool.owners.add(owner)
  try { rebuild() }
  catch (cause) { dispose(); throw cause }
  function current() {
    if (state === 'ready') return value
    if (state === 'failed') throw error
    throw Error(state === 'lost' ? 'WebGL context lost' : 'GPU resources have been disposed')
  }
  return {
    get state() { return state },
    get error() { return error },
    get current() { return current() },
    use() {
      const instance = current()
      if (pool.active !== owner) {
        instance.activate?.()
        pool.active = owner
      }
      pool.last = owner
      return instance
    },
    dispose, rebuild
  }
}
