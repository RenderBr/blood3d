// The capture names are fixed. Keep imported glTF metadata out of the page.
export function productPage(data) {
  const picks = data.blood.filter((id,i)=>id===data.three[i]).length
  const pair = (suffix,label)=>`<div class="pair" ${suffix?'hidden':''}>
    <img src="three${suffix}.png" alt="Three.js camera with ${label} finish">
    <img class="left" src="blood${suffix}.png" alt="Blood3D camera with ${label} finish"></div>`
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Camera studio comparison</title>
<style>
:root{color-scheme:dark;background:#10141c;color:#f3f6ff;font:16px/1.5 system-ui,sans-serif;--split:50%}
body{max-width:800px;margin:0 auto;padding:4vw}
header,.labels,dl{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.6rem}
h1{font-size:clamp(1.6rem,4vw,2.4rem);letter-spacing:-.04em;margin:0}
select{font:inherit;background:#21293b;padding:.4rem .7rem;border:1px solid #53617d;border-radius:.6rem}
section{position:relative;background:#111625;overflow:hidden;border-radius:1rem}
section:after{content:"";position:absolute;left:var(--split);top:0;bottom:0;border-left:2px solid #d5fff7}
img{width:100%;display:block}
.left{position:absolute;inset:0;clip-path:inset(0 calc(100% - var(--split)) 0 0)}
.labels{margin:1rem 0 .4rem;font-weight:600;color:#7ddacc}
input{accent-color:#7ddacc;width:100%;margin:.7rem 0}
dl{padding:1rem 0;border-block:1px solid #384358;font-variant-numeric:tabular-nums}
dt,p{color:#bcc7da}dd{font-size:1.35rem;margin:0}
</style>
<header><h1>Camera studio</h1><select aria-label="Body finish"><option>Original</option><option>Lagoon</option></select></header>
<div class="labels"><span>Blood3D</span><span>Three.js r188</span></div>
<section>${pair('','original')}${pair('-lagoon','Lagoon')}</section>
<input type="range" value="50" aria-label="Image divider">
<p>Drag the divider to compare the same GLB, camera and lighting. Choose Lagoon to see the body after a material change.</p>
<dl>
<div><dt>Matching picks</dt><dd>${picks} / ${data.blood.length}</dd></div>
<div><dt>Silhouette mismatch</dt><dd>${(100*data.coverageMismatch).toFixed(3)}%</dd></div>
<div><dt>Mean RGB error</dt><dd>${data.meanAbsoluteChannelError.toFixed(2)} / 255</dd></div>
</dl>
<p>Measurements use the original finish at 800 × 600. Pixel comparisons include the area covered by either renderer. The picking test compares Blood3D object IDs with six Three.js raycasts.</p>
<script>
const slider=document.querySelector('input'), finish=document.querySelector('select')
slider.oninput=()=>document.documentElement.style.setProperty('--split',slider.value+'%')
finish.onchange=()=>document.querySelectorAll('.pair').forEach((el,i)=>el.hidden=i!==finish.selectedIndex)
</script></html>`
}
