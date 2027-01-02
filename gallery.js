const main = document.querySelector('main')
const params = new URLSearchParams(location.search)
const {path} = window.bloodSite
const icons = {
  arrow:'M6 18 18 6M6 6h12v12', next:'m9 6 6 6-6 6', prev:'m15 6-6 6 6 6',
  chart:'M4 20v-7m7 7V4m7 16V9', search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  play:'M6 4v16l14-8Z', expand:'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'
}
const icon = name => `<svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" fill="${name==='play'?'currentColor':'none'}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`
const demos = [
  ['layers','Harbor lines','Interaction','Toggle labels and export a vector overlay of the harbor.'],
  ['xr','Lunar outpost','Interaction','Watch a stereo replay or enter an immersive session on a compatible device.'],
  ['audio','Orbital chimes','Interaction','Start playback and hear the chimes travel through space as they orbit.'],
  ['island','Coral Key','Scenes','Watch the tide wash around a palm-covered sandbar built from seeded Blood assets.'],
  ['nodes','Chromatic tide','Rendering','Adjust a procedural material built from typed shader nodes and watch the color field evolve.'],
  ['backends','Crystal relay','Rendering','Orbit the sculpture and switch between WebGPU and WebGL2 on your device.'],
  ['rigs','Pocket puppet','Interaction','Watch two animation clips blend as a glTF puppet moves and changes expression.'],
  ['instances','Camera carousel','Assets','Pick a camera and switch detail levels across a collection of instanced glTF models.'],
  ['post','Neon garden','Rendering','Explore a sequence of screen-space effects applied to a luminous garden.'],
  ['animation','Kinetic study','Interaction','Follow the camera and moving objects through a sequence of blended animation clips.'],
  ['product','Camera studio','Assets','Turn the camera, pick a part and try different finishes under studio lighting.'],
  ['shaders','Tidal pearl','Rendering','Watch a custom shader displace a shimmering sphere and inspect its silhouette.'],
  ['gltf','Vintage camera','Assets','Orbit a glTF camera and inspect its textured body, lens and metal trim.'],
  ['passes','Sunset portal','Rendering','Explore a landscape drawn to a texture, then composited in a second render pass.'],
  ['textures','Glazed ceramic','Materials','Inspect the repeating tile pattern and the surface relief from a normal map.'],
  ['lighting','Copper knot','Rendering','Orbit a sculpture lit by a warm spotlight and a cool rim light. Inspect the shadow on its plinth.'],
  ['materials','Material studio','Materials','Compare roughness and metalness across the copper samples. Inspect clearcoat, anisotropy, thin film and glass on the bottom row.'],
  ['procedural','Trefoil knot','Geometry','Follow a tube swept along a looping 3D curve.'],
  ['beach','Trade Winds','Scenes','Watch the tide roll in on a tropical beach. Compare the same surf and swaying palms in blood3d and Three.js.'],
  ['street','Golden Hour','Scenes','Follow a 96-second camera track through a moving city and switch between blood3d and Three.js.'],
  ['controls','Object controls','Interaction','Select a mesh and use the transform controls to move it.'],
  ['drawing','Star chart','Geometry','Explore points, line loops and screen-sized strokes in a single star map.'],
  ['viewer','Scene viewer','Scenes','Switch scenes, inspect object IDs and save renders with either engine.'],
  ['text','Extruded type','Geometry','Inspect the curves, holes and depth of custom 3D lettering.'],
  ['assets','Mesh loading','Assets','Compare an embedded mesh with the same asset fetched as JSON.'],
  ['interactive','Motion & input','Interaction','Tap the moving box or press Space inside the scene to reverse its direction.'],
  ['depth','Depth test','Rendering','Toggle depth testing and reverse the draw order on both renderers.'],
  ['custom-geometry','Custom geometry','Geometry','Explore a mesh built from an explicit list of vertices.'],
  ['starter','Starter scene','Scenes','Orbit the first scene in the Blood browser quickstart.']
].map(([key,title,category,tip]) => {
  const native = ['viewer','street','depth','beach'].includes(key)
  return {key,title,category,tip,href:native?path(key):'?demo='+key,native}
})
const find = key => demos.find(item=>item.key===key)
const groups = ['All','Scenes','Geometry','Materials','Interaction','Rendering','Assets']
const comparisons = [
  ['gltf','glTF camera'],['product','Camera studio'],['texture','Texture mapping'],['procedural','Procedural geometry'],
  ['lod','Golden Hour LOD','lod.html'],['parity','API coverage','parity.html']
]
function gallery() {
  const featured = ['street','passes','gltf','beach'].map(find)
  main.innerHTML = `<section class="hero" aria-label="Featured demos">
    <div id="feature" aria-live="polite"></div>
    <div class="pager"><span id="position"></span>
      <button aria-label="Previous feature">${icon('prev')}</button><button aria-label="Next feature">${icon('next')}</button>
    </div>
  </section>
  <div class="heading">
    <h2>Interactive demos <span id="count" aria-live="polite"></span></h2>
    <label>${icon('search')}<input type="search" placeholder="Search demos" aria-label="Search demos"></label>
  </div>
  <div class="tabs" role="group" aria-label="Filter by category">${groups.map(g=>`<button>${g}</button>`).join('')}</div>
  <div class="cards"></div>
  <div id="empty" hidden>No demos match these filters. <button>Clear filters</button></div>`
  let slide=0
  function feature(delta) {
    slide=(slide+delta+featured.length)%featured.length
    const {key,href,title,tip}=featured[slide]
    const compare=key==='gltf'
    document.querySelector('#feature').innerHTML=`
      <img src="media/${key}.jpg" class="${key}" fetchpriority="high" alt="">
      <div class="caption">
        <div class="eyebrow">Featured demo</div><h1>${title}</h1><p>${tip}</p>
        <div class="actions">
          <a class="primary" href="${href}">${icon('play')}Play demo</a>
          <a href="${compare?'?compare=gltf':key==='beach'?href+'#benchmark':path('benchmarks')+(key==='street'?'#lod':'')}">${icon('chart')}${compare?'Compare':'Benchmarks'}</a>
        </div>
      </div>`
    document.querySelector('#position').textContent='0'+(slide+1)+' / 0'+featured.length
  }
  feature(0)
  document.querySelectorAll('.pager button').forEach((b,i)=>b.onclick=()=>feature(i?1:-1))
  const input=document.querySelector('input')
  const buttons=document.querySelectorAll('.tabs button')
  const cards=document.querySelector('.cards')
  input.value=params.get('q')||''
  let category=groups.includes(params.get('category'))?params.get('category'):'All'
  function filter() {
    const query=input.value.trim().toLowerCase()
    const matches=demos.filter(d=>(category==='All'||category===d.category) &&
      [d.key,d.title,d.category,d.tip].join(' ').toLowerCase().includes(query))
    cards.innerHTML=matches.map(({key,href,title,category})=>`
      <a class="card" href="${href}"><div><img src="media/${key}.jpg" alt=""></div>
        <span><strong>${title}</strong><small>${category}</small></span>${icon('arrow')}</a>`).join('')
    buttons.forEach(b=>b.setAttribute('aria-pressed',b.textContent===category))
    document.querySelector('#count').textContent=matches.length
    document.querySelector('#empty').hidden=!!matches.length
    const url=new URL(location.href)
    for(const [k,v] of [['q',input.value],['category',category==='All'?'':category]]) {
      if(v) url.searchParams.set(k,v)
      else url.searchParams.delete(k)
    }
    history.replaceState(null,'',url)
  }
  buttons.forEach(b=>b.onclick=()=>{category=b.textContent;filter()})
  input.oninput=filter
  document.querySelector('#empty button').onclick=()=>{input.value='';category='All';filter()}
  filter()
}

function showFrame(title,file,tools='') {
  document.title=title+' · blood3d'
  main.insertAdjacentHTML('beforeend',`<div class="frameTools">${tools}
    <a href="showcase/${file}" target="_blank" rel="noopener">Open separately ${icon('arrow')}</a>
    <button id="expand" aria-label="Fullscreen">${icon('expand')}</button></div>
    <iframe title="${title}" allowfullscreen ${file==='xr.html'?'allow="xr-spatial-tracking"':''} src="showcase/${file}"></iframe>`)
  const frame=document.querySelector('iframe')
  const expand=document.querySelector('#expand')
  expand.hidden=!document.fullscreenEnabled
  expand.onclick=()=>frame.requestFullscreen()
}

function detail(item) {
  const index=demos.indexOf(item)
  const adjacent=offset=>demos[(index+offset+demos.length)%demos.length]
  const {key,title,tip}=item
  const hosted=key==='assets'&&params.has('hosted')
  const comparison=key==='textures'?'texture':key
  main.innerHTML=`<div class="step"><a href="./">${icon('prev')} All demos</a>
    <a href="${adjacent(-1).href}" aria-label="Previous demo">${icon('prev')}</a>
    <a href="${adjacent(1).href}">Next demo ${icon('next')}</a></div>
    <h2>${title}</h2><p>${tip}</p>`
  let tools=''
  if(key==='instances') tools=`<a href="${path('benchmarks')}#instances">View instance benchmarks</a>`
  if(key==='assets') tools=`<a href="?demo=assets${hosted?'':'&hosted'}">Use ${hosted?'embedded':'hosted'} mesh</a>`
  if(comparisons.some(([name])=>name===comparison)) tools+=`<a href="?compare=${comparison}">Compare with Three.js</a>`
  showFrame(title,hosted?'hosted.html':key+'.html',tools+`<a download href="showcase/${key}.html">${icon('download')} Save standalone HTML</a>`)
}

function compare(key) {
  const [selected,title,file]=comparisons.find(([k])=>k===key)||comparisons[0]
  main.innerHTML=`<h2>Comparisons</h2><nav class="tabs" aria-label="Comparison">${comparisons.map(([k,label])=>
    `<a href="?compare=${k}" ${k===selected?'aria-current="page"':''}>${label}</a>`).join('')}</nav>`
  showFrame(title,file||selected+'-comparison/index.html',file?'':`<a href="?demo=${selected==='texture'?'textures':selected}">Play demo</a>
    <a href="showcase/${selected}-comparison/results.json" download>Download JSON</a>`)
}
const demo=find(params.get('demo'))
if(params.has('compare')) compare(params.get('compare'))
else if(demo && !demo.native) detail(demo)
else gallery()
