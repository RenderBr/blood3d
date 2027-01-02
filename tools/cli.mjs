#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { nativeReport } from './runner.mjs'
import { search } from './reference.mjs'

const args = process.argv.slice(2)
const json = args.includes('--json')
const usage = `blood-web3d --version [--json]
blood-web3d inspect <folder> [--id <id> [--visibility [--pose home] [--size 640x480]]] [--time 0] [--json]
blood-web3d query <folder|snapshot.json> [--id ID] [--prefix TEXT] [--category NAME] [--parent ID|--roots] [--near x,y,z --radius meters] [--visibility visible|hidden|unknown] [--fields id,position] [--hierarchy] [--offset 0] [--limit 50] [--time 0] [--pose home] [--size 640x480] [--json]
blood-web3d snapshot <folder> --out snapshot.json [--time 0] [--pixels [--pose home] [--size 640x480]] [--json]
blood-web3d diff <before.json> <after.json> [--protect ID]... [--offset 0] [--limit 50] [--json]
blood-web3d inspect-runtime <scene.html> --out <new-folder> [--time 0] [--size 640x480] [--pass N] [--id ID] [--helpers all|none|LIST] [--samples 5] [--patch repair.json] [--chrome] [--json]
blood-web3d reconstruct <reference.png|jpg> --out <new-folder> [--hints inputs.json] [--review scene-folder] [--json]
blood-web3d optimize <folder> [--frame-ms N|--fps N] [--metric sync|cpu|gpu] [--buffer-bytes N] [--max-error 0] [--samples 20] [--pose home]... [--time 0]... [--size 640x480]... [--assert checks.json] [--out report.json] [--chrome] [--json]
blood-web3d session <folder> [--headless] [--file path]
blood-web3d repair <folder> [--require-visible ID]... [--pose front|quarter|home|side]... [--size 640x480] [--protect ID]... [--assert checks.json] [--apply --revision SHA256 --proposal SHA256] [--json]
blood-web3d mcp --workspace <folder> [--trust] [--write]
blood-web3d validate <folder> [--assert checks.json] [--json]
blood-web3d render <folder> [--plan report.json] [--size 640x480] [--pose home|front|quarter|side] [--id <mesh>] [--time 0] [--passes color,id,depth,normal,material,shadow,motion] [--previous-time seconds] [--previous-pose home] [--out out/frame] [--require-visible <id>]... [--json]
blood-web3d preview <folder>
blood-web3d describe <topic> [--json]
blood-web3d examples [query] [--json]`
function emit(body, status) {
  const result = { schema_version: 1, ok: status === 0, ...body }
  if (json) console.log(JSON.stringify(result))
  else if (body.topics) for (const t of body.topics) console.log(t.name, t.syntax, '\n ', t.description, '\n ', t.example)
  else if (body.runtime || body.reconstruction || body.optimization || body.objects || body.visibility || body.assertions || body.query || body.snapshot || body.diff) console.log(JSON.stringify(body, null, 2))
  else if (!status) console.log('Scene valid')
  else for (const d of body.diagnostics) console.error(d.code, d.object, d.hint)
  process.exitCode = status
}

function fail(code, hint) {
  emit({ diagnostics: [{ code, object: '', hint }] }, 2)
}

async function run() {
  if (args[0] === '--version' && (args.length === 1 || (args.length === 2 && json))) {
    const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
    return json ? emit({ name, version, diagnostics: [] }, 0) : console.log(name, version)
  }
  if (args.length === 1 && args[0] === '--help') return console.log(usage)
  const [command, folder, ...options] = args
  if (command==='mcp') return (await import('./mcp.mjs')).serveMcp(args.slice(1))
  if (command==='repair') return (await import('./repairs.mjs')).runRepair(args.slice(1))
  if(command==='inspect-runtime') {
    const {inspectCommand}=await import('./inspector.mjs')
    try {
      const report=await inspectCommand(folder,options.filter(v=>v!=='--json'))
      return emit(report,report.ok?0:1)
    } catch(error) { return fail('runtime.invalid',error.message) }
  }
  if(command==='reconstruct') {
    const {reconstructCommand}=await import('./reconstruct.mjs')
    try {
      const report=await reconstructCommand(folder,options.filter(v=>v!=='--json'))
      return emit(report,report.ok?0:1)
    } catch(error) {return fail('reconstruction.invalid',error.message)}
  }
  if(command==='optimize') {
    if(!folder || folder.startsWith('-')) return fail('cli.usage',usage)
    const {optimizeCommand}=await import('./optimize.mjs')
    try {
      const report=await optimizeCommand(folder,options.filter(v=>v!=='--json'))
      return emit(report,report.ok?0:1)
    } catch(error) { return fail('optimizer.invalid',error.message) }
  }
  if (command==='session') return (await import('./session.mjs')).runSession(args.slice(1))
  if (['query','snapshot','diff'].includes(command) ||
      (command==='inspect' && options.includes('--time') && !options.includes('--visibility'))) {
    if (!folder || folder.startsWith('-')) return fail('cli.usage', usage)
    const { sceneCommand } = await import('./query-cli.mjs')
    try {
      const body = await sceneCommand(command, folder, options.filter(x=>x!=='--json'))
      return emit(body, body.diagnostics.length ? 1 : 0)
    } catch (error) {
      if (error.code==='cli.query') return fail(error.code, error.message)
      throw error
    }
  }
  if (command === 'describe' || command === 'examples') {
    const words = args.slice(1).filter(x => x !== '--json')
    if (words.length > 1 || (command === 'describe' && !words.length)) return fail('cli.usage', usage)
    const topics = search(command, words[0] ?? '')
    if (!topics.length) return fail('cli.unknown_topic', 'List available topics with examples.')
    return emit({ topics, diagnostics: [] }, 0)
  }
  if (folder && !folder.startsWith('-') && command === 'preview' && !options.length) {
    const { serveSite } = await import('./site.mjs')
    const { url } = await serveSite(Number(process.env.PORT || 0), folder)
    console.log('blood-web3d listening at ' + url + 'viewer?scene=custom')
    return
  }
  const inspectPixels = command === 'inspect' && options.includes('--visibility')
  if (folder && !folder.startsWith('-') && (command === 'render' || inspectPixels)) {
    const { renderOptions, render, captureDiagnostics } = await import('./render.mjs')
    const flags = options.filter(arg => arg !== '--json' && (!inspectPixels || arg !== '--visibility'))
    const planIndex=flags.indexOf('--plan')
    let planPath
    if(planIndex!==-1) {
      if(inspectPixels || planIndex%2 || !flags[planIndex+1] || flags[planIndex+1].startsWith('--')) return fail('cli.usage',usage)
      planPath=flags.splice(planIndex,2)[1]
    }
    const opts = renderOptions(flags)
    if (!opts || (inspectPixels && (!opts.id || flags.some((f,i)=>i%2===0 &&
        !['--pose','--size','--id','--time'].includes(f))))) return fail('cli.usage', usage)
    if(planPath) {
      try { opts.optimization=(await import('./optimize.mjs')).loadPlan(folder,planPath,opts) }
      catch(error) { return fail('optimizer.invalid',error.message) }
    }
    if (inspectPixels) {
      opts.out = null
      opts.passes = []
    }
    const scene = nativeReport(folder)
    if (!scene.camera) return emit({ diagnostics: scene.diagnostics }, 1)
    const { map, manifest } = await render(folder, opts)
    const { visibility, inspected } = manifest
    const diagnostics = captureDiagnostics(map,manifest,opts.required)
    if (inspectPixels) {
      if (!visibility) return emit({ diagnostics }, 1)
      return emit({ visibility, objects: [inspected], camera: manifest.camera, lighting: manifest.lighting, diagnostics }, 0)
    }
    if (json || diagnostics.length || visibility) emit({ output: opts.out, pixels: map, visibility, diagnostics }, diagnostics.length ? 1 : 0)
    else console.log('Rendered ' + opts.passes.join(', ') + ' to ' + opts.out)
    return
  }
  if (!['inspect', 'validate'].includes(command) || !folder || folder.startsWith('-')) {
    return fail('cli.usage', usage)
  }
  if (command === 'validate' && options.includes('--assert')) {
    const flags = options.filter(x => x !== '--json')
    if (flags.length !== 2 || flags[0] !== '--assert' || flags[1].startsWith('--')) return fail('cli.usage', usage)
    const { runAssertions } = await import('./assertions.mjs')
    try {
      const result = await runAssertions(folder, JSON.parse(readFileSync(flags[1], 'utf8')))
      return emit(result, result.diagnostics.length ? 1 : 0)
    } catch (error) {
      if (error.code === 'cli.assertions') return fail(error.code, error.message)
      throw error
    }
  }
  let id
  for (let i = 0; i < options.length; i++) {
    const flag = options[i]
    if (flag === '--json') continue
    if (flag !== '--id' || id !== undefined || command !== 'inspect' ||
        !options[i+1] || options[i+1].startsWith('--')) return fail('cli.usage', usage)
    id = options[++i]
  }
  const { objects, camera, lighting, diagnostics, measurements } = nativeReport(folder)
  if (command === 'validate' || !camera) {
    return emit({ diagnostics, measurements }, diagnostics.length ? 1 : 0)
  }
  const selected = id === undefined ? objects : objects.filter(o => o.id === id)
  if (id !== undefined && !selected.length) {
    return emit({ diagnostics: [{ code: 'node.not_found', object: id, hint: 'Inspect without --id to list available nodes.' }] }, 1)
  }
  emit({ objects: selected, camera, lighting, diagnostics: [] }, 0)
}

try { await run() } catch (error) {
  if (json) console.error(error.message)
  fail('cli.runner', error.message)
}
