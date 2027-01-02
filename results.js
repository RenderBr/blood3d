// The standalone frame report also works offline without this site navigation.
const suites = [['grid','Frame times'],['instances','Instancing'],['math','Spatial math'],['graph','Scene graph'],['agents','AI agents']]
const saved = JSON.parse(document.getElementById('supplement').textContent)
const frames = document.querySelector('.report')
frames.insertAdjacentHTML('beforebegin',`<div class="suite">
  <nav aria-label="Benchmark suite">${suites.map(([id,name])=>`<a href="#${id}">${name}</a>`).join('')}<a href="${window.bloodSite.path('beach')}#benchmark">Trade Winds ↗</a></nav>
  <button id="export">Download JSON ↓</button>
</div><div id="extra" hidden></div>`)
frames.querySelector('h1').insertAdjacentHTML('afterend',`<div class="run">
  <button id="quick">Run quick benchmark</button><span id="progress" role="status"></span>
</div>`)
const extra=document.querySelector('#extra')
const quick=document.querySelector('#quick')
const progress=document.querySelector('#progress')
let key
function selectSuite() {
  const hash=location.hash.slice(1)
  key=Object.hasOwn(saved,hash)?hash:'grid'
  for(const link of document.querySelectorAll('.suite a')) {
    if(link.hash==='#'+key) link.setAttribute('aria-current','page')
    else link.removeAttribute('aria-current')
  }
  frames.hidden=key!=='grid'
  extra.hidden=!frames.hidden
  quick.parentElement.hidden=['street','lod'].includes(hash)
  if(!frames.hidden) return
  const agent=key==='agents'
  const names=agent?['Color preview','Preview + scene data']:['blood3d','Three.js']
  const titles={
    instances:['Instanced rendering','Compare the full-detail color pass against Three.js InstancedMesh. Both engines render the same views. Three sampled frames per scene check the color and object IDs.'],
    math:['World transforms & bounds','Compose parent and local matrices, then compute world-space bounding boxes for unit cubes.'],
    graph:['Scene graph rendering','Render the same fixed camera and retained scene in both engines. CPU submission measures command dispatch. Synchronized time includes reading a pixel back.'],
    agents:['AI scene tasks','Each task had three independent attempts per setting. One group saw color previews. The other also received reference examples, scene inspection, validation and object ID counts.']
  }
  const [title,description]=titles[key]
  extra.innerHTML=`<h1>${title}</h1><p>${description}</p>
    <div class="summary"><span id="sample"></span>
    ${agent?'':`<label>Statistic <select aria-label="Statistic"><option value="median">Median</option><option value="p95">95th percentile</option></select></label>`}</div>
    <div class="legend"><span><i class="blood"></i>${names[0]}</span><span><i class="three"></i>${names[1]}</span></div>
    <div id="charts" aria-live="polite"></div><footer></footer>`
  const stat=extra.querySelector('select')
  if(key==='instances') stat.parentElement.insertAdjacentHTML('beforebegin',`
    <label>Scene <select id="instance-scene">
      <option value="imported">192 glTF cameras</option>
      <option value="primitives">4,096 boxes</option>
      <option value="street">128 moving cars</option>
    </select></label>`)
  const scene=extra.querySelector('#instance-scene')
  if(scene) scene.onchange=draw
  function draw() {
    const d=saved[key]
    const rows=[]
    let sample,notes
    if(key==='math') {
      for(const r of d.results) rows.push([r.count.toLocaleString('en-US')+' boxes',r.blood[stat.value+'_ms'],r.three[stat.value+'_ms'],r.iterations+' iterations per sample'])
      sample='Recorded · '+d.samples+' samples · Lower is better'
      notes=d.node+' · '+d.cpu.trim()+' · Packed 32-bit float input and output. Each time covers one batch.'
    } else if(key==='instances') {
      const run=d.scenes.find(s=>s.name===scene.value)
      const [blood,three,adaptive]=['blood3d','three','blood3d-adaptive'].map(name=>run.paths.find(p=>p.name===name))
      const gpu=blood.gpu_ms && three.gpu_ms
      for(const [metric,label] of [['submission_ms','CPU submission'],['gpu_ms','GPU'],['synchronized_ms','Synchronized']]) {
        if(blood[metric] && three[metric]) rows.push([label,blood[metric][stat.value],three[metric][stat.value]])
      }
      rows.push(['Draw calls',blood.draws,three.draws,'Final frame','count'],
        ['Triangles',blood.triangles,three.triangles,'Final frame','count'],
        ['Geometry and instance buffers',blood.bytes,three.bytes,'Allocated bytes','count'])
      sample='Recorded · '+d.width+' × '+d.height+' · '+d.samples+' frames · '+d.warmups+' warmups'
      notes='Chrome '+d.browser+' · '+d.backend+' · Three.js r'+d.revision+'. '
      if(!gpu) notes+='GPU timers unavailable. '
      notes+='Buffer totals exclude textures, framebuffers and driver memory. '
      if(adaptive) {
        const max=Math.max(...run.detail.map(sample=>sample.over10))
        notes+='The cameras use flat materials. In a separate adaptive run, distant cameras lost their small dials. Up to '+(100*max).toFixed(2)+'% of pixels differed by more than 10 levels. Download the JSON for adaptive timings.'
      }
    } else if(key==='graph') {
      for(const [metric,label] of [['submission_ms','CPU submission'],['synchronized_ms','Synchronized'],['gpu_ms','GPU']]) {
        if(d.blood3d[metric]&&d.threejs[metric]) rows.push([label,d.blood3d[metric][stat.value],d.threejs[metric][stat.value]])
      }
      sample='Recorded · '+d.config.width+' × '+d.config.height+' · '+d.samples+' frames · Lower is better'
      notes='Chromium '+d.browser+' · '+d.backend+(rows.length===2?' · GPU timers unavailable.':'')
    } else {
      const tasks={build:'Build a scene',repair:'Repair a placement',reveal:'Reveal a hidden object',frame:'Frame the subject',edit:'Edit a scene'}
      for(const [task,label] of Object.entries(tasks)) rows.push([label,d.preview.tasks[task],d.full.tasks[task]])
      sample='Recorded · '+d.preview.passes+' / '+d.preview.attempts+' passed with previews · '+d.full.passes+' / '+d.full.attempts+' with scene data'
      notes='These 30 trials cover five specific tasks. With three attempts per task, a single failure changes that task’s pass rate by a third.'
    }
    extra.querySelector('#sample').textContent=sample
    extra.querySelector('footer').textContent=notes
    extra.querySelector('#charts').innerHTML=rows.map(([label,a,b,info,unit])=>{
      const max=agent?3:Math.max(a,b,1e-9)
      const hint=agent?'Passed out of 3':info||'Milliseconds'
      return `<section><div class="title"><strong>${label}</strong><small>${hint}</small></div>
        ${[a,b].map((v,i)=>{
          const value=agent?v+' / 3':unit==='count'?v.toLocaleString('en-US'):v.toFixed(key==='math'?5:3)+' ms'
          return `<div class="row" aria-label="${names[i]} ${value}"><div class="track"><div class="bar ${i?'three':'blood'}" style="width:${100*v/max}%"></div></div><code>${value}</code></div>`
        }).join('')}</section>`
    }).join('')
  }
  if(key==='graph') graphFrames()
  if(stat) stat.onchange=draw
  draw()
}
// The pixel checks are a separate run from the saved timings.
function graphFrames() {
  extra.querySelector('footer').insertAdjacentHTML('beforebegin', `
    <section id="fixtures">
      <div class="title"><strong>Compare rendered pixels</strong>
        <a download>Conformance JSON ↓</a></div>
      <div class="filters">
        <label>Pose <select><option value="revealed">Revealed</option><option value="occluded">Occluded</option></select></label>
        <label>Pass <select><option value="shaded">Shaded</option><option value="ids">Object IDs</option></select></label>
      </div>
      <div class="frames"></div>
    </section>`)
  const fixtures=document.querySelector('#fixtures')
  const [pose,pass]=fixtures.querySelectorAll('select')
  const root=new URL('./showcase/graph/',import.meta.url)
  fixtures.querySelector('a').href=new URL('results.json',root)
  const show=()=>{
    fixtures.querySelector('.frames').replaceChildren()
    for(const [engine,label] of [['blood','blood3d'],['three','Three.js'],['error','Difference']]) {
      const figure=document.createElement('figure')
      const caption=document.createElement('figcaption')
      caption.textContent=label
      const img=new Image()
      img.alt=label+' · '+pose.value+' · '+pass.value
      img.src=new URL(pose.value+'-'+pass.value+'-'+engine+'.png',root)
      figure.append(img,caption)
      fixtures.querySelector('.frames').append(figure)
    }
  }
  fixtures.onchange=show
  show()
}

quick.onclick=async()=>{
  quick.disabled=true
  progress.textContent='Preparing WebGL · 4 warmups and 12 measured frames per scene'
  try {
    const {benchmark}=await import('./compare.js')
    const result=await benchmark(0,{quick:true,progress:f=>{
      progress.textContent='Rendering four scenes · '+Math.round(f*100)+'%'
    }})
    const previous=reports.findIndex(r=>r.quick)
    if(previous!==-1) reports.splice(previous,1)
    reports.unshift({...result,workload:'grid',quick:true,runs:1,label:'This browser · quick'})
    selectWorkload()
    progress.textContent='Quick run complete · 12 frames per scene. Use longer runs for performance claims.'
  } catch(error) {
    progress.textContent='Benchmark stopped. '+error.message
  } finally {quick.disabled=false}
}
document.querySelector('#export').onclick=()=>{
  const result=saved[key]??data[document.querySelector('#backend').value]
  const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}))
  const anchor=document.createElement('a')
  anchor.download='blood3d-'+(key==='grid'?result.workload:key)+'.json'
  anchor.href=url
  anchor.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
window.addEventListener('hashchange',selectSuite)
selectSuite()
