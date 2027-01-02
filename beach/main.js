import {loadWorld,makeRenderer,rgb} from '../world.js'
import {bindEngines} from '../engines.js'
import {buildCoast} from './mesh.js'
import {createSurface} from './surface.js'

const $=selector=>document.querySelector(selector)
const stage=$('#stage'), status=$('#status'), clock=$('#clock'), play=$('#play')
const fail=e=>{status.textContent=e.message;console.error(e)}
const params=new URLSearchParams(location.search)
const width=1280,height=720
const draws=[{shape:'coast',color:rgb(0xffffff),idColor:rgb(1),unlit:false,
  matrix:new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])}]

async function start(){
  const world=await loadWorld(new URL('world.wasm',import.meta.url))
  const {geometry,shadow}=buildCoast(world.scene)
  world.surface=await createSurface(shadow)
  world.geometry=geometry
  const canvas=$('canvas')
  canvas.width=1920
  canvas.height=1080
  const blood=makeRenderer(canvas,world,draws)
  let active=blood, three, busy=false, prev=0, seconds=0
  let paused=params.has('pause')||params.has('benchmark')
  function frame(t){
    const c=world.camera(width/height,[.009*Math.sin(t*.137),.0023*Math.sin(.32*t),1+.008*Math.sin(.16*t)])
    c.flow=new Float32Array([t,.148*Math.sin(t*2*Math.PI/90)])
    return c
  }
  function paint(){
    const c=frame(seconds)
    active.draw(c)
    const phase=seconds===90?90:seconds%90
    clock.value=phase
    $('time').textContent=Math.floor(phase/60)+':'+String(Math.floor(phase%60)).padStart(2,'0')
    $('#tide').textContent=(phase<22.5||phase>67.5?'Rising':'Falling')+' tide · '+Math.round(c.flow[1]*100)+' cm'
    play.textContent=paused?'Play':'Pause'
  }
  function tick(now){
    if(!paused && !busy && prev){
      seconds+=Math.min(.1,(now-prev)/1000)
      paint()
    }
    prev=now
    requestAnimationFrame(tick)
  }
  function seek(t){seconds=t;paint()}
  play.onclick=()=>{paused=!paused;paint()}
  clock.oninput=()=>seek(Number(clock.value))
  $('#reset').onclick=()=>seek(0)
  $('#full').hidden=!document.fullscreenEnabled
  $('#full').onclick=()=>stage.requestFullscreen().catch(fail)
  bindEngines(api=>{
    if(api && !three){
      const other=document.createElement('canvas')
      other.width=canvas.width
      other.height=canvas.height
      other.setAttribute('aria-label',canvas.getAttribute('aria-label'))
      three=api.reference(other,world,draws)
    }
    active=api?three:blood
    stage.replaceChildren(active.gl.canvas)
    paint()
  },fail)
  $('#details').textContent=blood.stats.triangles.toLocaleString('en-US')+' triangles · 90-second tide cycle'
  paint()
  requestAnimationFrame(tick)
  async function benchmark(quick=false){
    if(busy) throw Error('Benchmark already running')
    busy=true
    $('#run').disabled=true
    $('table').hidden=$('#download').hidden=true
    status.textContent='Checking both renderers at low and high tide…'
    let paths
    try {
      const {renderPaths,measure}=await import('../compare.js')
      paths=renderPaths(world,draws,width,height,false)
      const checks=[0,22.5,45,67.5].map(t=>paths.check(frame(t)).checks.three)
      if(checks.some(c=>c.max>2)) throw Error('Coast image mismatch '+JSON.stringify(checks))
      const samples=quick?8:60, warmups=quick?4:16
      const frames=Array.from({length:samples},(_,i)=>frame(i*90/samples))
      const [blood3d,threejs]=await measure(paths.engines,frames,warmups,0,f=>{
        status.textContent='Measuring both engines · '+Math.round(f*100)+'%'
      })
      const report={name:'Trade Winds',width,height,samples,warmups,checks,...paths.info,blood3d,threejs}
      const ms=value=>value?.toFixed(3)??'Unavailable'
      $('tbody').innerHTML=[['CPU submission','submission_ms'],['GPU time','gpu_ms'],
        ['Synchronized median','synchronized_ms'],['Synchronized p95','synchronized_ms','p95']]
        .map(([label,key,stat='median'])=>'<tr><th>'+label+'</th><td>'+ms(blood3d[key]?.[stat])+'</td><td>'+ms(threejs[key]?.[stat])+'</td></tr>').join('')
      const download=$('#download')
      if(download.href) URL.revokeObjectURL(download.href)
      download.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
      download.hidden=$('table').hidden=false
      status.textContent=samples+' frames per engine · 1280 × 720 · Maximum color difference '+Math.max(...checks.map(c=>c.max))+'/255 · Lower is better'
      return report
    }finally{
      paths?.engines.forEach(e=>{
        e.dispose()
        e.gl.getExtension('WEBGL_lose_context')?.loseContext()
      })
      busy=false
      $('#run').disabled=false
    }
  }
  $('#run').disabled=false
  $('#run').onclick=()=>{benchmark().catch(fail);$('#benchmark').scrollIntoView({behavior:'smooth'})}
  if(params.has('benchmark')) window.beach={benchmark,seek}
  document.body.dataset.frame='ready'
}
start().catch(fail)
