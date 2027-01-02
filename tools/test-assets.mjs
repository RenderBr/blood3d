import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { chromium } from 'playwright'

const source = readFileSync(new URL('../web/assets.js',import.meta.url),'utf8')
const requests = new Map(), closed = new Set()
const host = createServer((req,res) => {
  const url = req.url
  const attempt = (requests.get(url) ?? 0)+1
  requests.set(url,attempt)
  res.setHeader('Cache-Control','no-store')
  if (url==='/') return res.end('<!doctype html><link rel="icon" href="data:,">')
  if (url==='/assets.js') {
    res.setHeader('Content-Type','text/javascript')
    return res.end(source)
  }
  if (url==='/models/a/model.json' || url==='/models/b/model.json') {
    return res.end(JSON.stringify({buffer:'../shared.bin'}))
  }
  if (url==='/cdn/shared.bin') return res.end(Buffer.from([0,1,127,255]))
  if (url==='/retry.json') return res.end(attempt===1 ? '{' : '{"ready":true}')
  if (url==='/retry.bin' && attempt>1) return res.end('OK')
  if (url==='/hold.bin' && attempt>1) return res.end('retried')
  if (url==='/hold.bin' || url==='/dispose.bin') {
    // Keep the body open until the last subscriber cancels the transfer.
    const timeout = setTimeout(()=>res.end('expected an earlier abort'),3000)
    res.on('close',()=>{
      clearTimeout(timeout)
      if (!res.writableEnded) closed.add(url)
    })
    res.writeHead(200,{'Content-Type':'application/octet-stream'})
    return res.write('first chunk')
  }
  res.writeHead(404)
  res.end()
})
host.listen(0,'127.0.0.1')
await once(host,'listening')
const base = 'http://127.0.0.1:'+host.address().port
let browser
try {
  browser = await chromium.launch(process.argv.includes('--chrome') ? {channel:'chrome'} : {})
  const offline = await browser.newPage({offline:true})
  const network = [], errors = []
  offline.on('request',r=>network.push(r.url()))
  offline.on('pageerror',e=>errors.push(e.message))
  await offline.addScriptTag({type:'module',content:source+'\nwindow.makeAssetManager = makeAssetManager'})
  const embedded = await offline.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 3
    canvas.height = 2
    const png = canvas.toDataURL().split(',')[1]
    const progress = []
    const manager = window.makeAssetManager({
      baseURL:'file:///example/app.html',
      entries:[
        {id:'model',url:'dir/model.json',kind:'json',base64:btoa('{"image":"../texture.png"}')},
        {id:'tex',url:'texture.png',kind:'image',base64:png},
        {id:'empty',url:'zero',base64:''},
        {id:'data',url:'data.bin',base64:'AP8='}
      ],
      onProgress:event=>progress.push(event),
      resolveURL:()=>{ throw Error('Embedded assets do not require URL rewriting') }
    })
    const all = await manager.preload()
    const image = await manager.dependency('model',all.get('model').image)
    const result = {width:image.width,height:image.height,shared:image===all.get('tex'),
      empty:all.get('empty').length, bytes:[...all.get('data')],completed:progress.filter(e=>e.done).length}
    manager.dispose()
    manager.dispose()
    result.closed = !image.width && !image.height
    try { await manager.load('data') } catch (error) { result.error = error.code }
    // Browser image decoding cannot be interrupted. A bitmap that finishes
    // after disposal must still have its native storage released.
    let release, started, bitmap
    const blocked = new Promise(resolve=>{ started = resolve })
    const decode = window.createImageBitmap.bind(window)
    window.createImageBitmap = async blob => {
      bitmap = await decode(blob)
      started()
      await new Promise(resolve=>{ release = resolve })
      return bitmap
    }
    const late = window.makeAssetManager({baseURL:'file:///scene.html',entries:[
      {id:'delayed',url:'tile.png',kind:'image',base64:png}
    ]})
    const loading = late.load('delayed').catch(error=>error.code)
    await blocked
    late.dispose()
    release()
    if (await loading!=='asset.disposed') throw Error('Late decoder was not cancelled')
    await new Promise(resolve=>setTimeout(resolve,0))
    if (bitmap.width!==0) throw Error('Late bitmap leaked after disposal')
    return result
  })
  assert.deepEqual(embedded,{width:3,height:2,shared:true,empty:0,bytes:[0,255],completed:4,
    closed:true,error:'asset.disposed'})
  assert.deepEqual(network,[])
  await offline.close()

  const page = await browser.newPage()
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(base)
  const result = await page.evaluate(async () => {
    const {makeAssetManager,AssetError} = await import('/assets.js')
    function check(ok,what) { if (!ok) throw Error(what) }
    async function rejects(work,code) {
      try { await work() } catch (error) {
        check(error instanceof AssetError && error.code==='asset.'+code && error.hint,
          'Expected '+code+' but got '+error)
        return error
      }
      throw Error('Did not reject '+code)
    }
    const manifest = entries=>makeAssetManager({entries})
    await rejects(()=>manifest([{id:'a'},{id:'a'}]),'duplicate_id')
    await rejects(()=>manifest([{id:'a',url:'x'},{id:'b',url:'./x',base64:'AQ=='}]),'conflict')
    await rejects(()=>manifest([{id:'a',url:'javascript:void(0)'}]),'url')
    await rejects(()=>manifest([{id:'a',kind:'mesh'}]),'kind')
    const progress = [], rewrites = []
    const left = new AbortController(), only = new AbortController()
    const manager = makeAssetManager({
      entries:[
        {id:'a',url:'models/a/model.json',kind:'json'},
        {id:'b',url:'models/b/model.json',kind:'json'},
        {id:'raw',url:'models/shared.bin'},
        {id:'alias',url:'models/./shared.bin'},
        {id:'missing',url:'/missing.bin'},
        {id:'hold',url:'/hold.bin'},
        {id:'dispose',url:'/dispose.bin'},
        {id:'retry',url:'/retry.bin'},
        {id:'parse',url:'/retry.json',kind:'json'},
        {id:'bad',url:'bad',base64:'**'},
        {id:'invalid',url:'not-an-image',kind:'image',base64:'AQ=='},
        {id:'denied',url:'blocked.bin'}
      ],
      resolveURL(url,context) {
        if (context.id==='denied') throw Error('Denied by host')
        if (!url.endsWith('/models/shared.bin')) return url
        rewrites.push(context.parentID)
        return '/cdn/shared.bin'
      },
      onProgress(event) {
        progress.push(event)
        if (event.url.endsWith('/shared.bin') && !event.done) left.abort()
        if (event.id==='hold' && event.loaded>0) only.abort()
        if (event.id==='dispose' && event.loaded>0) manager.dispose()
      }
    })
    const [a,b] = await Promise.all([manager.load('a'),manager.load('b')])
    const [cancelled,shared,alias] = await Promise.all([
      rejects(()=>manager.dependency('a',a.buffer,{signal:left.signal}),'cancelled'),
      manager.dependency('b',b.buffer),manager.load('alias')
    ])
    check(cancelled.id==='raw' && shared===alias && shared===await manager.load('raw'),'shared transfer')
    check(rewrites.includes('a') && rewrites.includes('b'),'parent URL hooks')
    check((await manager.load('a',{kind:'bytes'}))[0]===123,'shared model bytes')
    const events = progress.filter(e=>e.url.endsWith('/shared.bin'))
    check(events[0].loaded===0 && events.at(-1).done && events.at(-1).loaded===4 &&
      events.at(-1).total===4 && events.filter(e=>e.done).length===1,'transfer progress')
    await rejects(()=>manager.dependency('a','../../../absent.bin'),'http')
    const missing = await rejects(()=>manager.load('missing'),'http')
    check(missing.status===404 && missing.id==='missing' && missing.url.endsWith('/missing.bin'),'404 detail')
    await rejects(()=>manager.load('unknown'),'unknown')
    await rejects(()=>manager.load('denied'),'resolve')
    await rejects(()=>manager.load('bad'),'decode')
    await rejects(()=>manager.load('invalid'),'decode')
    await rejects(()=>manager.load('parse'),'decode')
    check((await manager.load('parse')).ready,'decode retry')
    await rejects(()=>manager.load('retry'),'http')
    check(new TextDecoder().decode(await manager.load('retry'))==='OK','HTTP retry')
    await rejects(()=>manager.load('hold',{signal:only.signal}),'cancelled')
    check(new TextDecoder().decode(await manager.load('hold'))==='retried','cancellation retry')
    await rejects(()=>manager.load('alias',{signal:only.signal}),'cancelled')
    await rejects(()=>manager.load('dispose'),'disposed')
    await rejects(()=>manager.preload(),'disposed')
    return [...shared]
  })
  assert.deepEqual(result,[0,1,127,255])
  for (const name of ['/models/a/model.json','/models/b/model.json','/cdn/shared.bin','/missing.bin','/absent.bin','/dispose.bin']) {
    assert.equal(requests.get(name),1,name)
  }
  for (const name of ['/retry.bin','/retry.json','/hold.bin']) assert.equal(requests.get(name),2,name)
  assert(!requests.has('/models/shared.bin'))
  for (let i=0;i<100 && closed.size<2;i++) await new Promise(resolve=>setTimeout(resolve,10))
  assert.deepEqual(closed,new Set(['/hold.bin','/dispose.bin']))
  assert.deepEqual(errors,[])
  console.log('Embedded image disposal and hosted model dependencies, cancellation, progress and retries passed')
} finally {
  await browser?.close()
  host.close()
  host.closeAllConnections()
}
