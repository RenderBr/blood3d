// Static comparison report. Keep it readable from file:// with scripting disabled.
const escapeHTML = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const xyz = point => point.map(v=>Number(v.toFixed(4))).join(', ')
export function comparisonPage({rows,size,revision,backend,curveError}) {
  const figures = [['blood','blood3d'],['three','Three.js'],['error','RGB error ×16']]
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>blood3d · Geometry comparison</title>
<style>
:root{color-scheme:dark;background:#10141c;color:#f3f6ff;font:16px/1.55 system-ui,sans-serif}
body{max-width:1080px;margin:auto;padding:4vw}
header{padding:1rem 0 2rem}
h1,h2,p,figure{margin:0}
h1{font-size:clamp(2rem,5vw,3.8rem);letter-spacing:-.055em;line-height:1.1;margin:.5rem 0 1.2rem}
h2{font-size:1.6rem;text-transform:capitalize;letter-spacing:-.03em}
header p{max-width:740px}
small,a{color:#73ddce}
small{display:block;font-weight:650;letter-spacing:.09em;text-transform:uppercase}
p,figcaption{color:#b1bece}
section{border-top:1px solid #313947;display:grid;grid-template-columns:1.2fr repeat(3,1fr);gap:16px;padding:1.5rem 0}
section div{align-self:center}
section p{font-variant-numeric:tabular-nums;font-size:14px;margin-top:.55rem}
img{width:100%;display:block;border-radius:8px}
figcaption{font-size:14px;margin-top:.5rem}
footer{border-top:1px solid #313947;padding:1.5rem 0;overflow-wrap:anywhere}
@media(max-width:790px){section{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}section div{grid-column:1/-1}figcaption{font-size:12px}}
</style>
<header>
<small>blood3d &nbsp; / &nbsp; Three.js r${escapeHTML(revision)}</small>
<h1>Geometry comparison</h1>
<p>Each renderer builds its own mesh. The camera, light and ${size} × ${size} viewport are shared. Red shows differences at 16× intensity. The pixel count includes differences greater than one RGB level.</p>
</header>
<main>${rows.map(row=>{
    const label = escapeHTML(row.name)
    const file = encodeURIComponent(row.name)
    return `<section><div><h2>${label}</h2>
    <p>${row.vertices} vertices · ${row.triangles} triangles</p>
    <p>Min (${xyz(row.bounds.min)})<br>Max (${xyz(row.bounds.max)})</p>
    <p>Max attribute error ${row.errors.attribute?.toExponential(2) ?? 'unknown'}<br>${row.different} pixels above tolerance</p></div>
    ${figures.map(([key,caption])=>`<figure><img alt="${label} · ${caption}" src="${file}-${key}.png"><figcaption>${caption}</figcaption></figure>`).join('')}</section>`
  }).join('')}</main>
<footer><p>Maximum cubic Bézier sample error ${curveError.toExponential(2)}</p>
<p>${escapeHTML(backend)}</p><a href="results.json">View measurements</a></footer>
</html>`
}
