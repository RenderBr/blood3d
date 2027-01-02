import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = path => readFileSync(join(root, path), 'utf8')
const timeline = /^\s*pub\s+fn\s+scene_at\s*\(/m

function execute(cmd, args, cwd, env = process.env, input) {
  const result = spawnSync(cmd, args, { cwd, env, input, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error((result.stderr + result.stdout).trim() || 'Runner failed with status ' + result.status)
  }
  return result.stdout
}

// A scene is a single Blood entry point. Compile it together with the exact
// core sources and dependency lock, without editing the user's scene.
export function buildRunner(folder, target) {
  const files = { 'package.lock': read('package.lock') }
  if (folder) files['src/entry.blood'] = readFileSync(resolve(folder, 'scene.blood'), 'utf8')
  const hasTimeline = timeline.test(files['src/entry.blood'])
  const timed = target === 'report' && hasTimeline
  const wasm = target !== 'native' && target !== 'assertions' && target !== 'archive'
  const geometry = target === 'report' || target === 'geometry' || target === 'session'
  const symbols = geometry ? ['mesh', 'camera_frame'] : [target]
  if (target === 'report') symbols.push('report')
  if (timed) symbols.push('report_at')
  if (target === 'session') symbols.push('session_report')
  if (target === 'geometry') symbols.push('control_step')
  // Only the generated application needs a host entry point or Wasm exports.
  const host = wasm ? 'caps: []\n    ffi: Ffi { symbols: ' + JSON.stringify(symbols) + ' }'
    : 'caps: [.Stdio]\n    entry: "blood3d.main"'
  files['package.blood'] = read('package.blood').replace('caps: []', host)
  for (const name of readdirSync(join(root, 'src')).sort()) {
    if (name.endsWith('.blood') && !name.endsWith('_tests.blood') && !name.startsWith('browser_')) {
      files['src/' + name] = read('src/' + name)
    }
  }
  if (timed) files['src/sample.blood'] = read('tools/sample.blood')
  if (geometry) files['src/geometry.blood'] = read('tools/geometry.blood')
  if (target === 'geometry') files['src/control_step.blood'] = read('tools/control_step.blood')
  if (target !== 'geometry') files['src/runner.blood'] = read('tools/' + (target === 'report' ? 'wasm' : target) + '.blood')
  if (target === 'session') files['src/runner.blood'] += hasTimeline
    ? '\npriv fn session_scene(t: f32) -> Scene { scene_at(t) }\n'
    : '\npriv fn session_scene(_t: f32) -> Scene { scene() }\n'
  if (target === 'assertions') {
    files['src/runner.blood'] += hasTimeline
      ? '\npriv fn assertion_scene(time: Option<f32>) -> Scene { if time is .Some(t) { return scene_at(t) }\n scene() }\n'
      : '\npriv fn assertion_scene(_time: Option<f32>) -> Scene { scene() }\n'
  }
  const hash = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 24)
  const cwd = join(root, 'out', 'runners', hash)
  const binary = join(cwd, wasm ? 'runner.wasm' : process.platform === 'win32' ? 'runner.exe' : 'runner')
  if (!existsSync(binary)) {
    mkdirSync(join(cwd, 'src'), { recursive: true })
    for (const [name, contents] of Object.entries(files)) writeFileSync(join(cwd, name), contents)
    const flags = wasm ? ['--target', 'wasm32-unknown-unknown', '--emit', 'cdylib'] : []
    const env = { ...process.env }
    if (env.BLOOD_DB) env.BLOOD_DB = resolve(env.BLOOD_DB + '-runner-' + hash)
    try {
      execute('blood', ['build', '--frozen', '--release', ...flags, '-o', binary], cwd, env)
    } catch (error) {
      error.buildFailed = true
      throw error
    }
  }
  return binary
}

export function nativeReport(folder) {
  const executable = buildRunner(folder, 'native')
  return JSON.parse(execute(executable, [], root))
}

export function assertionSampler(folder) {
  const executable = buildRunner(folder, 'assertions')
  return {
    timed: timeline.test(readFileSync(resolve(folder, 'scene.blood'), 'utf8')),
    sample: (time, pairs) => JSON.parse(execute(executable, [], root, process.env, JSON.stringify({ time, pairs })))
  }
}

export function loadWasm(path) {
  const e = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(path))).exports
  e.__wasm_call_ctors?.()
  return e
}

export function wasmReport(folder) {
  const e = loadWasm(buildRunner(folder, 'report'))
  const size = e.report(0, 0) >>> 0
  const ptr = e.blood_alloc(size, 16) >>> 0
  if (!ptr || e.report(ptr, size) !== size) throw new Error('Unexpected Wasm report length')
  const result = new TextDecoder().decode(new Uint8Array(e.memory.buffer, ptr, size))
  e.blood_free(ptr, size)
  return JSON.parse(result)
}
