// Opt in only for indexed triangle surfaces whose positions are in world
// space after all shader motion, within the supplied per-axis padding.
// visibility(draw) returns {mesh, padding, parts?}. Without padding the draw
// always survives (e.g. a rig with no known world-space envelope). Optional
// parts may nest and end at exclusive, mesh-relative index offsets. Padding
// may be scalar or an XYZ triple. Retain neither the
// source arrays nor the callback in the resulting full-detail selector.
export function compileFullVisibility(plan, draws) {
  const {surface, commands, batch} = plan
  if (!surface?.visibility || batch?.strategy !== 'merged' || commands?.length !== 1 ||
      batch.sourceDraws !== draws.length || plan.selectRanges) return
  const mesh = plan.geometry.get(commands[0].shape)
  const stride = surface.stride
  const [, offset, size] = surface.attributes?.find(([name]) => name === 'position') ?? ['',0,3]
  if (!mesh || !Number.isInteger(stride) || !Number.isInteger(offset) ||
      offset < 0 || size !== 3 || stride < offset + 3) return
  const {vertices, indices} = mesh
  const records = []
  const extents=[0,0,0]
  // During construction store min XYZ, first index, max XYZ, end index, next subtree, parent.
  // Merge child boxes bottom-up so each indexed position is read once.
  function append(begin, end, pad, parts, base, parent, depth) {
    const id=records.length
    records.push(0,0,0,begin,0,0,0,end,0,parent)
    let loX=Infinity, loY=Infinity, loZ=Infinity, hiX=-Infinity, hiY=-Infinity, hiZ=-Infinity
    if (parts!==undefined && !Array.isArray(parts)) return false
    if (parts?.length) {
      if (depth>=12) return false
      let start=begin
      for (const part of parts) {
        if (!Number.isSafeInteger(part?.end)) return false
        const stop=base+part.end, child=records.length
        if (!Number.isSafeInteger(stop) || stop%3 || stop<=start || stop>end ||
            !append(start,stop,pad,part.parts,base,id,depth+1)) return false
        loX=Math.min(loX,records[child]); loY=Math.min(loY,records[child+1]); loZ=Math.min(loZ,records[child+2])
        hiX=Math.max(hiX,records[child+4]); hiY=Math.max(hiY,records[child+5]); hiZ=Math.max(hiZ,records[child+6])
        start=stop
      }
      if (start!==end) return false
    } else {
      for (let i=begin; i<end; i++) {
        const k=indices[i]*stride+offset, x=vertices[k], y=vertices[k+1], z=vertices[k+2]
        loX=Math.min(loX,x); loY=Math.min(loY,y); loZ=Math.min(loZ,z)
        hiX=Math.max(hiX,x); hiY=Math.max(hiY,y); hiZ=Math.max(hiZ,z)
      }
      loX-=pad[0]; loY-=pad[1]; loZ-=pad[2]
      hiX+=pad[0]; hiY+=pad[1]; hiZ+=pad[2]
    }
    if (!Number.isFinite(loX+loY+loZ+hiX+hiY+hiZ)) return false
    records[id]=loX; records[id+1]=loY; records[id+2]=loZ
    records[id+4]=hiX; records[id+5]=hiY; records[id+6]=hiZ
    records[id+8]=records.length
    if (!depth) {
      extents[0]=Math.max(extents[0],-loX,hiX)
      extents[1]=Math.max(extents[1],-loY,hiY)
      extents[2]=Math.max(extents[2],-loZ,hiZ)
    }
    return true
  }
  let first=0, run=0, specialized
  for (const draw of draws) {
    const meta = surface.visibility(draw)
    const count = meta?.mesh?.indices?.length
    if (!Number.isSafeInteger(count) || count < 0 || count%3 || first+count > indices.length) return
    const end=first+count
    // Keep only the longest contiguous run, so switching shader variants
    // never changes source order and needs at most two extra submissions.
    if (!meta.specialize) run=end
    else if (end-run>(specialized?.count ?? 0)) specialized={first:run,count:end-run}
    if (count && meta.padding!==undefined) {
      const p=meta.padding
      const pad=typeof p==='number' ? [p,p,p] : p
      if (pad?.length!==3 || ![pad[0],pad[1],pad[2]].every(x=>Number.isFinite(x) && x>=0) ||
          !append(first,end,pad,meta.parts,first,-1,0)) return
    }
    first=end
  }
  if (!records.length || first!==indices.length) return
  // Convert corners once for center-radius plane tests during traversal.
  for (let i=0; i<records.length; i+=10) {
    for (let j=i; j<i+3; j++) {
      const lo=records[j], hi=records[j+4]
      records[j]=(lo+hi)/2; records[j+4]=(hi-lo)/2
    }
  }
  const select=fullRangeSelector(new Float64Array(records),first,extents,specialized)
  select.specialized=specialized
  return select
}

// Transform the homogeneous WebGL clip inequalities w ± xyz >= 0 back
// into world space. Carry absolute product sums as a guard against GPU
// float32 rounding, even when large terms nearly cancel at a plane.
export function visibilityPlanes(planes, {view, projection}, extents) {
  if (view?.length!==16 || projection?.length!==16) return false
  for (let side=0; side<6; side++) {
    const axis=side>>1, sign=side%2 ? -1 : 1
    let guard=1e-7
    for (let col=0; col<4; col++) {
      let value=0, magnitude=0
      for (let k=0; k<4; k++) {
        const a=projection[k*4+3], b=projection[k*4+axis], x=view[col*4+k]
        value+=(a+sign*b)*x
        magnitude+=(Math.abs(a)+Math.abs(b))*Math.abs(x)
      }
      if (!Number.isFinite(magnitude)) return false
      planes[side*8+col]=value
      guard+=magnitude*4e-6*(col===3?1:extents[col])
      if (col<3) planes[side*8+4+col]=Math.abs(value)
    }
    planes[side*8+7]=guard
  }
  return true
}

function fullRangeSelector(boxes, total, extents, specialized) {
  const planes=new Float64Array(48)
  const masks=new Uint8Array(boxes.length)
  const gaps=new Uint32Array(boxes.length/10*2)
  const sizes=new Uint32Array(boxes.length/10)
  return function selectRanges(frame, height, multi) {
    const split=multi && specialized
    const maxGaps=multi ? (split ? 61 : 63) : 31
    if (!visibilityPlanes(planes,frame,extents)) return {ranges:[{first:0,count:total}], triangles:total/3, culled:0}
    let used=0
    for (let i=0; i<boxes.length;) {
      const next=boxes[i+8], parent=boxes[i+9]
      const x=boxes[i], y=boxes[i+1], z=boxes[i+2]
      const a=boxes[i+4], b=boxes[i+5], c=boxes[i+6]
      const leaf=next===i+10
      let test=parent<0 ? 63 : masks[parent], crossing=0, outside=false
      // A parent wholly inside a plane proves the same for its descendants.
      while (test) {
        const bit=test&-test, j=(31-Math.clz32(bit))*8
        test-=bit
        const nx=planes[j], ny=planes[j+1], nz=planes[j+2], d=planes[j+3]
        const dd=x*nx+y*ny+z*nz+d
        const r=a*planes[j+4]+b*planes[j+5]+c*planes[j+6]+planes[j+7]
        if (dd < -r) { outside=true; break }
        if (!leaf && dd<r) crossing|=bit
      }
      if (outside) {
        const begin=boxes[i+3]
        if (used && gaps[used-1]===begin) gaps[used-1]=boxes[i+7]
        else { gaps[used++]=begin; gaps[used++]=boxes[i+7] }
      } else if (crossing) {
        masks[i]=crossing
        i+=10
        continue
      }
      i=next
    }
    // Bound draw fragmentation even for interleaved visible and invisible
    // triangles. Bridge the smallest gaps by redrawing their exact indices.
    let minimum=0, ties=0
    const n=used/2
    if (n>maxGaps) {
      for (let i=0; i<n; i++) sizes[i]=gaps[i*2+1]-gaps[i*2]
      // Sort only the sizes. Walk the original spans in source order so
      // equal-depth fragments keep their tie-breaking order.
      sizes.subarray(0,n).sort()
      minimum=sizes[n-maxGaps]
      while (ties<maxGaps && sizes[n-maxGaps+ties]===minimum) ties++
    }
    const ranges=[]
    let first=0, skipped=0, culled=0, variantBegin=0, variantEnd=0
    function emit(begin,end) {
      if (split && end>split.first && begin<split.first+split.count) {
        const lo=Math.max(begin,split.first), hi=Math.min(end,split.first+split.count)
        if (begin<lo) ranges.push({first:begin,count:lo-begin})
        if (!variantEnd) variantBegin=ranges.length
        variantEnd=ranges.push({first:lo,count:hi-lo})
        if (hi<end) ranges.push({first:hi,count:end-hi})
      } else ranges.push({first:begin,count:end-begin})
    }
    for (let i=0; i<used; i+=2) {
      const begin=gaps[i], end=gaps[i+1]
      if (end-begin < minimum) continue
      if (end-begin===minimum && ties--<=0) continue
      if (begin>first) emit(first,begin)
      first=end
      skipped+=end-begin
      culled++
    }
    if (first<total) emit(first,total)
    return {ranges,triangles:(total-skipped)/3,culled,variantBegin,variantEnd}
  }
}
