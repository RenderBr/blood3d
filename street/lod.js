// All positions in the packed street mesh are world coordinates except actor
// rigs. Moving cars use pose-relative bounds. The static shadow bake uses
// the complete mesh. Pedestrians and birds remain enabled throughout.
const windPad = .22 // max shader displacement per axis is .118 * 1.53 + .026

function bounds(mesh, first, end, pad) {
  const v = mesh.vertices, indices = mesh.indices
  let x0=Infinity, y0=Infinity, z0=Infinity, x1=-Infinity, y1=-Infinity, z1=-Infinity
  for (let i=first; i<end; i++) {
    const k=10*indices[i], x=v[k], y=v[k+1], z=v[k+2]
    x0=Math.min(x,x0); y0=Math.min(y,y0); z0=Math.min(z,z0)
    x1=Math.max(x,x1); y1=Math.max(y,y1); z1=Math.max(z,z1)
  }
  return {x:(x0+x1)/2, y:(y0+y1)/2, z:(z0+z1)/2,
    a:(x1-x0)/2+pad, b:(y1-y0)/2+pad, c:(z1-z0)/2+pad}
}

// Six inward-facing half spaces from the actual camera, including zoom.
export function frustum({view:v,projection:p}) {
  const planes = new Float64Array(24)
  for (let j=0;j<6;j++) {
    const row=j>>1, sign=j%2 ? -1 : 1
    for (let i=0;i<4;i++) {
      let sum=0
      for (let k=0;k<4;k++) sum+=(p[4*k+3]+sign*p[4*k+row])*v[4*i+k]
      planes[4*j+i]=sum
    }
  }
  return planes
}
export function visible(planes,box) {
  for(let i=0;i<24;i+=4) {
    const x=planes[i], y=planes[i+1], z=planes[i+2]
    const d=x*box.x+y*box.y+z*box.z+planes[i+3]
    if(d+Math.abs(x)*box.a+Math.abs(y)*box.b+Math.abs(z)*box.c < -.001) return false
  }
  return true
}

// Projected diameter in pixels of a representative 10 cm leaf. Selection
// depends on projection and output height, never a particular film timestamp.
export function detailLevel(frame,box,height) {
  const v=frame.view
  const depth=-(v[2]*box.x+v[6]*box.y+v[10]*box.z+v[14])
  const pixels=.05*height*frame.projection[5]/Math.max(depth,.01)
  return pixels>=7 ? 0 : pixels>=3.4 ? 1 : pixels>=1.6 ? 2 : pixels>=.65 ? 3 : 4
}

// Keep the trunk and main branches, simplify secondary twigs and tessellate
// smaller crowns from a subset of their original rings. Each coarser tier
// retains a nested subset of the original leaf quads, largest first.
const cutoffs=[0,.72,.88,.97,1]
function branchIndices(mesh,branch,start,level,out,cursor,base) {
  const {indices,vertices}=mesh
  const copy=end=>{
    while(start<end) out[cursor++]=base+indices[start++]
  }
  for (const {offset,count,scale,twig,shell,first,rows,cols} of branch.leaves) {
    copy(twig)
    if (level>=2) start=shell
    else copy(shell)
    if (cols===8 && rows===5 && level>=2) {
      const step=2, rings=[0,2,4,5]
      for (let k=1;k<rings.length;k++) {
        const bot=base+first+rings[k-1]*cols, top=base+first+rings[k]*cols
        for (let x=0;x<cols;x+=step) {
          const next=(x+step)%cols
          out[cursor++]=top+x; out[cursor++]=top+next; out[cursor++]=bot+x
          out[cursor++]=top+next; out[cursor++]=bot+next; out[cursor++]=bot+x
        }
      }
      start=offset
    } else copy(offset)
    const diameter=1.9*scale*(.016+.058*cutoffs[level])
    const stop=offset+count*6
    while(start<stop) {
      const a=10*indices[start],b=10*indices[start+2]
      const dx=vertices[a]-vertices[b],dy=vertices[a+1]-vertices[b+1]
      if (level<4 && dx*dx+dy*dy>=diameter*diameter) copy(start+6)
      else start+=6
    }
  }
  copy(branch.end)
  return cursor
}

export function compileVisibility(plan,world,draws) {
  if(plan.commands.length!==1 || world.surface.stride!==10 || draws.length<3) throw Error('Expected one packed street mesh')
  const key=plan.commands[0].shape, packed=plan.geometry.get(key)
  const groups=[]
  let first=0,base=0,extra=0
  for(const draw of draws) {
    const mesh=world.geometry.get(draw.shape), count=mesh.indices.length
    const tree=mesh.branches
    const dynamic=/^(crossing|traffic-|side-traffic|walker-|gulls)/.test(draw.id)
    const box=dynamic ? null : bounds(mesh,0,count,windPad)
    const group={first,count,box,id:draw.id}
    if (/^(crossing|traffic-|side-traffic)/.test(draw.id)) {
      group.car=4*(Math.floor(mesh.vertices[9]/1000)-1)
      // Actor rotation preserves distance to its origin. For wheels allow
      // two extra axle lengths for steering and rotation about the pivot.
      const v=mesh.vertices
      let extent=0
      for(let i=0;i<v.length;i+=10) {
        const joint=Math.floor(v[i+9]%1000/40)
        extent=Math.max(extent,Math.hypot(v[i],v[i+1],v[i+2])+(joint?4.4:0))
      }
      group.extent=extent+.01
    }
    if(tree) {
      let start=0
      group.parts=tree.map(branch=>{
        const part={box:bounds(mesh,start,branch.end,windPad),ranges:[{first:first+start,count:branch.end-start}]}
        start=branch.end
        return part
      })
      // Reserve index space for all shells plus an estimate for retained leaves.
      const leafIndices=tree.reduce((n,b)=>n+b.leaves.reduce((s,l)=>s+l.count*6,0),0)
      extra+=4*(count-leafIndices)+leafIndices
    }
    groups.push(group)
    first+=count
  }
  if(first!==packed.indices.length) throw Error('Street range mismatch')
  let indices=new Uint32Array(first+extra),cursor=first
  indices.set(packed.indices)
  for(const [index,draw] of draws.entries()){
    const mesh=world.geometry.get(draw.shape), group=groups[index]
    if(group.parts) {
      for(let level=1;level<cutoffs.length;level++){
        let start=0
        for(const [i,branch] of mesh.branches.entries()){
          const capacity=cursor+branch.end-start
          if(capacity>indices.length){
            const larger=new Uint32Array(Math.max(capacity,indices.length+65536))
            larger.set(indices)
            indices=larger
          }
          const end=branchIndices(mesh,branch,start,level,indices,cursor,base)
          group.parts[i].ranges.push({first:cursor,count:end-cursor})
          start=branch.end
          cursor=end
        }
      }
    }
    base+=mesh.vertices.length/10
  }
  // The first meshes are the ground/sky quad, skyline and distant hills.
  // Defer them behind nearer opaque objects for early depth rejection.
  if(groups[0].id!=='avenue'||groups[1].id!=='skyline'||groups[2].id!=='hills')
    throw Error('Unexpected street background layout')
  const geometry=new Map([[key,{vertices:packed.vertices,indices:indices.subarray(0,cursor)}]])
  return {...plan,geometry,selectRanges:(frame,height)=>selectRanges(groups,frame,height),extraIndexBytes:(cursor-first)*4}
}

export function selectRanges(groups,frame,height) {
  const planes=frustum(frame), ranges=[]
  let triangles=0,culled=0,hiddenBranches=0
  const levels=[0,0,0,0,0]
  function emit({first,count}) {
    if(!count) return
    const previous=ranges.at(-1)
    if(previous && previous.first+previous.count===first) previous.count+=count
    else ranges.push({first,count})
    triangles+=count/3
  }
  for(let j=3;j<groups.length;j++) {
    const group=groups[j]
    let box=group.box
    if(group.car!==undefined) {
      const k=group.car,r=group.extent
      box={x:frame.cars[k],y:frame.cars[k+1],z:-frame.cars[k+2],a:r,b:r,c:r}
    }
    if(box && !visible(planes,box)){culled++;continue}
    if(!group.parts){emit(group);continue}
    for(const part of group.parts) {
      if(!visible(planes,part.box)){hiddenBranches++;continue}
      const level=frame.cullOnly ? 0 : detailLevel(frame,part.box,height)
      levels[level]++
      emit(part.ranges[level])
    }
  }
  emit({first:6,count:groups[0].count-6})
  emit(groups[2])
  emit(groups[1])
  emit({first:0,count:6})
  return {ranges,triangles,culled,hiddenBranches,levels}
}
