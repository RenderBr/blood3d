import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import Ajv from 'ajv'
import { readFileSync } from 'node:fs'
import { workspaceTools } from './mcp-workspace.mjs'

const text = {type:'string',minLength:1,maxLength:512}
const folder = {...text,description:'Scene directory relative to the workspace, or . for the workspace itself.'}
const bool = {type:'boolean'}
const list = (items,maxItems=32)=>({type:'array',items,minItems:1,maxItems,uniqueItems:true})
const choice = (...values)=>({type:'string',enum:values})
const integer = (minimum,maximum)=>({type:'integer',minimum,maximum})
const number = {type:'number'}
const vector = {type:'array',items:number,minItems:3,maxItems:3}
const object = (properties,required)=>({type:'object',properties,required,additionalProperties:false})
const pose = choice('home','front','quarter','side')
const viewport = {width:integer(1,2048),height:integer(1,2048)}
const view = {pose,time:{type:'number',minimum:0},...viewport}
const page = {offset:integer(0,100000000),limit:integer(1,100)}
const revision = {type:'string',pattern:'^[a-f0-9]{64}$',description:'SHA-256 of scene.blood from inspection.'}
const apply = {...bool,description:'Defaults to false. Only true persists changes.'}
const edit = object({
  id:{type:'string',maxLength:512,description:'An empty ID addresses lighting.'},
  field:choice('position','rotation','scale','material','color','ambient','directional','background','toward_light'),
  value:{anyOf:[number,vector,choice('diffuse','unlit'),{type:'null'}]}
},['id','field','value'])

function catalogue({trust,write}) {
  const tools = []
  function add(name,description,properties,required=['folder'],writes=false,compile=true) {
    const limits=[]
    if (compile && !trust) limits.push('Scene compilation disabled. Restart with --trust for reviewed scenes.')
    if (writes && !write) limits.push('Read-only. Saving requires --write.')
    tools.push({name:'scene.'+name,description:[description,...limits].join(' '),
      inputSchema:object(properties,required),
      annotations:{readOnlyHint:!writes||!write,destructiveHint:write&&['edit','repair'].includes(name),openWorldHint:false}})
  }
  add('inspect','Inspect resolved source, source revision and session revision. Use query for large scenes.',
    {folder,id:text,...page})
  add('query','Select IDs and fields from source or a saved snapshot. Use edited for the saved session overlay. saveSnapshot writes a new snapshot of source only.',
    {folder,snapshot:text,edited:bool,saveSnapshot:bool,id:text,prefix:text,parent:text,category:text,roots:bool,
      fields:list(text),hierarchy:bool,near:vector,radius:{type:'number',minimum:0},visibility:choice('visible','hidden','unknown'),
      pixels:bool,...view,...page},[],true)
  add('validate','Validate source support and framing, optionally with a workspace assertions JSON file.',
    {folder,assertions:text})
  add('render','Render source with WebGL2. Return PNG content or save a new capture directory with save=true.',
    {folder,id:text,...view,passes:list(choice('color','id','normal','depth','material','shadow','motion'),7),
      requireVisible:list(text),plan:text,save:bool},['folder'],true)
  add('diff','Compare saved workspace snapshots by stable ID. Reads JSON only.',
    {before:text,after:text,protect:list(text),...page},['before','after'],false,false)
  add('profile','Profile repeated exact color draws at a fixed view. Timings include CPU submission and synchronous readback. GPU timers unsupported.',
    {folder,...view,samples:integer(3,120)})
  add('optimize','Measure renderer options across fixed views. Set frame_ms or fps and/or buffer_bytes. save=true writes an optional plan for scene.render.',
    {folder,frame_ms:{type:'number',exclusiveMinimum:0},fps:{type:'number',exclusiveMinimum:0},
      buffer_bytes:integer(1,Number.MAX_SAFE_INTEGER),metric:choice('sync','cpu','gpu'),samples:integer(3,240),
      max_error:integer(0,255),poses:list(pose,4),times:list({type:'number',minimum:0},16),
      sizes:list({type:'string',pattern:'^[1-9][0-9]{0,3}x[1-9][0-9]{0,3}$'},8),
      assertions:text,save:bool},['folder'],true)
  add('create','Preview or create a new scene directory from a bundled template. Existing directories and arbitrary code are unsupported.',
    {folder,template:choice('framed','pedestal','shelf'),apply,revision:choice('absent')},['folder','template'],true,false)
  add('edit','Preview local transforms, lighting or materials. Apply with both revisions to save a session overlay. Geometry and topology edits are unsupported.',
    {folder,revision,sessionRevision:integer(0,Number.MAX_SAFE_INTEGER),edits:list(edit,100),apply},['folder','edits'],true)
  add('repair','Diagnose and preview a bounded position repair on source. Applying requires the inspected revision and reviewed proposal. Arbitrary patches are unsupported.',
    {folder,revision,proposal:{type:'string',pattern:revision.pattern},protect:list(text),poses:list(pose,4),
      visible:list(text),assertions:text,...viewport,apply},['folder'],true)
  return tools
}

export async function serveMcp(args) {
  const options={trust:false,write:false}
  for(let i=0;i<args.length;i++) {
    if(args[i]==='--workspace' && !options.root && args[i+1] && !args[i+1].startsWith('--')) options.root=args[++i]
    else if(args[i]==='--trust') options.trust=true
    else if(args[i]==='--write') options.write=true
    else throw Error('Use mcp --workspace FOLDER [--trust] [--write]')
  }
  if(!options.root) throw Error('Set an explicit --workspace folder.')
  const run=workspaceTools(options)
  const tools=catalogue(options)
  const ajv=new Ajv()
  const schemas=new Map(tools.map(t=>[t.name,ajv.compile(t.inputSchema)]))
  const {version}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url)))
  const server=new Server({name:'blood3d',version},{capabilities:{tools:{}}})
  server.setRequestHandler(ListToolsRequestSchema,()=>({tools}))

  // Serialize even if the client pipelines calls. A second apply must observe
  // the first one's revision. Session.commit also checks the file on disk.
  let queue=Promise.resolve()
  server.setRequestHandler(CallToolRequestSchema,({params:{name,arguments:args={}}})=>{
    async function call() {
      let report,images
      try {
        const validate=schemas.get(name)
        if(!validate || !validate(args)) throw Object.assign(Error(validate?ajv.errorsText(validate.errors):'Use tools/list to discover supported tools.'),{code:'mcp.arguments'})
        const response=await run(name.slice(6),args)
        report=response.report
        images=response.images
      } catch(error) {
        const fallback={code:error.code??'mcp.runner',object:'',hint:error.message.slice(0,1200)}
        report={schema_version:1,ok:false,diagnostics:error.diagnostics?.length?error.diagnostics:[fallback]}
      }
      const content=[{type:'text',text:JSON.stringify(report)}]
      for(const url of Object.values(images??{})) content.push({type:'image',mimeType:'image/png',data:url.split(',')[1]})
      return {content,structuredContent:report,isError:!report.ok}
    }
    queue=queue.then(call,call)
    return queue
  })
  await server.connect(new StdioServerTransport())
}
