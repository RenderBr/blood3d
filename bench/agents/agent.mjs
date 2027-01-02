import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { search } from '../../tools/reference.mjs'
import { save } from './observe.mjs'

export const budget = { model: 'gpt-6.3-astra', reasoning: 'low', seconds: 120, submissions: 1, externalCalls: 0 }
const schema = { type: 'object', properties: { source: { type: 'string' } }, required: ['source'], additionalProperties: false }

export function briefing(task, start, mode) {
  const prompt = [
    'Solve this standalone Blood scene editing task in one submission. Do not use tools or run commands. Use only this packet. Return the entire edited scene.blood in the source field. No comments, Markdown, imports, variables, new functions or extra files. Use the same declarative literal syntax.',
    task.prompt,
    'Coordinates in meters, Y up. Node positions are centers relative to parent, rotation in radians. Use decimal floats, 0xRRGGBB colors, double quoted strings. Nodes use commas between fields. Separate Scene fields by newlines. Example node syntax:',
    'Node { id: "sample", shape: .Box, size: math.Vec3.new(1.0, 2.0, 1.0), position: math.Vec3.new(0.0, 1.0, 0.0), color: 0x88ccff }',
    'Use shape: .Sphere with radius instead of size. Default Camera { eye: math.Vec3.new(0.0, 1.0, 5.0), target: math.Vec3.new(0.0, 1.0, 0.0) } with vertical FOV 60 degrees, near 0.1, far 100.0.',
    'Attached home color preview(s) ' + Object.keys(start.frames).join(', '),
    task.source
  ]
  if (mode === 'full') prompt.push(
    'Blood-web3d reference and initial inspection, validation and ID counts follow.',
    JSON.stringify(search('examples','').slice(0,6)),
    JSON.stringify(start.report),
    JSON.stringify(Object.fromEntries(Object.entries(start.frames).map(([size,f]) => [size,f.map])))
  )
  return prompt.join('\n\n')
}

export async function submit(dir, prompt, starter, sizes) {
  return submitPacket(dir,prompt,sizes.map(size=>[size,join(starter,size,'color.png')]),budget,starter)
}

export async function submitPacket(dir,prompt,images,limits,starter) {
  const cwd = mkdtempSync(join(tmpdir(), 'blood-web3d-'))
  writeFileSync(join(dir,'prompt.txt'), prompt)
  if(starter) copyFileSync(join(starter,'scene.blood'), join(cwd,'scene.blood'))
  save(join(cwd,'reply.json'), schema)
  const args = ['exec','--ephemeral','--skip-git-repo-check','--sandbox','read-only','--json',
    '--model',limits.model,'-c','model_reasoning_effort="' + limits.reasoning + '"',
    '-c','features.shell_tool=false','--output-schema','reply.json']
  if(!starter) args.push('--ignore-user-config','-c','web_search="disabled"')
  for (const [size,file] of images) {
    copyFileSync(file,join(cwd,size+'.png'))
    args.push('--image',size+'.png')
  }
  const before = performance.now()
  const child = spawn('codex',[...args,'-'], { cwd, windowsHide: true, timeout: limits.seconds * 1000 })
  let stdout = '', stderr = ''
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
  child.stdin.on('error', () => {})
  child.stdin.end(prompt)
  const code = await new Promise((resolve,reject) => child.once('error',reject).once('close',resolve))
  const events = stdout.trim().split('\n').flatMap(line => {
    try { return [JSON.parse(line)] } catch { return [] }
  })
  const usage = events.find(e => e.type === 'turn.completed')?.usage ?? null
  const items = events.filter(e => e.type === 'item.completed').map(e => e.item)
  const calls = items.filter(i => !['agent_message','reasoning','plan'].includes(i.type)).map(i => i.type)
  const info = { code, ms: Math.round(performance.now()-before), usage, calls }
  const reply = items.findLast(i => i.type === 'agent_message')?.text
  if (code !== 0 || !reply) {
    const failure = events.findLast(e => e.type === 'turn.failed')?.error?.message
    return { ...info, error: child.killed ? 'timeout' : (failure || stderr || 'No reply').slice(-600) }
  }
  try { return { ...info, source: JSON.parse(reply).source } }
  catch { return { ...info, error: 'Invalid structured response' } }
}
