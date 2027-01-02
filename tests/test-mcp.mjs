import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

mkdirSync('out',{recursive:true})
const root=mkdtempSync(resolve('out/mcp-'))
const folder='practice'
const scene=join(root,folder,'scene.blood')
const base={folder}
const error=(reply,code)=>assert.equal(reply.diagnostics[0]?.code,code,JSON.stringify(reply).slice(0,500))
async function check(flags,test) {
  const client=new Client({name:'blood3d-test',version:'1'})
  const transport=new StdioClientTransport({command:process.execPath,env:process.env,
    args:[resolve('tools/cli.mjs'),'mcp','--workspace',root,...flags]})
  try {
    await client.connect(transport)
    const {tools}=await client.listTools()
    assert.deepEqual(tools.map(t=>t.name),['inspect','query','validate','render','diff','profile','optimize','create','edit','repair'].map(k=>'scene.'+k))
    const call=async (key,args=base,fail=false)=>{
      const r=await client.callTool({name:'scene.'+key,arguments:args},undefined,{timeout:240000})
      const data=JSON.parse(r.content[0].text)
      assert.deepEqual(data,r.structuredContent)
      assert.equal(data.schema_version,1)
      assert.equal(r.isError,!data.ok)
      assert.equal(data.ok,!fail,JSON.stringify(data).slice(0,700))
      return {...data,images:r.content.slice(1)}
    }
    await test(call,tools)
  } finally {await client.close()}
}
const create={folder,template:'pedestal'}
await check(['--write'],async(call,tools)=>{
  assert.match(tools[0].description,/--trust/)
  assert.equal((await call('create',create)).revision,'absent')
  assert.deepEqual(readdirSync(root),[])
  error(await call('create',{...create,apply:true},true),'mcp.stale')
  const request={...create,revision:'absent',apply:true}
  assert.equal((await call('create',request)).applied,true)
  error(await call('create',request,true),'mcp.path')
  error(await call('inspect',base,true),'mcp.trust')
  error(await call('inspect',{...base,trust:true},true),'mcp.arguments')
})
const original=readFileSync(scene)
const repair={...base,protect:['camera','pedestal'],visible:['ball']}
const edit={...base,edits:[{id:'ball',field:'color',value:0x334477}]}
await check(['--trust'],async(call,tools)=>{
  assert(tools.every(t=>t.annotations.readOnlyHint))
  for(const [name,args] of [['repair',{...repair,apply:true}],['edit',{...edit,apply:true}],
    ['create',{...create,apply:true}],['optimize',{...base,save:true,fps:30}],['render',{...base,save:true}],['query',{...base,saveSnapshot:true}]]) {
    error(await call(name,args,true),'mcp.read_only')
  }
  for(const path of ['../examples','C:/outside','/absolute','bad\\path','x:stream','prn','a/..']) {
    error(await call('inspect',{folder:path},true),'mcp.path')
  }
  const outside=mkdtempSync(resolve('out/mcp-outside-'))
  writeFileSync(join(outside,'scene.blood'),original)
  symlinkSync(outside,join(root,'alias'),'junction')
  error(await call('inspect',{folder:'alias'},true),'mcp.path')
  mkdirSync(join(root,'linked'))
  linkSync(join(outside,'scene.blood'),join(root,'linked','scene.blood'))
  error(await call('inspect',{folder:'linked'},true),'mcp.path')
  error(await call('diff',{before:'../a.json',after:'b.json'},true),'mcp.path')
  const inspect=await call('inspect',{...base,id:'ball'})
  assert.equal(inspect.objects[0].id,'ball')
  const validation=await call('validate',base,true)
  const cli=spawnSync(process.execPath,['tools/cli.mjs','validate',join(root,folder),'--json'],{encoding:'utf8',windowsHide:true})
  assert.equal(cli.status,1)
  const parsed=JSON.parse(cli.stdout)
  assert.deepEqual(validation.diagnostics,parsed.diagnostics)
  assert.deepEqual(validation.measurements,parsed.measurements)
  console.log('MCP discovery, trust, workspace, read-only and CLI checks passed')
})
let before,after
await check(['--trust','--write'],async call=>{
  const files=readdirSync(root)
  error(await call('query',{...base,fields:['noSuchField'],saveSnapshot:true},true),'cli.query')
  assert.deepEqual(readdirSync(root),files)
  before=(await call('query',{...base,saveSnapshot:true})).snapshot.path
  const proposal=await call('repair',repair)
  assert.equal(proposal.status,'proposed')
  assert.deepEqual(original,readFileSync(scene))
  const apply={...repair,apply:true,revision:proposal.revision,proposal:proposal.proposal}
  error(await call('repair',{...apply,revision:'0'.repeat(64)},true),'mcp.stale')
  error(await call('repair',{...apply,proposal:undefined},true),'mcp.proposal')
  const applied=await call('repair',apply)
  assert.equal(applied.status,'applied')
  const {revision}=await call('validate')
  assert.equal(revision,applied.result_revision)
  error(await call('repair',apply,true),'mcp.stale')
  after=(await call('query',{...base,saveSnapshot:true})).snapshot.path
  const render={...base,pose:'front',requireVisible:['ball','pedestal'],width:240,height:180}
  const plan=await call('optimize',{...base,save:true,poses:['front'],sizes:['240x180'],fps:1,samples:4})
  assert(plan.optimization.choice.met)
  assert(!plan.optimization.candidates[0].rows)
  const saved=await call('render',{...render,save:true,plan:plan.plan_file})
  assert(saved.pixels.every(o=>o.pixels>0))
  assert(saved.artifacts.includes(saved.artifacts[0].replace('manifest.json','color.png')))
  for(const file of saved.artifacts) assert(readFileSync(join(root,file)).length)
  const profile=await call('profile',{...base,samples:5})
  assert(profile.profile.synchronized_ms.p95>=profile.profile.cpu_submit_ms.p95)
  const preview=await call('edit',edit)
  assert.equal(preview.applied,false)
  assert.deepEqual(readdirSync(join(root,folder)),['scene.blood'])
  const commit={...edit,revision,sessionRevision:preview.sessionRevision,apply:true}
  error(await call('edit',{...commit,revision:proposal.revision},true),'mcp.stale')
  const overlay=await call('edit',commit)
  assert(overlay.applied)
  error(await call('edit',commit,true),'session.stale')
  const filtered={...base,id:'ball',fields:['color']}
  assert.equal((await call('query',{...filtered,edited:true})).query.rows[0].color,0x334477)
  assert.notEqual((await call('query',filtered)).query.rows[0].color,0x334477)
  console.log('MCP repair, validation, rendering, profiling and session checks passed')
})
await check([],async call=>{
  const {diff}=await call('diff',{before,after,protect:['pedestal']})
  assert.deepEqual(diff.protected_changed,[])
  assert.equal(diff.counts.modified,1)
  assert.equal((await call('query',{snapshot:after})).query.rows.length,2)
})
await check(['--trust'],async call=>{
  const r=await call('render',{...base,width:128,height:96,passes:['color']})
  assert.equal(r.images[0].mimeType,'image/png')
  assert.equal(Buffer.from(r.images[0].data,'base64').toString('ascii',1,4),'PNG')
  assert.deepEqual(r.artifacts,[])
})
console.log('MCP offline snapshots, diff and inline PNG passed')
