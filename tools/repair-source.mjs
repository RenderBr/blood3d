import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

export const digest = text => createHash('sha256').update(text).digest('hex')

export function requireRepair(ok, message, code='repair.invalid') {
  if (!ok) throw Object.assign(Error(message), { code })
}

// Keep exact UTF-8 bytes, comments, line endings and permissions. Trial builds
// never use a mutable path supplied by a client.
export function sourceFile(folder) {
  const path = resolve(folder, 'scene.blood')
  function read() {
    const stat = lstatSync(path)
    requireRepair(stat.isFile() && stat.nlink === 1 && relative(path, realpathSync.native(path)) === '',
      'Use a regular scene.blood file without symbolic links or hard links.')
    const bytes = readFileSync(path)
    const text = bytes.toString('utf8')
    requireRepair(Buffer.from(text).equals(bytes), 'Expected a UTF-8 scene.')
    return { text, mode: stat.mode }
  }
  const { text, mode } = read()
  function verify() {
    requireRepair(read().text === text, 'Source changed. Inspect the latest revision.', 'repair.stale')
  }
  function publish(candidate) {
    // A second cooperating writer must wait or fail. Check the source again
    // immediately before replacing it. Nothing is written on trial failure.
    const lock = path + '.repair.lock'
    const tmp = path + '.' + randomUUID() + '.tmp'
    verify()
    writeFileSync(lock, '', {flag:'wx'})
    try {
      writeFileSync(tmp, candidate, {flag:'wx', mode})
      try {
        verify()
        renameSync(tmp, path)
      } catch (error) {
        unlinkSync(tmp)
        throw error
      }
    } finally { unlinkSync(lock) }
  }
  return { text, verify, publish }
}

// Accept only an unambiguous Node literal with one decimal Vec3 constructor.
// Preserve original offsets while skipping comments and quoted braces. Do not
// treat a computed ID, interpolated string or expression as an editable field.
function literal(source, id) {
  if (source.includes('"""') || /\bscene_at\s*\(/.test(source)) return
  const token = /\/\/[^\r\n]*|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\w+|[^\s]/g
  const match = [...source.matchAll(token)].filter(t=>!t[0].startsWith('//'))
  const ids = []
  for (let i = 0; i < match.length; i++) {
    if (match[i][0] !== 'Node' || match[i+1]?.[0] !== '{') continue
    let position, name
    for (i += 2; i < match.length && match[i][0] !== '}'; i++) {
      if (match[i][0] === '{') return
      if (match[i+1]?.[0] !== ':') continue
      if (match[i][0] === 'id') name = match[i+2]?.[0]
      if (match[i][0] === 'position') position = match[i+2]?.index
    }
    if (name === JSON.stringify(id)) ids.push(position)
  }
  if (ids.length !== 1 || ids[0] == null) return
  const vector = /^math\.Vec3\.new\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)(?=\s*(?:,|\}|\w+\s*:))/d
  const fields = vector.exec(source.slice(ids[0]))
  if (!fields) return
  return fields.slice(1).map((value,i)=>({ value, offset: ids[0] + fields.indices[i+1][0] }))
}

export function positionEdit(source, node, axis, delta) {
  if (!node || node.parent || node.local || node.shape === 'group') return
  const fields = literal(source, node.id)
  if (!fields || fields.some(({value}, i)=>Math.fround(Number(value)) !== Math.fround(node.world[12+i]))) return
  const { value:from, offset } = fields[axis]
  const n = Number(from) + delta
  if (!Number.isFinite(n) || Math.abs(n) > 1e6) return
  const to = n.toFixed(8).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '.0')
  if (Math.fround(Number(to)) === Math.fround(Number(from))) return
  const patch = { id:node.id, field:'position', axis:'xyz'[axis], from, to,
    line:source.slice(0, offset).split('\n').length, offset }
  return { patch, text:source.slice(0, offset) + to + source.slice(offset+from.length) }
}
