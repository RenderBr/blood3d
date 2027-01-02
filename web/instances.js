import { makeGeometryRenderer } from './geometry.js'
import { passState, applyDrawState } from './passes.js'
import { pageMaps } from './mapping.js'
import { context, rgb } from './world.js'
import { visibilityPlanes } from './visibility.js'

const copyStride=22
const copyIdentity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
function instanceCheck(ok,message) {
  if (!ok) throw Error('Instances: '+message)
}

function copyAffine(value) {
  const m=new Float32Array(value)
  instanceCheck(m.length===16 && m.every(Number.isFinite) && !m[3] && !m[7] && !m[11] && m[15]===1,
    'expected a finite affine model matrix')
  const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[4]*(m[1]*m[10]-m[2]*m[9])+m[8]*(m[1]*m[6]-m[2]*m[5])
  instanceCheck(det!==0 && Number.isFinite(Math.fround(det)),'singular model')
  return m
}

function copyMatrix(a,b) {
  if (!b) return a
  const m=new Float32Array(16)
  for (let c=0;c<16;c+=4) for(let j=0;j<4;j++)
    m[c+j]=a[j]*b[c]+a[4+j]*b[c+1]+a[8+j]*b[c+2]+a[12+j]*b[c+3]
  return copyAffine(m)
}

function copyRecord({model,color,visible},prior) {
  const m=model===undefined ? prior?.model??copyIdentity : model
  const tint=new Float32Array(color===undefined ? prior?.color??[1,1,1] : color)
  const show=visible===undefined ? prior?.visible??true : visible
  instanceCheck(tint.length===3 && tint.every(c=>Number.isFinite(c)&&c>=0),'expected linear RGB')
  instanceCheck(typeof show==='boolean','expected boolean visibility')
  return {model:copyAffine(m),color:tint,visible:show}
}

function outsideInstance(p,b) {
  for (let k=0;k<48;k+=8) {
    const d=p[k]*b[0]+p[k+1]*b[1]+p[k+2]*b[2]+p[k+3]
    const r=p[k+4]*b[3]+p[k+5]*b[4]+p[k+6]*b[5]+p[k+7]
    if (d < -r) return true
  }
  return false
}

// Retain a conservative world AABB per part. The additional term bounds
// float32 roundoff even when a translation cancels a large local coordinate.
function copyBounds(m,{lo,hi},extents) {
  const b=new Float64Array(6)
  for(let j=0;j<3;j++) {
    let center=m[j+12], radius=0, magnitude=Math.abs(center)
    for(let k=0;k<3;k++) {
      const s=m[k*4+j]
      center+=s*(lo[k]+hi[k])*.5
      radius+=Math.abs(s)*(hi[k]-lo[k])*.5
      magnitude+=Math.abs(s)*Math.max(Math.abs(lo[k]),Math.abs(hi[k]))
    }
    b[j]=center
    b[j+3]=radius+magnitude*4e-6
    extents[j]=Math.max(extents[j],Math.abs(center)+b[j+3])
  }
  return b
}

export function makeInstanceRenderer(canvas,plan,{lighting,loaded}={}) {
  const gl=context(canvas), background=rgb(lighting?.background??0x151728)
  const {families,instances,geometry,hysteresis=.1}=plan
  instanceCheck(instances?.length && Number.isFinite(hysteresis) && hysteresis>=0 && hysteresis<1,
    'provide instances and hysteresis in [0,1)')
  const byCode=new Map(), buckets=[], items=[], parts=[], extents=[0,0,0]
  const planes=new Float64Array(48)
  const stats={draws:0,triangles:0,bytes:0,uploadBytes:0,culled:0,visible:0,reduced:0}
  let disposed=false
  function dispose() {
    if (disposed) return
    disposed=true
    for(const part of parts) part.renderer.dispose()
  }
  function createPart(d,capacity,level) {
    const mesh=geometry[d.geometry]
    instanceCheck(mesh && (mesh.instances??1)===1 && !mesh.attributes.some(a=>a.divisor||a.name.startsWith('copy')),
      'expected vertex geometry without nested instances or reserved copy attributes')
    instanceCheck(!d.shader && !d.shaders && !d.material && d.source==null && d.transmission_source==null &&
      !d.cast_shadow && !d.receive_shadow && !d.state?.stencil,'unsupported instance state')
    const state=passState(d.state)
    const local=d.model?copyAffine(d.model):null
    const slot=mesh.buffers.length
    const data=new Float32Array(copyStride*capacity)
    const attributes=['copyX','copyY','copyZ','copyOrigin','copyColor','copyID'].map((name,i)=>({
      name,buffer:slot,size:i<4?4:3,stride:copyStride,offset:i===5?19:i*4,divisor:1
    }))
    const maps=d.maps && (loaded?pageMaps(d.maps,loaded):d.maps)
    const renderer=makeGeometryRenderer(canvas,{...mesh,instances:capacity,
      buffers:[...mesh.buffers,{data}],attributes:[...mesh.attributes,...attributes]},
      {pass:true,copies:true,maps,lighting:d.unlit?undefined:lighting})
    const part={renderer,data:renderer.copyStream.data,local,state,level,records:[],cache:[],index:parts.length,
      blended:state.blend!=='none',count:0,firstDirty:0,lastDirty:0}
    parts.push(part)
    stats.bytes+=renderer.bufferBytes
    part.bounds=renderer.positionBounds()
    part.spans=renderer.spans
    part.triangles=part.spans.reduce((s,n)=>s+n/3,0)
    return part
  }
  function prepare(item,values) {
    return item.records.map(({part})=>{
      const m=copyMatrix(values.model,part.local)
      const bounds=copyBounds(m,part.bounds,extents)
      const back=m[0]*(m[5]*m[10]-m[6]*m[9])-m[4]*(m[1]*m[10]-m[2]*m[9])+m[8]*(m[1]*m[6]-m[2]*m[5])<0
      return {model:m,bounds,back}
    })
  }
  function apply(item,values,prepared) {
    Object.assign(item,values)
    for(let i=0;i<item.records.length;i++) {
      const r=item.records[i]
      if (prepared) Object.assign(r,prepared[i])
      r.dirty=true
    }
  }
  try {
    for (const family of families) {
      instanceCheck(family.levels?.length,'missing levels')
      let previous=-1
      for (const level of family.levels) {
        const distance=level.distance??0
        instanceCheck(level.draws?.length && Number.isFinite(distance) &&
          (previous<0 ? distance===0 : distance>previous),'expected increasing distances from zero')
        previous=distance
      }
      buckets.push({levels:family.levels,items:[]})
    }
    for (const [index,input] of instances.entries()) {
      const {code,family=0}=input
      instanceCheck(Number.isInteger(code)&&code>0&&code<=0xffffff&&!byCode.has(code),'expected unique nonzero RGB24 ID')
      instanceCheck(Number.isInteger(family)&&buckets[family],'missing instance family')
      const item={...copyRecord(input),code,index,id:rgb(code),level:0,records:[],levels:buckets[family].levels}
      items.push(item)
      byCode.set(code,item)
      buckets[family].items.push(item)
    }
    for(const {items:members,levels} of buckets) {
      if (!members.length) continue
      for(const [level,l] of levels.entries()) for(const draw of l.draws) {
        const part=createPart(draw,members.length,level)
        for(const item of members) {
          const record={item,part}
          item.records.push(record)
          part.records.push(record)
        }
      }
    }
    for(const item of items) apply(item,item,prepare(item,item))
    parts.sort((a,b)=>a.state.order-b.state.order || Number(a.blended)-Number(b.blended) || a.index-b.index)
  } catch(e) { dispose(); throw e }
  const commands=[], transparent=[]
  function queue(r) {
    const {item,part:p,model,back}=r
    const slot=p.count++, start=slot*copyStride
    // If the batch shrank, an old copy of r may still occupy a hidden
    // slot. A later expansion must use edits made at the compacted slot.
    if (p.cache[slot]!==r || r.slot!==slot || r.dirty) {
      p.cache[slot]=r
      r.slot=slot
      p.data.set(model,start)
      p.data.set(item.color,start+16)
      p.data.set(item.id,start+19)
      r.dirty=false
      p.firstDirty=Math.min(slot,p.firstDirty)
      p.lastDirty=slot+1
    }
    const prior=commands.at(-1)
    if (prior?.part===p && prior.back===back && (!p.blended||p.spans.length===1)) prior.count++
    else commands.push({part:p,first:slot,count:1,back,model,state:p.state,apply:applyDrawState})
  }
  function flushTransparent() {
    transparent.sort((a,b)=>b.depth-a.depth || a.item.index-b.item.index || a.part.index-b.part.index)
    for(const r of transparent) queue(r)
    transparent.length=0
  }
  const renderer={
    gl,stats,dispose,adaptive:plan.adaptive??false,cull:plan.cull??true,
    get error() { return parts.find(p=>p.renderer.error)?.renderer.error },
    get(code) {
      const item=byCode.get(code)
      if(!item) return null
      const {model,color,visible,level}=item
      return {code,model:model.slice(),color:color.slice(),visible,level}
    },
    update(code,patch) {
      instanceCheck(!disposed,'disposed')
      const item=byCode.get(code)
      instanceCheck(item && patch && Object.keys(patch).every(k=>['model','color','visible'].includes(k)),
        'unknown instance or unsupported patch')
      const values=copyRecord(patch,item)
      apply(item,values,patch.model!==undefined?prepare(item,values):null)
    },
    pick(camera,x,y) {
      if (!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=canvas.width||y<0||y>=canvas.height||
        !this.draw(camera,true)) return null
      const pixel=new Uint8Array(4)
      gl.readPixels(x,canvas.height-1-y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
      return this.get((pixel[0]<<16)|(pixel[1]<<8)|pixel[2])
    },
    draw(camera,ids=false) {
      instanceCheck(!disposed,'disposed')
      if (gl.isContextLost()) return false
      const v=camera.view
      const clip=this.cull&&visibilityPlanes(planes,camera,extents)
      commands.length=0
      stats.draws=stats.triangles=stats.uploadBytes=stats.culled=stats.visible=stats.reduced=0
      for (const item of items) {
        if (!item.visible) continue
        if (this.adaptive && item.levels.length>1) {
          const {model:m,levels}=item, x=m[12],y=m[13],z=m[14]
          const d=Math.hypot(v[0]*x+v[4]*y+v[8]*z+v[12],v[1]*x+v[5]*y+v[9]*z+v[13],v[2]*x+v[6]*y+v[10]*z+v[14])
          while(item.level+1<levels.length && d>=levels[item.level+1].distance) item.level++
          while(item.level && d<levels[item.level].distance*(1-hysteresis)) item.level--
          if (item.level) stats.reduced++
        } else item.level=0
      }
      for(const p of parts) {
        if (transparent.length && transparent[0].part.state.order!==p.state.order) flushTransparent()
        p.count=p.lastDirty=0
        p.firstDirty=p.records.length
        for(const r of p.records) {
          if (!r.item.visible || r.item.level!==p.level) continue
          const b=r.bounds
          if (clip && outsideInstance(planes,b)) { stats.culled++; continue }
          stats.visible++
          if (p.blended) {
            r.depth=-(v[2]*b[0]+v[6]*b[1]+v[10]*b[2]+v[14])
            transparent.push(r)
          } else queue(r)
        }
      }
      if (transparent.length) flushTransparent()
      for(const p of parts) if(p.lastDirty>p.firstDirty) {
        const start=p.firstDirty*copyStride
        const count=p.lastDirty*copyStride-start
        p.renderer.copyStream.upload(start,count)
        stats.uploadBytes+=count*4
      }
      gl.viewport(0,0,canvas.width,canvas.height)
      gl.colorMask(true,true,true,true)
      gl.depthMask(true)
      gl.clearColor(...(ids?[0,0,0]:background),1)
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      for(const command of commands) {
        const p=command.part
        p.renderer.submit(camera,ids,command)
        stats.draws+=p.spans.length
        stats.triangles+=command.count*p.triangles
      }
      return true
    }
  }
  return renderer
}
