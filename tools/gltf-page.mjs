// File paths are the test's fixed fixture names. No model JSON enters HTML.
export function gltfPage(rows) {
  const worst=key=>Math.max(...rows.map(r=>r[key]).filter(Number.isFinite))
  const delta=n=>n===0?'Exact':n.toExponential(2)
  const metrics=[
    ['Vertex positions','position'],['Vertex normals','normal'],['Texture coordinates','uv'],
    ['Material factors','material'],['World transforms','world'],['World bounds','bounds'],
    ['Texture matrix','transform'],['Camera field of view','camera'],['Animation values','animation']
  ]
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>blood3d · glTF import comparison</title>
<style>
:root{color-scheme:dark;background:#10141c;color:#f3f6ff;font:16px/1.55 system-ui,sans-serif}
body{max-width:980px;margin:auto;padding:4vw}
h1,h2,p,figure{margin:0}
h1{font-size:clamp(2rem,5vw,3.6rem);letter-spacing:-.05em;line-height:1.1;margin:.6rem 0}
h2{font-size:1.35rem;letter-spacing:-.03em;margin:2rem 0 .5rem}
small,a,td:last-child{color:#73ddce}
small{font-weight:650;letter-spacing:.09em;text-transform:uppercase}
section{display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin:2rem 0 .75rem}
p,figcaption,th{color:#b1bece}
img{display:block;width:100%;border-radius:10px;margin-bottom:.5rem}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
td,th{text-align:left;border-bottom:1px solid #313947;padding:.4rem 0}
td:last-child,th:last-child{text-align:right}
footer{margin-top:1.5rem}
@media(max-width:580px){section{grid-template-columns:1fr}}
</style>
<small>blood3d &nbsp; / &nbsp; GLTFLoader r188</small>
<h1>One camera, three file layouts</h1>
<p>${rows[0].nodes} nodes · ${rows[0].vertices.toLocaleString('en-US')} vertices · ${rows[0].triangles.toLocaleString('en-US')} triangles</p>
<section>
<figure><img src="blood.png" alt="Camera in blood3d"><figcaption>blood3d · Base color and directional light</figcaption></figure>
<figure><img src="camera.glb.png" alt="Camera in Three.js"><figcaption>Three.js · Physically based materials</figcaption></figure>
</section>
<p>Blood produced identical offline images from the GLB and multi-file glTF. The two previews above use the same camera pose with different shading. The comparison below measures imported scene data.</p>
<h2>Import accuracy</h2>
<p>Maximum absolute difference across binary, multi-file and embedded resources. The embedded variant also tests a rotated texture with unequal UV scales.</p>
<table><thead><tr><th>Measurement</th><th>Largest difference</th></tr></thead>
<tbody>${metrics.map(([name,key])=>`<tr><td>${name}</td><td>${delta(worst(key))}</td></tr>`).join('')}</tbody></table>
<h2>Additional checks</h2>
<p>Node relationships, shared mesh references, indices and texture bindings matched. A second fixture verified a two-joint rig. Five malformed inputs produced the expected diagnostics. Keyframes were checked as data without playing the animation.</p>
<footer><a href="results.json">Per-file measurements</a> &nbsp; · &nbsp; <a href="gallery/camera.glb.html">Orbit the camera model</a></footer>
</html>`
}
