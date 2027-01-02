// Inspect the pinned npm distribution. Never import add-ons: some load remote
// dependencies or install DOM/worker handlers as soon as they are evaluated.
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, relative, sep } from 'node:path'
import { init, parse } from 'es-module-lexer'

export const reference = '0.188.0'
export const header = ['Reference','Alias','Issue','v0.1.2','Status','Blood equivalent or limitation','Proof']
const read = file => readFileSync(file, 'utf8')
const manifest = file => JSON.parse(read(file))

export function checkVersion(...versions) {
  if (versions.some(v => v !== reference))
    throw Error('Review the Three.js baseline before changing r188. Expected '+reference+', found '+versions.join(', '))
}

// Addons.js is a barrel. Preserve namespace re-exports and renames without
// counting any of them as a second implementation.
function barrel(source) {
  const routes = new Map()
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue
    const match = /^export (\*(?: as \w+)?|\{ \w+ as \w+ \}) from '\.\/(.+)';$/.exec(line)
    if (!match || routes.has(match[2])) throw Error('Review add-on re-export: '+line)
    routes.set(match[2],match[1].replace(/[{}]/g,'').trim().split(' as '))
  }
  return routes
}

export async function inventory() {
  const root = resolve('node_modules/three')
  checkVersion(manifest('package.json').devDependencies.three,
    manifest('package-lock.json').packages['node_modules/three'].version,manifest(root+'/package.json').version)
  const entries = new Map()
  const core = await import('three')
  for (const specifier of ['three','three/webgpu','three/tsl']) {
    const mod = await import(specifier)
    for (const name of Object.keys(mod).sort()) {
      const id = specifier+'#'+name
      if (specifier==='three/webgpu' && Object.hasOwn(core,name) && Object.is(core[name],mod[name]))
        entries.set('three#'+name,id)
      else entries.set(id,'')
    }
  }
  await init
  const base = root+'/examples/jsm'
  const routes = barrel(read(base+'/Addons.js'))
  const files = readdirSync(base,{recursive:true,withFileTypes:true})
    .filter(f=>f.isFile()).map(f=>relative(base,resolve(f.parentPath ?? f.path,f.name)).split(sep).join('/')).sort()
  for (const path of files) {
    if (path==='Addons.js' || !/\.(js|wasm)$/.test(path)) continue
    const module = 'three/addons/'+path
    if (path.startsWith('libs/')) {
      entries.set(module,'')
      continue
    }
    const source = read(base+'/'+path)
    const [imports, exports] = parse(source,path)
    if (imports.some(i => /^export\s*\*/.test(source.slice(i.ss,i.se))))
      throw Error('Review nested wildcard exports in '+path)
    const route = routes.get(path)
    if (route && route[0]!=='*' && !exports.some(e=>e.n===route[0])) throw Error('Stale alias in '+path)
    routes.delete(path)
    if (!exports.length) entries.set(module,'')
    for (const name of exports.map(e=>e.n).sort()) {
      let alias = ''
      if (route) {
        const [local,as] = route
        if (local==='*' && as) alias = as+'.'+name
        else if (local==='*' && name!=='default') alias = name
        else if (local===name) alias = as
      }
      entries.set(module+'#'+name,alias ? 'three/addons#'+alias : '')
    }
  }
  if (routes.size) throw Error('Unresolved add-ons: '+[...routes.keys()])
  return entries
}

export function validate(tsv,entries,proofs) {
  const [heading,...lines] = tsv.trimEnd().split(/\r?\n/)
  if (heading!==header.join('\t')) throw Error('Unexpected matrix columns or baseline')
  const problems = [], seen = new Set(), rows = []
  const states = ['shipped','partial','missing','experimental','vendor']
  for (const line of lines) {
    const fields = line.split('\t')
    const [id,alias,issue,base,status,equivalent,proof] = fields
    if (seen.has(id)) problems.push('Duplicate '+id)
    seen.add(id)
    if (!entries.has(id)) problems.push('- '+id)
    else if (entries.get(id)!==alias) problems.push('Alias changed for '+id+' → '+entries.get(id))
    if (fields.length!==header.length || !/^#([3-9]|[12]\d|3[0-3])$/.test(issue))
      problems.push('Invalid issue or columns for '+id)
    if (![base,status].every(s=>states.includes(s) && (s==='vendor')===id.startsWith('three/addons/libs/')))
      problems.push('Invalid status for '+id)
    if (['shipped','partial','experimental'].includes(status)) {
      if (!equivalent?.trim() || equivalent==='-' || !proofs.has(proof)) problems.push('Missing equivalent or executable proof for '+id)
    } else if (proof!=='-') problems.push('Unexpected proof for '+id)
    rows.push({id,alias,issue,base,status,equivalent,proof})
  }
  for (const id of entries.keys()) if (!seen.has(id)) problems.push('+ '+id)
  if (problems.length) throw Error('Review docs/parity/r188.tsv\n'+problems.join('\n'))
  return rows
}
