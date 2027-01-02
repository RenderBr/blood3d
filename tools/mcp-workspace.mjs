import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { nativeReport } from './runner.mjs'
import { sceneCommand } from './query-cli.mjs'

function check(condition,hint,code='mcp.arguments') {
  if(!condition) throw Object.assign(Error(hint),{code})
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const json=path=>JSON.parse(readFileSync(path,'utf8'))
const flags=opts=>Object.entries(opts).flatMap(([key,value])=>
  value===undefined || value===false ? [] : value===true ? ['--'+key] : ['--'+key,String(value)])
const result=(body,extra={})=>{
  const diagnostics=body.diagnostics??[]
  return {report:{schema_version:1,ok:!diagnostics.length,diagnostics,...body},...extra}
}

// Only existing plain directories may be traversed. Reject aliases (including
// junctions), streams and ambiguous Windows names even on non-Windows hosts.
function workspace(root) {
  function path(name,kind='file') {
    let file=root
    const parts=name==='.' ? [] : name.split('/')
    for(const [index,part] of parts.entries()) {
      const leaf=index===parts.length-1
      check(part && !/[\\:\x00-\x1f<>|?*"]|[. ]$/.test(part) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part),
        'Use a workspace-relative path with / separators and no parent traversal.','mcp.path')
      file=join(file,part)
      const stat=lstatSync(file,{throwIfNoEntry:false})
      if(!stat && leaf && ['new','optional'].includes(kind)) return file
      check(stat && !stat.isSymbolicLink() && relative(file,realpathSync.native(file))==='',
        'Missing path or link outside the permitted workspace tree.','mcp.path')
      if(!leaf || kind==='directory') check(stat.isDirectory(),'Expected a workspace directory.','mcp.path')
      else check(kind!=='new' && stat.isFile() && stat.nlink===1,'Expected a plain file without aliases or a new destination.','mcp.path')
    }
    check(parts.length || kind==='directory','Expected a path below the workspace.','mcp.path')
    return file
  }
  return path
}

async function sessionAction(folder,file,args,query,revision) {
  const {openSession}=await import('./session.mjs')
  const session=await openSession(folder,{file})
  try {
    const send=async cmd=>{
      const reply=await session.request(cmd)
      if(!reply.ok) throw Object.assign(Error(reply.error),{code:reply.code,diagnostics:reply.diagnostics})
      return reply
    }
    const {revision:current}=await send({op:'status'})
    if(query) {
      const {ok,schema_version,revision:n,rebuild_required,lighting,...rows}=await send({op:'query',filter:query})
      return result({revision,sessionRevision:n,query:rows,lighting})
    }
    check((!args.apply && args.sessionRevision===undefined) || args.sessionRevision===current,'Inspect again and supply the current sessionRevision.','session.stale')
    const preview=await send({op:'preview',revision:current,edits:args.edits})
    check(!preview.feedback_error,preview.feedback_error,'session.feedback')
    const saved=args.apply ? await send({op:'commit',revision:preview.revision}) : null
    return result({revision,sessionRevision:saved?.revision??current,applied:!!saved,feedback:preview.feedback,
      overlay:saved ? relative(folder,file) : undefined})
  } finally { await session.close() }
}

export function workspaceTools({root,write,trust}) {
  root=realpathSync.native(root)
  check(lstatSync(root).isDirectory(),'Select a workspace directory.')
  const path=workspace(root)
  const jsonPath=name=>{
    check(name.endsWith('.json'),'Use a workspace JSON file.','mcp.path')
    return path(name)
  }
  return async (tool,args)=>{
    const {folder:name,apply,save,saveSnapshot,snapshot,edited,...params}=args
    check(write || !(apply || save || saveSnapshot),'Read-only workspace. Preview without saving or enable --write.','mcp.read_only')
    if(tool==='create') {
      const target=path(name,'new')
      const template=readFileSync(new URL('../examples/'+args.template+'/scene.blood',import.meta.url))
      if(apply) {
        check(args.revision==='absent','Use revision "absent" to create a fresh directory.','mcp.stale')
        mkdirSync(target)
        writeFileSync(join(target,'scene.blood'),template,{flag:'wx'})
      }
      return result({applied:!!apply,folder:name,template:args.template,revision:apply?digest(template):'absent',bytes:template.length})
    }
    if(tool==='diff') {
      const {before,after,protect=[],...paging}=params
      return result(await sceneCommand('diff',jsonPath(before),[jsonPath(after),...protect.flatMap(id=>['--protect',id]),...flags(paging)]))
    }
    const {width=640,height=480,pose='home',time=0,...filters}=params
    const size=width+'x'+height
    if(tool==='query' && (snapshot || edited)) {
      check(!saveSnapshot && !params.pixels && !['pose','width','height','time'].some(k=>k in params),
        'Saved snapshots and session overlays use their own time and view.')
      if(snapshot) {
        check(!name && !edited,'Choose one snapshot or a scene folder.')
        return result(await sceneCommand('query',jsonPath(snapshot),flags(filters)))
      }
    }
    check(name,'Provide a scene folder.')
    const folder=path(name,'directory')
    const child=file=>name==='.' ? file : name+'/'+file
    const entry=path(child('scene.blood'))
    check(trust,'Review the scene and enable --trust before compiling Blood.','mcp.trust')
    const revision=digest(readFileSync(entry))
    if(apply || args.revision!==undefined) check(args.revision===revision,'Supply the current scene revision from inspection.','mcp.stale')
    const overlay=path(child('blood3d-edits.json'),'optional')
    if(tool==='edit' || edited) {
      if(filters.roots) {
        check(filters.parent===undefined,'Use either roots or parent.')
        filters.parent=''
      }
      return sessionAction(folder,overlay,args,edited?filters:null,revision)
    }
    if(tool==='optimize') {
      const {optimize}=await import('./optimize.mjs')
      const {poses,times,sizes,assertions,...budget}=params
      const full=await optimize(folder,{poses,times,sizes,budget,checks:assertions?json(jsonPath(assertions)):undefined})
      if(!full.ok) return result(full)
      if(save) {
        const dest=join(mkdtempSync(join(root,'optimization-')),'plan.json')
        writeFileSync(dest,JSON.stringify(full)+'\n',{flag:'wx'})
        full.plan_file=relative(root,dest).split('\\').join('/')
      }
      // Keep the per-frame samples in the optional file, outside model context.
      full.optimization.candidates=full.optimization.candidates.map(({rows,...candidate})=>({...candidate,views:rows.length}))
      return result(full)
    }
    if(tool==='repair') {
      const {repair}=await import('./repairs.mjs')
      check(!apply || args.proposal,'Review a dry run and supply its proposal to apply.','mcp.proposal')
      return result(await repair(folder,{...params,apply,assertions:args.assertions?json(jsonPath(args.assertions)):undefined}))
    }
    if(tool==='query') {
      const view=flags({pose:params.pose,time:params.time,size:params.width||params.height?size:undefined})
      const snapshotPath=saveSnapshot?()=>join(mkdtempSync(join(root,'snapshot-')),'scene.json'):undefined
      const page=await sceneCommand('query',folder,[...flags(filters),...view],{snapshotPath})
      if(page.snapshot) page.snapshot.path=relative(root,page.snapshot.path).replaceAll('\\','/')
      return result({revision,...page})
    }
    if(tool==='validate' && args.assertions) {
      const {runAssertions}=await import('./assertions.mjs')
      return result({revision,...await runAssertions(folder,json(jsonPath(args.assertions)))})
    }
    const {objects,camera,lighting,diagnostics,measurements}=nativeReport(folder)
    if(tool==='validate' || !camera) return result({revision,diagnostics,measurements})
    if(tool==='inspect') {
      const selected=args.id?objects.filter(o=>o.id===args.id):objects
      check(!args.id || selected.length,'Choose an existing node ID.','node.not_found')
      const offset=args.offset??0, end=offset+(args.limit??50)
      const state=lstatSync(overlay,{throwIfNoEntry:false}) ? json(overlay) : null
      return result({revision,sessionRevision:state?.revision??0,overlayStale:!!state && state.source!==revision,
        objects:selected.slice(offset,end),camera,lighting,total:selected.length,next_offset:end<selected.length?end:null})
    }
    const {render,renderOptions,openScene,captureDiagnostics}=await import('./render.mjs')
    const config=renderOptions(flags({pose,time,size,id:args.id,passes:args.passes}))
    check(config,'Invalid render time or viewport.')
    if(tool==='profile') {
      const {chromium}=await import('playwright')
      const browser=await chromium.launch()
      try {
        const session=await openScene(browser,folder,false,true)
        try {
          const profile=await session.page.evaluate(o=>window.profileFrame(o),{width,height,pose,time,samples:args.samples??20})
          return result({revision,profile})
        } finally {await session.close()}
      } finally {await browser.close()}
    }
    if(args.plan) config.optimization=(await import('./optimize.mjs')).loadPlan(folder,jsonPath(args.plan),config)
    const out=save ? mkdtempSync(join(root,'capture-')) : null
    const {map,manifest,images}=await render(folder,{...config,out},!out)
    const errors=captureDiagnostics(map,manifest,args.requireVisible??[])
    const required=new Set([args.id,...(args.requireVisible??[])])
    const subset=map.length>50 ? map.filter(o=>required.has(o.id)) : map
    const artifacts=out ? ['manifest.json','ids.json',...Object.values(manifest.images).map(i=>i.file)].map(file=>relative(root,out)+'/'+file) : []
    return result({revision,pixels:subset,total:map.length,truncated:subset.length<map.length,visibility:manifest.visibility,
      artifacts,passes:config.passes,diagnostics:errors},{images})
  }
}
