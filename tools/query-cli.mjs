import { mkdirSync,readFileSync,statSync,writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import Ajv from 'ajv'
import { assertionSampler } from './runner.mjs'
import { snapshot,query,diff,validateSnapshot } from './queries.mjs'

const schema = JSON.parse(readFileSync(new URL('../docs/schemas/snapshot-v1.json',import.meta.url)))
const ajv = new Ajv()
const validate = ajv.compile(schema)
const ranges = ['offset','limit']
const capture = ['time','pixels','size','pose']
const supported = {
  inspect:['id','time'],
  query:['id','prefix','parent','category','roots','visibility','near','radius','fields','hierarchy',...ranges,...capture],
  snapshot:['out',...capture],
  diff:['protect',...ranges]
}

function invalid(message) {
  throw Object.assign(Error(message),{code:'cli.query'})
}

function number(input) {
  if (!input.trim() || !Number.isFinite(Number(input))) invalid('Expected a finite number.')
  return Number(input)
}

function parse(command,args) {
  const opts = {}
  for (let i=0;i<args.length;i++) {
    const flag = args[i], key = flag.slice(2)
    if (!flag.startsWith('--') || !supported[command].includes(key) ||
        Object.hasOwn(opts,key) && key!=='protect') invalid('Invalid or repeated option '+flag)
    if (['pixels','roots','hierarchy'].includes(key)) {
      opts[key]=true
      continue
    }
    const value = args[++i]
    if (!value || value.startsWith('--')) invalid('Missing value for '+flag)
    if (key==='protect') (opts.protect??=[]).push(value)
    else if (key==='fields') opts.fields=value.split(',')
    else if (key==='near') opts.near=value.split(',').map(number)
    else if (['time','radius',...ranges].includes(key)) opts[key]=number(value)
    else opts[key]=value
  }
  if (opts.roots && opts.parent!==undefined) invalid('Choose either --roots or --parent.')
  if (opts.roots) opts.parent=''
  if (opts.time!==undefined && (opts.time<0 || !Number.isFinite(Math.fround(opts.time)) ||
      opts.time>0 && Math.fround(opts.time)===0)) invalid('Use a finite nonnegative f32 time.')
  return opts
}

function read(file) {
  let data
  try { data = JSON.parse(readFileSync(file,'utf8')) }
  catch (error) { invalid('Cannot read snapshot '+file+'. '+error.message) }
  if (!validate(data)) invalid('Invalid snapshot. '+ajv.errorsText(validate.errors))
  return validateSnapshot(data)
}

function difference(before,after,options) {
  const result = diff(read(before),read(after),options)
  const diagnostics = result.protected_changed.length ? [{
    code:'revision.protected',object:result.protected_changed[0],
    hint:'Review diff.protected_changed. A protected object changed.'
  }] : []
  return {diff:result,diagnostics}
}

async function observe(folder,report,opts,time) {
  const pixels = opts.pixels || ['visible','hidden'].includes(opts.visibility) ||
    opts.fields?.some(key=>key==='pixels'||key==='visibility') && opts.visibility!=='unknown'
  if (!pixels) {
    if (opts.size || opts.pose) invalid('Pose and size require pixel visibility. Add --pixels.')
    return snapshot(report,{time})
  }
  const { renderOptions,render } = await import('./render.mjs')
  const config = renderOptions(['--pose',opts.pose??'home','--size',opts.size??'640x480','--time',String(time)])
  if (!config) invalid('Invalid pose, time or viewport size.')
  const {map,manifest} = await render(folder,{...config,out:null,passes:[]})
  const {pose,viewport,camera} = manifest
  return snapshot(report,{time,view:{pose,...viewport,camera},pixels:map})
}

export async function sceneCommand(command,folder,args,{snapshotPath}={}) {
  if (command==='diff') {
    if (!args[0] || args[0].startsWith('--')) invalid('Provide before and after snapshot paths.')
    return difference(folder,args[0],parse(command,args.slice(1)))
  }
  const opts = parse(command,args)
  if (command==='query' && statSync(folder).isFile()) {
    if (capture.some(key=>Object.hasOwn(opts,key))) invalid('A saved snapshot has a fixed time and view.')
    return {query:query(read(folder),opts),diagnostics:[]}
  }
  if (command==='snapshot' && !opts.out?.endsWith('.json')) invalid('Specify --out with a new .json file.')
  const time=opts.time??0
  const {report} = assertionSampler(folder).sample(time,[])
  if (!report.camera) return {diagnostics:report.diagnostics}
  if (command==='inspect') {
    const objects = opts.id===undefined ? report.objects : report.objects.filter(o=>o.id===opts.id)
    if (opts.id!==undefined && !objects.length) return {diagnostics:[
      {code:'node.not_found',object:opts.id,hint:'Inspect without --id to list available nodes.'}
    ]}
    return {objects,camera:report.camera,lighting:report.lighting,diagnostics:[]}
  }
  const data = await observe(folder,report,opts,time)
  // A caller saving a query gets the exact snapshot used for its page. Only
  // allocate the destination after successful sampling and filter validation.
  const page=command==='query' ? {query:query(data,opts)} : {}
  if (command==='query') {
    if(!snapshotPath) return {...page,diagnostics:[]}
    opts.out=snapshotPath()
  }
  mkdirSync(dirname(opts.out),{recursive:true})
  writeFileSync(opts.out,JSON.stringify(data)+'\n',{flag:'wx'})
  return {...page,snapshot:{path:opts.out,count:data.objects.length,time,view:data.view},diagnostics:[]}
}
