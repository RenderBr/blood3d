// File-safe report for the actual render captures. Group the cube faces so
// the complete set can be inspected in one row without scaling the charts.
export function mappingPage({rows,revision,backend}) {
  const panels = [
    ['UV chart','chart'], ['Linear filtering','filtered'],
    ['sRGB ramp','ramp-srgb'], ['Linear ramp','ramp-linear'],
    ['Normal map · derivatives','derivatives'], ['Normal map · tangents','tangents'],
    ['Cube faces','cube-'], ['Canvas · initial frame','canvas-before'], ['Canvas · updated frame','canvas-after']
  ]
  const axes=['+X','−X','+Y','−Y','+Z','−Z']
  const paired = panels.map(([title,key])=>{
    const matches = rows.filter(r=>r.name.startsWith(key))
    const max = Math.max(...matches.map(r=>r.max))
    const captures = ['blood','three'].map(engine=>`<figure>${matches.map((row,i)=>{
      const label = key==='cube-' ? axes[i] : title
      const file = encodeURIComponent(row.name)+'-'+engine+'.png'
      return `<a href="${file}" title="${label}"><img alt="${label}" src="${file}"></a>`
    }).join('')}</figure>`).join('')
    return `<section><div><h2>${title}</h2><small>${max ? 'Max difference '+max+' / 255' : 'Exact match'}</small></div>${captures}</section>`
  })
  const exact = rows.filter(r=>!r.max).length
  const device = backend.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>blood3d · Texture comparison</title>
<style>
:root{color-scheme:dark;background:#10141c;color:#f3f6ff;font:16px/1.5 system-ui,sans-serif}
body{max-width:800px;margin:auto;padding:5vw}
h1{font-size:clamp(2rem,6vw,3.8rem);letter-spacing:-.05em;line-height:1;margin:1rem 0}
h2,figure,p{margin:0}
h2{font-size:1.05rem}
p,footer{color:#b1bece}
small,a{color:#73ddce}
header{margin-bottom:2rem}
section,nav{display:grid;align-items:center;grid-template-columns:1.4fr 1fr 1fr;gap:4%;border-bottom:1px solid #313947;padding:1.25rem 0}
nav{position:sticky;top:0;background:#10141c;color:#b1bece;font-size:.85rem;font-weight:650}
img{display:block;width:100%;image-rendering:pixelated}
figure{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
figure a:only-child{grid-column:1/-1}
footer{margin:2rem 0;font-size:.85rem;overflow-wrap:anywhere}
@media(max-width:560px){section,nav{grid-template-columns:1fr 1fr}section div{grid-column:1/-1}nav span:first-child{display:none}}
</style>
<header><small>blood3d &nbsp; / &nbsp; Three.js r${revision}</small>
<h1>Texture comparison</h1>
<p>${exact} of ${rows.length} frames matched exactly. The largest difference was ${Math.max(...rows.map(r=>r.max))} / 255 across all channels. Both renderers used the same camera, geometry and sampler settings at 128 × 128 pixels.</p></header>
<nav><span>Test</span><span>blood3d</span><span>Three.js r${revision}</span></nav>
<main>${paired.join('')}</main>
<footer>${device}<br><a href="results.json">View per-frame measurements</a></footer>
</html>`
}
