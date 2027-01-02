// All presentation coordinates are in CSS pixels. Keep the clip coordinate
// until the last step, including for strokes crossing the near plane.
const layerNS='http://www.w3.org/2000/svg'
const layerPoint=({x=0,y=0,z=0}={})=>[x,y,z,1]
const layerMatrix=m=>m?.length===16&&m.every(Number.isFinite)
const layerColor=n=>'#'+n.toString(16).padStart(6,'0')
function layerCheck(ok,why){if(!ok)throw Error('blood3d layers · '+why)}
function layerMul(m,[x,y,z,w]){
  return [0,1,2,3].map(i=>m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12]*w)
}
function layerClip(a,b){
  let lo=0,hi=1
  for(let i=0;i<3;i++)for(const sign of [-1,1]){
    const m=a[3]+sign*a[i],n=b[3]+sign*b[i]
    if(m<0&&n<0)return null
    if(m<0)lo=Math.max(lo,m/(m-n))
    if(n<0)hi=Math.min(hi,m/(m-n))
  }
  if(lo>hi)return null
  return [lo,hi].map(t=>a.map((v,i)=>v+(b[i]-v)*t))
}

// Build a projective CSS matrix directly from the same clip coordinates as
// WebGL. The X and downward Y pixel axes lie in the node's local XY plane.
// A sprite faces the viewer while preserving the node's basis lengths.
function layerCSS(tag,world,camera,clip,w,h){
  const v=camera.view
  const basis=[0,1].map(i=>{
    const column=Array.from(world.slice(4*i,4*i+3))
    const axis=tag.mode==='sprite'?[v[i],v[i+4],v[i+8]].map(x=>x*Math.hypot(...column)):column
    const dir=axis.map(x=>x*tag.meters_per_px*(i===0?1:-1))
    return layerMul(camera.projection,layerMul(v,[...dir,0]))
  })
  const screen=([x,y,z,d])=>[(x+d)*w/2,(d-y)*h/2,z,d]
  const mat=[...screen(basis[0]),...screen(basis[1]),0,0,1,0,...screen(clip)]
  return 'matrix3d('+mat.join(',')+') translate(-50%,-50%)'
}

export function createLayers({host,plan,onActivate=()=>{},trustedContent,hitTest}){
  const {tags=[],paths=[]}=plan
  const ids=new Set(),abort=new AbortController()
  layerCheck(host instanceof HTMLElement&&tags.length+paths.length<=1024,'expected a host and up to 1024 layers')
  function validate(item){
    layerCheck(typeof item.id==='string'&&item.id&&!ids.has(item.id),'duplicate or empty layer ID')
    ids.add(item.id)
    layerCheck(typeof item.node==='string'&&item.node,'missing anchor for '+item.id)
    layerCheck(Number.isInteger(item.color)&&item.color>=0&&item.color<=0xffffff&&Number.isInteger(item.order),'bad style for '+item.id)
    layerCheck(layerPoint(item.offset).every(Number.isFinite),'invalid offset for '+item.id)
  }
  const root=document.createElement('div')
  root.className='blood-layers'
  root.style.cssText='position:absolute;inset:0;overflow:hidden;pointer-events:none;isolation:isolate'
  const svg=document.createElementNS(layerNS,'svg')
  svg.setAttribute('aria-hidden','true')
  svg.style.cssText='position:absolute;inset:0;overflow:hidden;pointer-events:none'
  root.append(svg)
  let pointCount=0,disposed=false
  const lines=paths.map(raw=>{
    const p={width_px:2,color:0xffffff,order:0,...raw}
    validate(p)
    layerCheck(Array.isArray(p.points)&&p.points.length>=2&&(pointCount+=p.points.length)<=65536&&
      p.points.every(q=>layerPoint(q).every(Number.isFinite))&&p.width_px>0&&p.width_px<=128&&Number.isFinite(p.width_px),'invalid path '+p.id)
    const el=document.createElementNS(layerNS,'path')
    el.dataset.layer=p.id
    el.setAttribute('stroke',layerColor(p.color))
    el.setAttribute('fill','none')
    el.setAttribute('stroke-width',p.width_px)
    el.setAttribute('stroke-linecap','round')
    if(p.dashed)el.setAttribute('stroke-dasharray','6 7')
    return {p,el}
  }).sort((a,b)=>a.p.order-b.p.order)
  for(const line of lines)svg.append(line.el)
  const rows=tags.map(raw=>{
    const t={mode:'screen',color:0x6ae7e8,order:0,meters_per_px:.01,detail:'',...raw}
    validate(t)
    layerCheck(['screen','surface','sprite'].includes(t.mode)&&typeof t.text==='string'&&t.text.length>0&&
      typeof t.detail==='string'&&Number.isFinite(t.meters_per_px)&&t.meters_per_px>0,'invalid tag '+t.id)
    layerCheck(!t.require_hit||typeof hitTest==='function','require_hit needs a hitTest callback')
    return {t}
  })
  try {
    for(const row of rows){
      const t=row.t
      // Trusted content is an explicit host callback. Serialized fields
      // never become markup, script, selectors or resource URLs.
      const custom=trustedContent?.({...t})
      layerCheck(!custom||(custom instanceof HTMLElement&&!custom.parentNode),'trustedContent must return a fresh detached element')
      const el=document.createElement(custom?'div':t.detail?'button':'span')
      el.className='blood-tag'
      el.dataset.layer=t.id
      el.dataset.mode=t.mode
      el.style.cssText='position:absolute;top:0;left:0;transform-origin:0 0;width:max-content;max-width:100%;pointer-events:none'
      el.style.setProperty('--layer-color',layerColor(t.color))
      if(custom)el.append(custom)
      else el.textContent=t.text
      if(custom||t.detail){
        if(!custom)el.type='button'
        el.style.pointerEvents='auto'
        for(const type of ['pointerdown','pointermove','pointerup','keydown','keyup','click']){
          el.addEventListener(type,event=>{
            event.stopPropagation()
            if(type==='click'&&!el.hidden)onActivate({id:t.id,node:t.node,text:t.text,detail:t.detail},event)
          },{signal:abort.signal})
        }
      }
      el.hidden=true
      root.append(el)
      row.el=el
    }
  } catch(e){abort.abort();throw e}
  host.append(root)
  function render(camera,objects,width=host.clientWidth,height=host.clientHeight){
    layerCheck(!disposed,'disposed adapter')
    layerCheck(layerMatrix(camera.view)&&layerMatrix(camera.projection)&&
      [width,height].every(x=>Number.isFinite(x)&&x>0),'invalid view or size')
    const nodes=new Map(objects.map(o=>[o.id,o.world]))
    function matrix(node){
      const m=nodes.get(node)
      layerCheck(layerMatrix(m),'missing or invalid world matrix for '+node)
      return m
    }
    const view=p=>layerMul(camera.view,p)
    const clip=p=>layerMul(camera.projection,p)
    const screen=([x,y,,w])=>[(x/w+1)*width/2,(1-y/w)*height/2]
    svg.setAttribute('width',width)
    svg.setAttribute('height',height)
    svg.setAttribute('viewBox','0 0 '+width+' '+height)
    for(const {el,p} of lines){
      const m=matrix(p.node)
      const vertices=p.points.map(q=>clip(view(layerMul(m,layerPoint(q)))))
      let d=''
      for(let i=1;i<vertices.length;i++){
        const seg=layerClip(vertices[i-1],vertices[i])
        if(seg&&seg.every(q=>q[3]>0))d+='M'+screen(seg[0]).join(',')+'L'+screen(seg[1]).join(',')
      }
      el.setAttribute('d',d)
    }
    const visible=[]
    for(const row of rows){
      const {el,t}=row,m=matrix(t.node)
      const eye=view(layerMul(m,layerPoint(t.offset))),v=clip(eye)
      el.hidden=!(v[3]>0&&Math.max(Math.abs(v[0]),Math.abs(v[1]),Math.abs(v[2]))<=v[3])
      if(el.hidden)continue
      const [x,y]=screen(v)
      if(t.require_hit&&!hitTest({id:t.id,node:t.node,x,y,width,height})){
        el.hidden=true
        continue
      }
      el.style.transform=t.mode==='screen'
        ?'translate('+x+'px,'+y+'px) translate(-50%,-50%)'
        :layerCSS(t,m,camera,v,width,height)
      row.x=x;row.y=y;row.distance=Math.hypot(eye[0],eye[1],eye[2])
      visible.push(row)
    }
    visible.sort((a,b)=>a.t.order-b.t.order||b.distance-a.distance)
    visible.forEach(({el},i)=>el.style.zIndex=String(i+1))
    return visible.map(({t,x,y,distance})=>({id:t.id,node:t.node,x,y,distance}))
  }
  function toSVG(){
    layerCheck(!disposed&&svg.hasAttribute('viewBox'),'render before exporting')
    const copy=svg.cloneNode(true)
    copy.removeAttribute('style')
    copy.removeAttribute('aria-hidden')
    for(const {el,t,x,y} of rows.filter(row=>!row.el.hidden).sort((a,b)=>a.el.style.zIndex-b.el.style.zIndex)){
      const text=document.createElementNS(layerNS,'text')
      text.setAttribute('x',x);text.setAttribute('y',y)
      text.setAttribute('text-anchor','middle')
      text.setAttribute('dominant-baseline','middle')
      text.setAttribute('fill',layerColor(t.color))
      text.setAttribute('font-family','sans-serif')
      text.textContent=t.text
      copy.append(text)
    }
    return new XMLSerializer().serializeToString(copy)
  }
  function dispose(){
    if(disposed)return
    disposed=true
    abort.abort()
    root.remove()
    root.replaceChildren()
    rows.length=lines.length=0
  }
  return {element:root,render,toSVG,dispose}
}
