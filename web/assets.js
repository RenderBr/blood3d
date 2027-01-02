// Managers own their cache and decoded image handles. Logical URLs remain
// stable even if a resolver routes a model and its dependencies to a CDN.
export class AssetError extends Error {
  constructor(code, {id='',url=''}, hint, status=0, cause) {
    super((id || url || 'Manifest')+' · '+hint,{cause})
    this.name = 'AssetError'
    Object.assign(this,{code:'asset.'+code,id,url,hint,status})
  }
}

function assetURL(value, base, entry) {
  try {
    if (!(value instanceof URL) && (typeof value!=='string' || !value.trim())) throw Error('Empty URL')
    const result = new URL(value,base)
    if (!['file:','http:','https:'].includes(result.protocol) || result.username || result.password) {
      throw Error('Unsupported protocol or credentials')
    }
    result.hash = ''
    return result.href
  } catch (cause) {
    throw new AssetError('url',entry,'Use a relative path or HTTP(S) URL without credentials.',0,cause)
  }
}

function assetKind(kind, entry) {
  if (!['bytes','image','json'].includes(kind)) {
    throw new AssetError('kind',entry,'Choose bytes, image or json.')
  }
  return kind
}

async function assetBytes(entry, signal, onProgress) {
  const {id,url,base64} = entry
  const notify = (loaded,total,done=false) => {
    onProgress?.({id,url,loaded,total,done})
    signal.throwIfAborted()
  }
  let data
  if (base64!=null) {
    try {
      data = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
    } catch (cause) {
      throw new AssetError('decode',entry,'Check the embedded base64 bytes.',0,cause)
    }
  } else {
    if (url.startsWith('file:')) {
      throw new AssetError('file',entry,'Embed this file or serve the page and assets over HTTP(S).')
    }
    const response = await fetch(url,{signal})
    if (!response.ok) {
      await response.body?.cancel()
      throw new AssetError('http',entry,'HTTP '+response.status+' while loading '+url,response.status)
    }
    const header = response.headers.get('Content-Length')
    const total = header && !response.headers.get('Content-Encoding') ? Number(header) : null
    notify(0,total)
    const reader = response.body?.getReader()
    let loaded = 0
    const parts = []
    while (reader) {
      const {done,value} = await reader.read()
      if (done) break
      parts.push(value)
      loaded += value.length
      notify(loaded,total)
    }
    data = new Uint8Array(loaded)
    let offset = 0
    for (const chunk of parts) {
      data.set(chunk,offset)
      offset += chunk.length
    }
  }
  notify(data.length,data.length,true)
  return data
}

// Share one task across callers, but cancel it only after the last interested
// caller leaves. Decoder tasks subscribe to the same byte task as raw readers.
function assetTask(cache, key, entry, signal, start) {
  const cancelled = () => new AssetError('cancelled',entry,'This load was cancelled.')
  if (signal?.aborted) return Promise.reject(cancelled())
  let job = cache.get(key)
  if (job?.done) return Promise.resolve(job.value)
  if (!job) {
    const controller = new AbortController()
    const waiters = new Set()
    job = {
      waiters,
      cancel() {
        controller.abort()
        for (const w of waiters) w.stop()
      }
    }
    cache.set(key,job)
    // Subscribe the first caller before invoking synchronous progress hooks.
    Promise.resolve().then(() => {
      controller.signal.throwIfAborted()
      return start(controller.signal)
    }).then(value => {
      if (controller.signal.aborted) {
        if (entry.kind==='image') value.close()
        if (entry.kind==='reader') value.release()
        return
      }
      job.done = true
      job.value = value
      for (const w of waiters) w.succeed(value)
    },error => {
      if (cache.get(key)===job) cache.delete(key)
      for (const w of waiters) w.fail(error)
    })
  }
  return new Promise((resolve,reject) => {
    function finish() {
      job.waiters.delete(waiter)
      signal?.removeEventListener('abort',leave)
    }
    function leave() {
      finish()
      reject(cancelled())
      if (!job.waiters.size) {
        cache.delete(key)
        job.cancel()
      }
    }
    const waiter = {
      stop() {
        finish()
        reject(new AssetError('disposed',entry,'Create a new asset manager.'))
      },
      succeed(value) { finish(); resolve(value) },
      fail(error) {
        finish()
        // A failed shared request identifies the requesting alias, too.
        if (error instanceof AssetError) {
          reject(new AssetError(error.code.slice(6),entry,error.hint,error.status,error.cause))
        } else reject(new AssetError('network',entry,'Check connectivity and CORS for '+entry.url,0,error))
      }
    }
    job.waiters.add(waiter)
    signal?.addEventListener('abort',leave,{once:true})
  })
}

export function makeAssetManager({entries=[],baseURL,resolveURL,onProgress,readers={}}={}) {
  const page = globalThis.document?.baseURI ?? globalThis.location?.href
  const base = assetURL(baseURL ?? page,page,{})
  const assets = new Map(), sources = new Map()
  const bytes = new Map(), json = new Map(), images = new Map()
  const registry=new Map(Object.entries(readers)), decoded=new Map()
  for(const [name,reader] of registry) {
    if(!name.trim() || typeof reader!=='function') throw new AssetError('reader',{},'Supply named reader functions.')
  }
  let disposed = false
  if (!Array.isArray(entries)) throw new AssetError('manifest',{},'Provide an array of asset entries.')
  for (const item of entries) {
    if (typeof item?.id!=='string' || !item.id.trim()) throw new AssetError('id',{},'Provide a nonblank asset ID.')
    const {id,base64} = item
    if (assets.has(id)) throw new AssetError('duplicate_id',item,'Give each asset a unique ID.')
    const url = assetURL(item.url ?? id,base,item)
    const kind = assetKind(item.kind ?? 'bytes',item)
    if (base64!=null && typeof base64!=='string') {
      throw new AssetError('manifest',item,'Provide base64 text or omit it for hosted files.')
    }
    const entry = {id,url,kind,base64:base64 ?? null}
    const other = sources.get(url)
    if (other && other.base64!==entry.base64) {
      throw new AssetError('conflict',entry,'Use a different URL from '+other.id+' or share its source.')
    }
    assets.set(id,entry)
    if (!other) sources.set(url,entry)
  }

  function live(id) {
    if (disposed) throw new AssetError('disposed',{id},'Create a new asset manager.')
  }
  function lookup(id) {
    live(id)
    const entry = assets.get(id)
    if (!entry) throw new AssetError('unknown',{id},'Choose an ID in the asset manifest.')
    return entry
  }

  function read(entry,signal) {
    return assetTask(bytes,entry.url,{...entry,kind:'bytes'},signal,
      token => assetBytes(entry,token,onProgress))
  }

  async function request(source, {kind=source.kind,signal}={}, parentID) {
    const entry = {...source,kind:assetKind(kind,source)}
    if (resolveURL && source.base64==null) {
      let result
      try {
        result = resolveURL(entry.url,{id:entry.id,kind,parentID})
      } catch (cause) {
        throw new AssetError('resolve',entry,'Asset URL resolver failed.',0,cause)
      }
      entry.url = assetURL(result,base,entry)
      entry.base64 = sources.get(entry.url)?.base64
      live(entry.id)
    }
    if (kind==='bytes') return read(entry,signal)
    return assetTask(kind==='json' ? json : images,entry.url,entry,signal,async token => {
      const data = await read(entry,token)
      token.throwIfAborted()
      try {
        if (kind==='json') return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
        return await createImageBitmap(new Blob([data]))
      } catch (cause) {
        // Permit a corrected response to replace malformed bytes on retry.
        if (bytes.get(entry.url)?.value===data) bytes.delete(entry.url)
        throw new AssetError('decode',entry,'Cannot decode '+kind+' at '+entry.url,0,cause)
      }
    })
  }

  async function load(id,options) {
    return request(lookup(id),options)
  }
  async function dependency(parentID,path,options) {
    const parent = lookup(parentID)
    const url = assetURL(path,parent.url,parent)
    return request(sources.get(url) ?? {id:parentID,url,kind:'bytes'},options,parentID)
  }
  // A reader owns its derivatives. Raw and sibling assets are borrowed
  // from this manager. Only declared URLs may be reached through a file.
  async function parse(id,format,{signal,metersPerUnit=1}={}) {
    const source=lookup(id)
    const reader=registry.get(format)
    const entry={id,url:source.url,kind:'reader'}
    if(!reader) throw new AssetError('reader',entry,'Choose a registered reader format.')
    if(!Number.isFinite(metersPerUnit)||metersPerUnit<=0) throw new AssetError('units',entry,'Use a positive metersPerUnit.')
    const key=JSON.stringify([id,format,metersPerUnit])
    const result=await assetTask(decoded,key,entry,signal,async token=>{
      const cleanups=[]
      let released=false
      function release() {
        if(released) return
        released=true
        for(const cleanup of cleanups.reverse()) {
          try { cleanup() } catch(error) { console.error('Asset cleanup',error) }
        }
        cleanups.length=0
      }
      function own(value,cleanup=v=>v.dispose()) {
        if(released) { cleanup(value);token.throwIfAborted();throw Error('Reader already released.') }
        cleanups.push(()=>cleanup(value))
        return value
      }
      token.addEventListener('abort',release,{once:true})
      try {
        const data=await request(source,{kind:'bytes',signal:token})
        token.throwIfAborted()
        const value=await reader({id,url:source.url,format,metersPerUnit,bytes:data,signal:token,own,
          dependency(path,kind='bytes') {
            token.throwIfAborted()
            const url=assetURL(path,source.url,entry)
            if(!sources.has(url)) throw new AssetError('dependency',entry,'Declare the dependency '+url+' in the asset manifest.')
            return dependency(id,path,{kind,signal:token})
          }})
        token.throwIfAborted()
        return {value,release}
      } catch(cause) {
        release()
        if(cause instanceof AssetError) throw cause
        throw new AssetError('parse',entry,'Check '+format+' input. '+(cause?.message??'Reader failed.'),0,cause)
      }
    })
    return result.value
  }
  async function preload({signal}={}) {
    live()
    return new Map(await Promise.all([...assets.keys()].map(async id => [id,await load(id,{signal})])))
  }
  function dispose() {
    if (disposed) return
    disposed = true
    for (const cache of [decoded,images,json,bytes]) {
      for (const job of cache.values()) {
        if (!job.done) job.cancel()
        else if (cache===decoded) job.value.release()
        else if (cache===images) job.value.close()
      }
      cache.clear()
    }
    sources.clear()
    assets.clear()
  }
  return {load,dependency,read:parse,preload,dispose,get disposed() {return disposed}}
}
