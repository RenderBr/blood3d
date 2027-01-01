#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { nativeReport, buildRunner } from './runner.mjs'
import { search } from './reference.mjs'

const args = process.argv.slice(2)
const json = args.includes('--json')
const usage = `blood-web3d --version [--json]
blood-web3d inspect <folder> [--id <id>] [--json]
blood-web3d validate <folder> [--json]
blood-web3d render <folder> [--size 640x480] [--pose home|front|quarter|side] [--passes color,id] [--out out/frame] [--require-visible <id>]... [--json]
blood-web3d preview <folder>
blood-web3d describe <topic> [--json]
blood-web3d examples [query] [--json]`
function emit(body, status) {
  const result = { schema_version: 1, ok: status === 0, ...body }
  if (json) console.log(JSON.stringify(result))
  else if (body.topics) for (const t of body.topics) console.log(t.name, t.syntax, '\n ', t.description, '\n ', t.example)
  else if (body.objects) console.log(JSON.stringify(body, null, 2))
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
  if (command === 'describe' || command === 'examples') {
    const words = args.slice(1).filter(x => x !== '--json')
    if (words.length > 1 || (command === 'describe' && !words.length)) return fail('cli.usage', usage)
    const topics = search(command, words[0] ?? '')
    if (!topics.length) return fail('cli.unknown_topic', 'List available topics with examples.')
    return emit({ topics, diagnostics: [] }, 0)
  }
  if (folder && !folder.startsWith('-') && command === 'preview' && !options.length) {
    const { serve } = await import('./server.mjs')
    const { url } = await serve(Number(process.env.PORT || 0), buildRunner(folder, 'report'))
    console.log('blood-web3d listening at ' + url)
    return
  }
  if (folder && !folder.startsWith('-') && command === 'render') {
    const { renderOptions, render } = await import('./render.mjs')
    const opts = renderOptions(options.filter(arg => arg !== '--json'))
    if (!opts) return fail('cli.usage', usage)
    const scene = nativeReport(folder)
    if (!scene.camera) return emit({ diagnostics: scene.diagnostics }, 1)
    const { map } = await render(folder, opts)
    const diagnostics = []
    for (const id of opts.required) {
      const row = map.find(o => o.id === id)
      if (!row) diagnostics.push({ code: 'node.not_found', object: id, hint: 'Choose an existing mesh ID.' })
      else if (!row.pixels) diagnostics.push({ code: 'visibility.hidden', object: id, hint: 'Check camera framing and occlusion in the ID pass.' })
    }
    if (json || diagnostics.length) emit({ output: opts.out, pixels: map, diagnostics }, diagnostics.length ? 1 : 0)
    else console.log('Rendered ' + opts.passes.join(', ') + ' to ' + opts.out)
    return
  }
  if (!['inspect', 'validate'].includes(command) || !folder || folder.startsWith('-')) {
    return fail('cli.usage', usage)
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
