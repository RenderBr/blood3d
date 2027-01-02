import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

// Portable comparison of real captures from the same timed run.
export function writeLodReport(dir,data,images=dir) {
  const png=name=>'data:image/png;base64,'+readFileSync(join(images,name+'.png')).toString('base64')
  const modes=[['blood','blood-web3d','Adaptive'],['three','Three.js','Adaptive'],
    ['bloodFull','blood-web3d','Full'],['threeFull','Three.js','Full']]
  const gpu=k=>data[k].gpu_ms?.median
  const high=Math.max(...modes.map(([k])=>gpu(k)??0),.001)
  const rows=modes.map(([k,name,detail])=>`<div class="row">
    <span>${name}</span><small>${detail}</small><i><b style="width:${100*(gpu(k)??0)/high}%;background:${k.startsWith('three')?'#968aff':'#ff8865'}"></b></i>
    <code>${gpu(k)?.toFixed(3)??'—'}</code></div>`).join('')
  const result=gpu('blood') && gpu('threeFull') && gpu('three') ?
    `Adaptive blood-web3d took ${(100*gpu('blood')/gpu('threeFull')).toFixed(1)}% of full-detail Three.js GPU time. With both adaptive, blood-web3d took ${(100*gpu('blood')/gpu('three')).toFixed(1)}% of Three.js GPU time. A 10× gain over full-detail Three.js would require ${(gpu('threeFull')/10).toFixed(3)} ms or less.` : 'GPU timer unavailable.'
  const {info,comparisons}=data
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Golden Hour · GPU and image comparison</title>
<style>
*{box-sizing:border-box}body{background:#0c0d14;color:#f0f1ff;font:16px/1.5 "Segoe UI",sans-serif;margin:auto;padding:24px;width:min(1240px,100%)}
main{display:grid;grid-template-columns:1fr 1fr;gap:5%;align-items:center}
h1{font-size:clamp(36px,5vw,64px);margin:0;letter-spacing:-.05em}h2{font-size:20px;margin-top:26px}p,small{color:#b6b8ce}
figure{margin:0;position:relative;aspect-ratio:3/4;overflow:hidden;border-radius:16px;--split:32%}
img,input{position:absolute;inset:0;width:100%;height:100%;margin:0}
input{opacity:0;cursor:ew-resize}figure:focus-within{outline:3px solid #aca2ff}
img+img{clip-path:inset(0 calc(100% - var(--split)) 0 0)}
figure:after{content:"";position:absolute;left:var(--split);top:0;bottom:0;width:2px;background:white;pointer-events:none}
strong{position:absolute;top:14px;left:14px;color:white;background:#10111ddd;padding:6px 12px;border-radius:8px;font-size:14px}
strong+strong{left:auto;right:14px}
.row{display:grid;align-items:center;grid-template-columns:105px 60px 1fr 58px;gap:9px;padding:12px 0;border-top:1px solid #33354b;font-size:15px}
code{text-align:right}i,b{display:block;background:#222437;height:12px;border-radius:3px}
header{margin-bottom:18px;color:#c5bcff;font-weight:600}footer{font-size:13px;color:#969ab4}
@media(max-width:840px){main{display:block}figure{max-width:460px;margin:auto}body{padding:14px}.row{gap:4px}}
</style>
<header>blood-web3d &nbsp; / &nbsp; Milestone 6</header>
<main><figure>
<img alt="Full street detail" src="${png('bloodFull')}">
<img alt="Adaptive street detail" src="${png('blood')}">
<strong>Adaptive</strong><strong>Full</strong>
<input type="range" aria-label="Reveal adaptive rendering" min="0" max="100" step=".1" value="32" oninput="this.parentElement.style.setProperty('--split',this.value+'%')">
</figure>
<section><h1>Golden Hour</h1>
<p>Drag across the street or use the arrow keys to compare both blood-web3d images at 0:00. Look at the individual leaves against the sky.</p>
<h2>Median GPU time · milliseconds</h2>${rows}
<p>${result}</p>
<h2>Image quality</h2>
<p>At ${info.width} × ${info.height}, the median adaptive frame used ${info.visible.triangles.median.toLocaleString('en-US')} triangles, down from ${info.triangles.toLocaleString('en-US')}. Across ${comparisons.length} camera positions the worst mean absolute color change was ${Math.max(...comparisons.map(c=>c.quality.mae)).toFixed(2)} out of 255.</p>
<footer>${data.rounds} rounds × ${data.samples} frames per renderer and detail level · Chrome ${data.browser}<br>${info.backend.replaceAll('&','&amp;').replaceAll('<','&lt;')}</footer>
</section></main></html>`
  writeFileSync(join(dir,'comparison.html'),html)
}
