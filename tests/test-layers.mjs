import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {serve} from '../tools/server.mjs'

const path=file=>resolve('out/layers-test',file)
const read=file=>readFileSync(file,'utf8')
function build(){
  mkdirSync(path('gallery'),{recursive:true})
  cpSync('src',path('blood3d/src'),{recursive:true})
  cpSync('package.lock',path('package.lock'))
  cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
  cpSync('examples/browser/layers/main.blood',path('gallery/main.blood'))
  const manifest=read('package.blood'),pin=manifest.match(/toolchain: "[^"]+"/)[0]
  writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
  // A second, minimal scene makes the actual ID-buffer test independent of
  // the gallery's design and its deliberately floating labels.
  mkdirSync(path('hits'),{recursive:true})
  writeFileSync(path('hits/package.blood'),read(path('gallery/package.blood')).replaceAll('gallery','hits'))
  writeFileSync(path('hits/main.blood'),`
namespace hits

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let a = blood3d.Node { id:"front", shape:.Box }
    a.position.y = 1.0
    a.position.z = 1.5
    let b = blood3d.Node { id:"back", shape:.Box }
    b.position.y = 1.0
    let scene = blood3d.Scene { nodes:[move a,move b] }
    let plan = blood3d.LayerPlan { tags:[
        blood3d.LayerTag { id:"a", node:"front", text:"Front", require_hit:true },
        blood3d.LayerTag { id:"b", node:"back", text:"</script><img>", require_hit:true }
    ] }
    std.sys.write_text("scene.html",blood3d.layers_html(move scene,plan)?)?
}
`)
  writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery","hits"] }')
  for(const member of ['gallery','hits'])execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
    cwd:path(member),windowsHide:true,stdio:'inherit'
  })
}

build()
const offlineCheck=async browser=>{
  const offline=await browser.newPage({offline:true,viewport:{width:768,height:512}})
  const errors=[]
  offline.on('pageerror',e=>errors.push(e.message))
  offline.on('request',r=>{if(!r.url().startsWith('file:'))errors.push(r.url())})
  await offline.goto(pathToFileURL(path('gallery/scene.html')).href)
  await offline.waitForSelector('body[data-frame]')
  assert.equal(await offline.getAttribute('body','data-frame'),'ready',await offline.textContent('output'))
  await offline.screenshot({path:path('preview.jpg'),quality:92})
  const ship=offline.locator('[data-layer="vessel"]')
  const svg=()=>offline.evaluate(()=>window.blood3dLayers.exportSVG())
  const initial=await svg()
  assert(initial.includes('Freighter')&&initial.includes('<path'))
  await ship.click()
  assert.match(await offline.innerText('output'),/East Point/)
  await offline.keyboard.press('Escape')
  assert(await offline.isHidden('output'))
  await ship.press('Enter')
  assert.equal(await ship.getAttribute('aria-pressed'),'true')
  await offline.press('canvas','ArrowRight')
  assert.notEqual(await svg(),initial)
  await offline.click('#reset')
  assert.equal(await svg(),initial)
  await offline.click('#labels')
  assert(!(await svg()).includes('Freighter'))
  await offline.click('#paths')
  assert(!(await svg()).includes('<path'))
  await offline.click('#labels')
  await offline.click('#paths')
  assert.equal(await svg(),initial)
  await offline.setViewportSize({width:390,height:844})
  await offline.waitForFunction(()=>document.querySelector('svg').getAttribute('width')==='390')
  await offline.screenshot({path:path('mobile.jpg')})
  assert(await offline.evaluate(()=>document.body.scrollWidth<=innerWidth))
  await ship.click()
  await offline.evaluate(()=>{window.blood3dLayers.dispose();window.blood3dLayers.dispose()})
  await offline.click('#labels')
  assert.equal(await offline.locator('.blood-layers').count(),0)
  await offline.goto(pathToFileURL(path('hits/scene.html')).href)
  await offline.waitForSelector('body[data-frame]')
  assert.equal(await offline.getAttribute('body','data-frame'),'ready',await offline.textContent('output'))
  assert(await offline.isVisible('[data-layer="a"]'))
  assert(await offline.isHidden('[data-layer="b"]'))
  for(let i=0;i<8;i++)await offline.press('canvas','ArrowRight')
  assert(await offline.isVisible('[data-layer="b"]'))
  assert.equal(await offline.innerText('[data-layer="b"]'),'</script><img>')
  assert.equal(await offline.locator('img').count(),0)
  assert.deepEqual(errors,[])
  await offline.close()
}

// The r188 add-ons are test oracles only. The exported viewer never imports Three.
async function compare(){
  const THREE=await import('three')
  const {CSS2DObject,CSS2DRenderer}=await import('/CSS2DRenderer.js')
  const {CSS3DObject,CSS3DSprite,CSS3DRenderer}=await import('/CSS3DRenderer.js')
  const {SVGRenderer,SVGObject}=await import('/SVGRenderer.js')
  const {createLayers}=await import('/layers.js')
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  check(THREE.REVISION==='188','Update the reference expectations before changing Three')
  const host=document.createElement('main')
  host.style.cssText='position:absolute;inset:0'
  const ref2=new CSS2DRenderer(),ref3=new CSS3DRenderer(),vector=new SVGRenderer()
  document.body.append(host,ref2.domElement,ref3.domElement)
  for(const el of [ref2.domElement,ref3.domElement])el.style.cssText+=';position:absolute;top:0;left:0;pointer-events:none'
  const scene=new THREE.Scene(),group=new THREE.Group(),camera=new THREE.PerspectiveCamera(52,1,.1,20)
  scene.add(group)
  group.rotation.set(.05,.42,.14)
  group.position.set(.13,.08,-.2)
  group.scale.set(1.2,.88,1)
  const tags=[
    {id:'name',node:'root',mode:'screen',offset:{x:-1,y:.3},text:'Name',detail:'Click'},
    {id:'panel',node:'root',mode:'surface',offset:{x:0,y:-.5},text:'Panel',detail:'Show'},
    {id:'icon',node:'root',mode:'sprite',offset:{x:1,y:.3},text:'Icon',detail:'Select'},
    {id:'rear',node:'root',mode:'screen',offset:{x:-1,y:.3},text:'Rear',detail:'Click',order:-1}
  ]
  const points=[{x:-.61,y:.8,z:-.3},{x:.62,y:.8,z:.3}]
  const paths=[{id:'line',node:'root',points}]
  const actions=[]
  const overlay=createLayers({host,plan:{tags,paths},onActivate:tag=>actions.push(tag.id)})
  const lookup=id=>host.querySelector('[data-layer="'+id+'"]')
  const pairs=tags.map(t=>{
    const e=document.createElement('button')
    e.dataset.layer=t.id
    e.textContent=t.text
    const item=t.mode==='sprite'?new CSS3DSprite(e):t.mode==='surface'?new CSS3DObject(e):new CSS2DObject(e)
    item.position.set(t.offset.x,t.offset.y,0)
    item.renderOrder=t.order||0
    if(t.mode!=='screen')item.scale.setScalar(.01)
    group.add(item)
    for(const button of [e,lookup(t.id)])button.style.cssText+=';width:68px;height:30px;box-sizing:border-box;margin:0;pointer-events:auto'
    return [e,lookup(t.id)]
  })
  const marker=new SVGObject(document.createElementNS('http://www.w3.org/2000/svg','g'))
  marker.position.set(-1,.3,0)
  group.add(marker)
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map(p=>new THREE.Vector3(p.x,p.y,p.z))),new THREE.LineBasicMaterial()))
  let maxError=0
  function near(a,b,reason){
    const error=Math.abs(a-b)
    check(error<.02,reason+' pixel error '+error+' ('+a+' vs '+b+')')
    maxError=Math.max(maxError,error)
  }
  function values(s){return s.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g).map(Number)}
  let frame,objects
  const targets=[]
  for(const [w,h,x,y] of [[640,420,0,0],[512,370,.8,1.3],[720,490,-1.15,-.65]]){
    host.style.width=w+'px';host.style.height=h+'px'
    camera.aspect=w/h
    camera.position.set(x,y,5)
    camera.lookAt(0,0,0)
    camera.updateProjectionMatrix()
    for(const renderer of [ref2,ref3,vector]){
      renderer.setSize(w,h)
      renderer.render(scene,camera)
    }
    frame={view:camera.matrixWorldInverse.elements,projection:camera.projectionMatrix.elements}
    objects=[{id:'root',world:group.matrixWorld.elements}]
    const positions=overlay.render(frame,objects)
    check(positions.length===4,'visible label count')
    for(const [e,button] of pairs){
      const ref=e.getBoundingClientRect(),actual=button.getBoundingClientRect()
      for(const key of ['x','y','width','height'])near(ref[key],actual[key],e.dataset.layer+' '+key)
      const cx=ref.x+ref.width/2,cy=ref.y+ref.height/2
      const expected=document.elementFromPoint(cx,cy).dataset.layer
      ref2.domElement.style.display=ref3.domElement.style.display='none'
      const target=document.elementFromPoint(cx,cy)
      check(expected&&target.dataset.layer===expected,'event target mismatch '+expected+' vs '+target.dataset.layer)
      target.click()
      check(actions.at(-1)===expected,'wrong action callback')
      targets.push(expected)
      ref2.domElement.style.display=ref3.domElement.style.display=''
    }
    const [mx,my]=values(marker.node.getAttribute('transform'))
    const name=positions.find(t=>t.id==='name')
    near(mx+w/2,name.x,'SVGObject x');near(my+h/2,name.y,'SVGObject y')
    const ref=values(vector.domElement.querySelector('path').getAttribute('d'))
    const actual=values(lookup('line').getAttribute('d'))
    check(ref.length===4&&actual.length===4,'SVG endpoints')
    ref.forEach((n,i)=>near(n+(i%2?h:w)/2,actual[i],'path '+i))
  }
  const prior=actions.length,oldButton=lookup('name')
  overlay.dispose();overlay.dispose()
  oldButton.click()
  check(!host.childElementCount&&actions.length===prior,'leaked node or click listener')
  ref2.domElement.remove();ref3.domElement.remove()

  const payload='</script><img src=x onerror="throw 1">&'
  const trusted=document.createElement('input')
  trusted.setAttribute('aria-label','Custom field')
  let hit=false,bubbled=false
  host.addEventListener('click',()=>bubbled=true)
  const edges=createLayers({host,plan:{
    tags:[
      {id:'unsafe',text:payload,node:'root'},
      {id:'occluded',text:'Hit',node:'root',require_hit:true},
      {id:'behind',text:'Back',node:'root',offset:{z:10}},
      {id:'custom',text:'Input',node:'root',offset:{x:.7}}
    ],paths:[{id:'edge',node:'root',points:[{x:-100},{x:100}]}]
  },hitTest:()=>hit,trustedContent:t=>t.id==='custom'?trusted:null})
  camera.position.set(0,0,4)
  camera.lookAt(0,0,0)
  camera.updateMatrixWorld()
  const identity=[{id:'root',world:new THREE.Matrix4().elements}]
  edges.render(frame,identity)
  check(lookup('behind').hidden&&lookup('occluded').hidden,'clipping or occlusion')
  const [ax,,bx]=values(lookup('edge').getAttribute('d'))
  near(ax,0,'left clip');near(bx,host.clientWidth,'right clip')
  hit=true
  edges.render(frame,identity)
  check(!lookup('occluded').hidden,'failed to restore visible tag')
  trusted.click()
  check(!bubbled&&lookup('custom').contains(trusted),'custom event routing')
  const doc=new DOMParser().parseFromString(edges.toSVG(),'image/svg+xml')
  check(!host.querySelector('img')&&!doc.querySelector('img,script,input,parsererror')&&Array.from(doc.querySelectorAll('text')).some(t=>t.textContent===payload),'inert text')
  edges.dispose()
  check(!trusted.isConnected,'leaked trusted DOM')
  return {dpr:devicePixelRatio,maxError,targets,three:THREE.REVISION}
}

const {server,url}=await serve()
const chrome=process.argv.includes('--chrome')
let browser
try{
  browser=await chromium.launch(chrome?{channel:'chrome'}:{})
  const report=[]
  for(const deviceScaleFactor of [1,2]){
    const page=await browser.newPage({deviceScaleFactor})
    await page.route(url,r=>r.fulfill({body:'<!doctype html><script type="importmap">{"imports":{"three":"/three.module.js"}}</script>',contentType:'text/html'}))
    for(const file of ['CSS2DRenderer.js','CSS3DRenderer.js','SVGRenderer.js','Projector.js']){
      await page.route(new URL(file,url).href,r=>r.fulfill({path:'node_modules/three/examples/jsm/renderers/'+file,contentType:'text/javascript'}))
    }
    await page.goto(url)
    report.push(await page.evaluate(compare))
    await page.close()
  }
  await offlineCheck(browser)
  writeFileSync(path(chrome?'chrome.json':'chromium.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Offline scene, CSS2D, CSS3D, SVG and interaction passed',report)
}finally{await browser?.close();server.close()}
