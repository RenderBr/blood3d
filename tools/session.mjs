import { chromium } from 'playwright'
import { createHash,randomUUID } from 'node:crypto'
import { existsSync,mkdirSync,readFileSync,writeFileSync,renameSync,unlinkSync } from 'node:fs'
import { dirname,resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { buildRunner } from './runner.mjs'
import { serve } from './server.mjs'
import { query,snapshot } from './queries.mjs'

const digest = data=>createHash('sha256').update(data).digest('hex')
const check = (condition,message,code='session.invalid')=>{
  if(!condition) throw Object.assign(Error(message),{code})
}
const vector = a=>Array.isArray(a) && a.length===3 && a.every(x=>typeof x==='number' && Number.isFinite(Math.fround(x)))
const record = a=>a && typeof a==='object' && !Array.isArray(a)
function validateView(v) {
  check(record(v) && Object.keys(v).every(k=>['pose','time','selected'].includes(k)),'Expected pose, time or selected')
  if('pose' in v) check(vector(v.pose) && Math.abs(v.pose[1])<=1.5 && v.pose[2]>0,'Use [yaw,pitch,positive zoom] in radians with pitch within ±1.5')
  if('time' in v) check(typeof v.time==='number' && v.time>=0 && Number.isFinite(Math.fround(v.time)),'Expected nonnegative time in seconds')
  if('selected' in v) check(v.selected===null || typeof v.selected==='string','Expected an ID or null')
  return v
}

// Collapse overrides by ID and field. Never retain a growing stream of deltas.
function merge(previous,batch) {
  check(Array.isArray(batch) && batch.length>0,'Expected edits')
  const edits=new Map(previous.map(e=>[JSON.stringify([e.id,e.field]),e]))
  for(const e of batch) {
    check(record(e) && Object.keys(e).length===3 && typeof e.id==='string' && typeof e.field==='string' && 'value' in e,
      'An edit needs id, field and value')
    const {id,field,value}=e
    const allowed=id ? ['position','rotation','scale','material','color'] : ['ambient','directional','background','toward_light']
    check(allowed.includes(field),'Change '+field+' in the source and rebuild','session.rebuild_required')
    const key=JSON.stringify([id,field])
    if(value===null) {check(edits.delete(key),'Override does not exist');continue}
    if(field==='material') check(['diffuse','unlit'].includes(value),'Use diffuse or unlit')
    else if(field==='color' || field==='background') check(Number.isInteger(value) && value>=0 && value<=0xffffff,'Expected RGB24')
    else if(field==='ambient' || field==='directional') check(typeof value==='number' && value>=0 && Number.isFinite(Math.fround(value)),'Expected nonnegative intensity')
    else check(vector(value),'Expected three finite numbers')
    edits.set(key,{id,field,value})
  }
  return [...edits.values()]
}

async function draw(page,edits,revision,nextView={},rebuild=false,batch) {
  const wire=edits.map(({id,field,value})=>({id,field,values:Array.isArray(value)?value:
    [field==='material'?Number(value==='unlit'):value]}))
  const moveIDs=batch?.every(e=>e.field==='position' && e.value!==null) ? batch.map(e=>e.id) : null
  const result=await page.evaluate(args=>window.session.apply(args),{edits:wire,revision,nextView,rebuild,moveIDs})
  if(result.diagnostics) throw Object.assign(Error('The scene rejected this edit'),{
    code:'session.validation',diagnostics:result.diagnostics})
  return result
}

async function mount(browser,folder,viewport,edits,revision,nextView,rebuild) {
  const wasm=buildRunner(folder,'session')
  const {server,url}=await serve(0,wasm)
  let page
  try {
    page=await browser.newPage({viewport})
    await page.goto(url+'session.html')
    await page.waitForSelector('body[data-ready]',{timeout:15000})
    if(await page.getAttribute('body','data-ready')!=='true') throw Error(await page.innerText('#status'))
    await draw(page,edits,revision,nextView,rebuild)
    return page
  } catch(error) { await page?.close();throw error }
  finally {server.close()}
}

export async function openSession(folder,{file,headless=true,channel,viewport={width:800,height:600}}={}) {
  const entry=resolve(folder,'scene.blood')
  const path=resolve(file??'out/sessions/'+digest(entry).slice(0,16)+'.json')
  check(path.endsWith('.json'),'Use a JSON file for committed overrides')
  const source=()=>digest(readFileSync(entry))
  let hash=source(),revision=0,base=[],committedView={},disk=null
  if(existsSync(path)) {
    disk=readFileSync(path,'utf8')
    const saved=JSON.parse(disk)
    check(saved.kind==='blood3d.session' && saved.schema_version===1 &&
      Number.isSafeInteger(saved.revision) && saved.revision>0 && Array.isArray(saved.edits),'Invalid session file')
    check(saved.source===hash,'Session file belongs to another source revision','session.source_changed')
    base=saved.edits.length?merge([],saved.edits):[]
    committedView=validateView(saved.view)
    revision=saved.revision
  }
  const browser=await chromium.launch({headless,channel})
  let page
  try { page=await mount(browser,folder,viewport,base,revision,committedView,false) }
  catch(error) {await browser.close();throw error}

  let current=base,closed=false
  const history=[]
  const status=()=>page.evaluate(()=>window.session.status())
  function commit(view) {
    const text=JSON.stringify({schema_version:1,kind:'blood3d.session',source:hash,revision:revision+1,
      view,edits:current},null,2)+'\n'
    mkdirSync(dirname(path),{recursive:true})
    const lock=path+'.lock',tmp=path+'.'+randomUUID()+'.tmp'
    writeFileSync(lock,'',{flag:'wx'})
    try {
      check((existsSync(path)?readFileSync(path,'utf8'):null)===disk,'Commit file changed. Reopen the session.','session.conflict')
      writeFileSync(tmp,text,{flag:'wx'})
      renameSync(tmp,path)
      disk=text
    } finally {
      if(existsSync(tmp)) unlinkSync(tmp)
      unlinkSync(lock)
    }
  }
  async function close() {
    if(closed) return
    closed=true
    try { if(!page.isClosed()) return await page.evaluate(()=>window.session.dispose()) }
    finally {await browser.close()}
  }

  async function execute(cmd) {
    check(!closed,'Session is closed','session.closed')
    check(record(cmd),'Expected a command object')
    const {op}=cmd
    if(op==='close') return {resources:await close()}
    const changed=source()!==hash
    if(op==='status') return {...await status(),rebuild_required:changed,file:path,dirty:current!==base}
    if(op==='query') {
      const {report,...info}=await page.evaluate(()=>window.session.feedback(true))
      return {...query(snapshot(report,info),cmd.filter??{}),lighting:report.lighting,rebuild_required:changed}
    }
    check(cmd.revision===revision,'Send the current revision','session.stale')
    if(op==='rebuild') {
      const nextHash=source()
      const view=await page.evaluate(()=>window.session.view())
      const replacement=await mount(browser,folder,viewport,current,revision+1,view,true)
      if(source()!==nextHash) {
        await replacement.close()
        throw Error('Source changed while building')
      }
      const old=page
      page=replacement
      revision++
      hash=nextHash
      history.length=0
      await old.close()
      return {...await status(),rebuild_required:false}
    }
    check(!changed || ['rollback','undo'].includes(op),'Source changed. Rebuild before editing.','session.rebuild_required')
    if(op==='commit') {
      const {view,state}=await status()
      check(state==='ready','WebGL unavailable')
      commit(view)
      base=current
      history.length=0
      revision++
      await page.evaluate(n=>window.session.revision(n),revision)
      return {file:path,view}
    }
    let next=current,nextView={}
    switch(op) {
      case 'preview': next=merge(current,cmd.edits);break
      case 'view': nextView=validateView(cmd.view);break
      case 'undo': check(history.length,'Nothing to undo','session.history');next=history.at(-1);break
      case 'rollback': next=base;break
      default: throw Error('Unknown session operation')
    }
    const result=await draw(page,next,revision+1,nextView,false,op==='preview'?cmd.edits:null)
    if(op==='preview') {
      history.push(current)
      if(history.length>100) history.shift()
    }
    if(op==='undo') history.pop()
    if(op==='rollback') history.length=0
    current=next
    revision++
    return result
  }

  async function handle(cmd) {
    const start=performance.now()
    try {
      const result=await execute(cmd)
      if(result.path) {
        result.draw_ms=performance.now()-start
        if(cmd.feedback!==false) {
          // Submission already succeeded. Never turn a later readback failure into
          // a rejected edit that would encourage a client to retry the same batch.
          try {result.feedback=await page.evaluate(()=>window.session.feedback())}
          catch(error) {result.feedback_error=error.message}
          result.feedback_ms=performance.now()-start
        }
      }
      return {schema_version:1,ok:true,revision,...result}
    } catch(error) {
      return {schema_version:1,ok:false,revision,code:error.code??'session.runner',error:error.message,
        diagnostics:error.diagnostics}
    }
  }
  let queue=Promise.resolve()
  return {get page(){return page},request(cmd){const data=structuredClone(cmd);return queue=queue.then(()=>handle(data))},
    close(){return queue=queue.then(close)}}
}

export async function runSession([folder,...args]) {
  const options={headless:false}
  for(let i=0;i<args.length;i++) {
    if(args[i]==='--headless') options.headless=true
    else if(args[i]==='--file' && args[i+1]) options.file=args[++i]
    else throw Error('Use session FOLDER [--file overrides.json] [--headless]')
  }
  check(folder,'Expected a trusted scene folder')
  const session=await openSession(folder,options)
  let lines
  try {
    console.log(JSON.stringify(await session.request({op:'status'})))
    // Attach the iterator immediately so piped requests cannot be lost while
    // the initial Playwright status call is still pending.
    lines=createInterface({input:process.stdin,terminal:false})
    session.page.context().browser().once('disconnected',()=>lines.close())
    for await(const line of lines) {
      let cmd
      try {cmd=JSON.parse(line)} catch {cmd=null}
      console.log(JSON.stringify(await session.request(cmd)))
      if(cmd?.op==='close') break
    }
  } finally {lines?.close();await session.close()}
}
