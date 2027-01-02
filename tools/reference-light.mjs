// Estimate a shared diffuse key from visible sphere surfaces. Intersect
// reference rays with the fitted solids, not the bounding rectangles.
export function fitLight(layout,image,labels,ground) {
  const {width:w,height:h,data}=image
  const {height_m:y,distance_m:d,pitch_deg,fov_deg}=layout.camera
  const f=h*.5/Math.tan(fov_deg*Math.PI/360)
  const s=Math.sin(pitch_deg*Math.PI/180),c=Math.cos(pitch_deg*Math.PI/180)
  const groups=layout.solids.map(()=>[])
  const floor=[[],[],[]]
  const stride=Math.max(1,Math.ceil(Math.sqrt(w*h/10000)))
  for(let j=Math.floor(stride*.5);j<h;j+=stride) for(let i=Math.floor(stride*.5);i<w;i+=stride) {
    const p=j*w+i,k=labels[p]-1
    if(k<0) {
      if(j>h*.64&&j<h*.93&&data[4*p+3]>=128) for(let a=0;a<3;a++) floor[a].push(data[4*p+a])
      continue
    }
    const o=layout.solids[k]
    if(o.kind!=='sphere') continue
    const dx=(i+.5-w/2)/f,v=(h/2-j-.5)/f,dy=v*c-s,dz=-c-v*s
    const [cx,cy,cz]=o.center,ox=-cx,oy=y-cy,oz=d-cz,r=o.size[0]/2
    const a=dx*dx+dy*dy+dz*dz,b=dx*ox+dy*oy+dz*oz
    const disc=b*b-a*(ox*ox+oy*oy+oz*oz-r*r)
    if(disc<=0) continue
    const t=(-b-Math.sqrt(disc))/a
    if(t<=0) continue
    groups[k].push([(ox+t*dx)/r,(oy+t*dy)/r,(oz+t*dz)/r,data[4*p],data[4*p+1],data[4*p+2]])
  }
  if(floor[0].length>=24) for(let a=0;a<3;a++) ground[a]=floor[a].sort((u,v)=>u-v)[floor[a].length>>1]
  const fallback={ambient:.66,directional:.46,direction:[-.35,1,.52]}
  if(!groups.some(g=>g.length>=16)) return fallback

  // Each sample contributes gain * |observed / gain - tint|. A weighted
  // median therefore fits each channel without letting highlights dominate.
  function evaluate(ambient,directional,direction) {
    const [lx,ly,lz]=direction.map(v=>v/Math.hypot(...direction))
    let loss=0
    const colors=groups.map((samples,i)=>{
      if(samples.length<16) return layout.solids[i].color
      const histograms=[new Float64Array(256),new Float64Array(256),new Float64Array(256)]
      let weight=0
      for(const point of samples) {
        const gain=(ambient+directional*Math.max(0,lx*point[0]+ly*point[1]+lz*point[2]))**(1/2.2)
        point[6]=gain
        weight+=gain
        for(let k=0;k<3;k++) histograms[k][Math.min(255,Math.round(point[k+3]/gain))]+=gain
      }
      const tint=histograms.map(hist=>{
        let count=0
        for(let v=0;v<255;v++) if((count+=hist[v])>=weight*.5) return v
        return 255
      })
      for(const p of samples) for(let k=0;k<3;k++) loss+=Math.abs(p[k+3]-Math.min(255,tint[k]*p[6]))
      return tint
    })
    return {loss,colors,light:{ambient,directional,direction}}
  }
  let best=evaluate(1,0,fallback.direction)
  for(const x of [-.75,0,.75]) for(const z of [-.5,0,.5,1.5]) for(const ambient of [.1,.2,.35,.5,.75]) {
    const test=evaluate(ambient,1.1-ambient,[x,1,z])
    if(test.loss<best.loss) best=test
  }
  for(const [i,color] of best.colors.entries()) layout.solids[i].color=color
  return best.light
}
