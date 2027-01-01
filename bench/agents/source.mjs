// Only the declarative subset in the prompt is eligible for compilation.
const words = new Set(('nodes Node Camera camera id parent position rotation scale shape color material size radius ' +
  'supports Support object support tolerance_m eye target up fov_y near far aspect framing placements in_frame ' +
  'math.Vec3.new .Box .Sphere .Group .Plane .Diffuse .Unlit .Some .None frame center_on place_on').split(' '))

export function declarative(source) {
  if (typeof source !== 'string' || source.length > 6000) return false
  const match = /^\s*namespace\s+blood3d\s+pub\s+fn\s+scene\s*\(\s*\)\s*->\s*Scene\s*\{\s*Scene\s*\{([\s\S]*)\}\s*\}\s*$/.exec(source)
  if (!match) return false
  const lex = /\s+|[{}\[\]():,]|"[a-zA-Z0-9_-]{0,64}"|0x[\da-fA-F]{1,8}|-?\d+(?:\.\d+)?|[a-zA-Z_.][a-zA-Z_.0-9]*/gy
  let depth = 0
  while (lex.lastIndex < match[1].length) {
    const token = lex.exec(match[1])?.[0]
    if (!token || (/^[a-zA-Z_.]/.test(token) && !words.has(token))) return false
    if ('{[('.includes(token)) depth++
    if ('}])'.includes(token)) depth--
    if (depth < 0 || depth > 12) return false
  }
  return depth === 0
}
