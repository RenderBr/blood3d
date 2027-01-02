import { setup } from './main.js'
import { preferredEngine, selectEngine } from '../engines.js'

const $=id=>document.getElementById(id)
const status=$('status')
const switches=[...document.querySelectorAll('button[data-engine]')]
let active=0, playing=false, result, raf
const controls=[...switches,$('detail'),$('cinema'),$('play'),$('track'),$('reset'),$('save'),$('run')]
const lock=busy=>{for(const control of controls) control.disabled=busy}
function download(name,url) {
  const a=document.createElement('a')
  a.download=name
  a.href=url
  a.click()
}
function show(data,label){
  result=data
  const metrics=[['submission_ms','median'],['gpu_ms','median'],['synchronized_ms','median'],['synchronized_ms','p95']]
  document.querySelectorAll('tbody tr').forEach((row,i)=>{
    const [key,field]=metrics[i]
    for(const [j,engine] of ['blood','three'].entries()) row.cells[j+1].textContent=data[engine][key]?.[field].toFixed(3)??'—'
  })
  const max=Math.max(...data.comparisons.map(c=>c.max))
  status.textContent=label+' · '+data.comparisons.length+' views · max RGB difference '+max+'/255'
  $('export').disabled=false
}
function fail(err) {
  status.textContent=err.message
  if($('loading')) $('loading').textContent='Unable to load WebGL2'
  console.error(err)
}
async function init(){
  const query=new URLSearchParams(location.search)
  let menuTimer
  function reveal(){
    clearTimeout(menuTimer)
    $('leave').classList.remove('fade')
    if(document.body.classList.contains('cinema'))menuTimer=setTimeout(()=>$('leave').classList.add('fade'),2600)
  }
  function cinema(on){
    document.body.classList.toggle('cinema',on)
    $('leave').hidden=!on
    reveal()
  }
  $('leave').onclick=()=>cinema(false)
  $('cinema').onclick=()=>cinema(true)
  window.addEventListener('keydown',e=>{if(e.key==='Escape')cinema(false)})
  window.addEventListener('pointermove',reveal)
  window.addEventListener('pointerdown',reveal)
  cinema(query.has('cinema'))
  const adaptive=query.get('detail')!=='full'
  const storageKey=adaptive?'blood-web3d.street.adaptive.canopy':'blood-web3d.street.full.canopy'
  const app=await setup(768,1024,false,adaptive)
  const charts=document.querySelector('.bottom a')
  if(adaptive)charts.hash='lod'
  $('detail').value=adaptive?'adaptive':'full'
  $('detail').onchange=()=>{
    const url=new URL(location.href)
    url.searchParams.set('detail',$('detail').value)
    url.searchParams.set('time',$('track').value)
    if(!playing)url.searchParams.set('pause','')
    else url.searchParams.delete('pause')
    location.replace(url)
  }
  $('draw-label').textContent='Total ranges'
  $('method').textContent=adaptive?'Both renderers cull geometry and reduce distant leaf detail. Counts include the blood3d depth pass.':'At full detail blood3d skips offscreen geometry and draws a depth pass. Three.js draws the entire batch.'
  $('frame').replaceChildren(...app.canvases)
  $('vehicles').textContent=app.info.vehicles.toLocaleString('en-US')
  $('device').textContent=app.info.backend
  $('software').hidden=!/swiftshader|llvmpipe|software/i.test(app.info.backend)
  const track=$('track')
  track.max=app.info.duration
  track.value=Number(query.get('time'))||0
  function current(){
    const seconds=Number(track.value)
    $('elapsed').textContent=Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
    return app.frame(seconds)
  }
  function render(){
    const engine=app.engines[active]
    if (engine.draw(current())===false) return
    $('triangles').textContent=(engine.stats.triangles+(engine.stats.depthTriangles??0)).toLocaleString('en-US')
    $('draws').textContent=engine.stats.calls+(engine.stats.depthCalls??0)
  }
  function select(i){
    active=i
    selectEngine(switches[i].dataset.engine)
    app.canvases.forEach((canvas,k)=>{canvas.hidden=k!==i})
    render()
  }
  function pause(){
    cancelAnimationFrame(raf)
    playing=false
    $('play').textContent='▶'
    $('play').setAttribute('aria-label','Play camera track')
    $('play').title='Play camera track'
  }
  function toggle(){
    if(playing)return pause()
    playing=true
    $('play').textContent='Ⅱ'
    $('play').setAttribute('aria-label','Pause camera track')
    $('play').title='Pause camera track'
    let last=performance.now(),time=Number(track.value)
    // Use elapsed time on fast machines. Bound the skip after tab suspension.
    const limit=$('software').hidden?.15:.25
    const step=now=>{
      time=(time+Math.max(0,Math.min(limit,(now-last)*.001)))%app.info.duration
      last=now
      track.value=time
      render()
      raf=requestAnimationFrame(step)
    }
    raf=requestAnimationFrame(step)
  }
  $('play').onclick=toggle
  $('reset').onclick=()=>{pause();$('track').value=0;render()}
  $('track').oninput=()=>{pause();render()}
  switches.forEach((button,i)=>button.onclick=()=>select(i))
  $('save').onclick=()=>{
    render()
    download((active?'three':'blood')+'-street.png',app.canvases[active].toDataURL())
  }
  $('export').onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}))
    download('street-benchmark.json',url)
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  $('run').onclick=async()=>{
    const resume=playing
    pause()
    lock(true)
    $('export').disabled=true
    status.textContent='Checking images and geometry…'
    $('run').textContent='Running…'
    try{
      await new Promise(resolve=>setTimeout(resolve,40))
      const data=await app.run({},p=>{
        $('run').textContent='Running · '+Math.round(p*100)+'%'
        status.textContent='Alternating renderers on the same camera track'
      })
      show(data,'This browser')
      $('device').textContent=app.info.backend
      try { sessionStorage.setItem(storageKey,JSON.stringify(data)) } catch {}
    }catch(err){fail(err)}
    finally{
      $('run').textContent='Run benchmark'
      lock(false)
      render()
      if(resume)toggle()
    }
  }
  select(preferredEngine()==='three'?1:0)
  lock(true)
  status.textContent='Ready to compare both renderers'
  let session
  try { session=JSON.parse(sessionStorage.getItem(storageKey)) } catch {}
  const saved=session || await fetch(adaptive?'/blood3d/street/lod-run.json':'/blood3d/street/last-run.json')
    .then(r=>r.ok && r.status!==204?r.json():null).catch(()=>null)
  const compatible = saved?.info && (adaptive || !!saved.info.fullVisibility===app.info.fullVisibility) &&
    saved.info.depthPrepass?.radius===app.info.depthPrepass?.radius &&
    saved.info.depthPrepass?.minArea===app.info.depthPrepass?.minArea && saved.info.shadowFormat===app.info.shadowFormat &&
    saved.info.vertexPacking?.outputBytes===app.info.vertexPacking?.outputBytes
  if(compatible && saved.info.strategy===app.info.strategy && saved.info.draws===app.info.draws && saved.info.triangles===app.info.triangles && saved.info.width===app.info.width && saved.info.height===app.info.height){
    show(saved,session?'This browser':'Saved run · Chrome '+saved.browser.split('.')[0])
    if(!session) $('device').textContent='Saved run — '+saved.info.backend+' · Current — '+app.info.backend
  }
  lock(false)
  if(!query.has('pause'))toggle()
  document.body.dataset.ready='true'
  let resumeOnReturn=false
  window.addEventListener('pagehide',e=>{
    resumeOnReturn=playing
    pause()
    if(!e.persisted) app.close()
  })
  window.addEventListener('pageshow',e=>{if(e.persisted && resumeOnReturn && !playing)toggle()})
}
init().catch(fail)
