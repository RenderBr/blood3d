// Fit upright solids to one pinhole image. The renderer independently
// verifies the result with the Blood camera, mesh and rasterized ID buffers.
const rad=Math.PI/180
const sumSquares=a=>a.reduce((s,x)=>s+x*x,0)
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v))
const mid=(a,b)=>(a+b)/2
export function check(ok,message) { if(!ok) throw Error(message) }
export function tuple(v,n) {return Array.isArray(v)&&v.length===n&&v.every(Number.isFinite)}
export function keys(o,names) {
  check(o&&typeof o==='object'&&!Array.isArray(o),'Expected a hints object.')
  for(const k of Object.keys(o)) check(names.includes(k),'Unknown field '+k)
}

// Finite-difference damped least squares on a handful of free parameters.
// Bounded steps also leave underdetermined fits close to their initial guess.
function solve(start,ranges,residuals) {
  let x=start.slice(),damping=.001,r=residuals(x)
  const n=x.length
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0)
  for(let iter=0;iter<60&&r.length&&sumSquares(r)>1e-10;iter++) {
    const columns=x.map((v,i)=>{
      const [lo,hi]=ranges[i]
      if(lo===hi) return r.map(()=>0)
      const dx=Math.max(Math.abs(v),.01)*.00001
      const test=x.slice()
      test[i]+=dx
      return residuals(test).map((y,j)=>(y-r[j])/dx)
    })
    const a=columns.map((col,i)=>[...columns.map((other,j)=>dot(col,other)*(i===j?1+damping:1)+(i===j?1e-9:0)),-dot(col,r)])
    for(let i=0;i<n;i++) {
      const pivot=a[i][i]
      for(let j=i;j<=n;j++) a[i][j]/=pivot
      for(let k=0;k<n;k++) if(k!==i) {
        const m=a[k][i]
        for(let j=i;j<=n;j++) a[k][j]-=m*a[i][j]
      }
    }
    const next=x.map((v,i)=>clamp(v+a[i][n],...ranges[i]))
    const test=residuals(next)
    if(sumSquares(test)<sumSquares(r)) {
      x=next
      r=test
      damping=Math.max(.000001,damping*.33)
    } else if((damping*=5)>1e9) break
  }
  return x
}

function pinhole(w,h,[height,distance,pitch,fov]) {
  const f=h*.5/Math.tan(rad*fov*.5),c=Math.cos(pitch*rad),s=Math.sin(pitch*rad)
  function view(x,y,z) {
    return [x,(y-height)*c+(distance-z)*s,(distance-z)*c-(y-height)*s]
  }
  function project([x,y,z]) {
    const [u,v,d]=view(x,y,z)
    return [w*.5+f*u/Math.max(d,1e-7),h*.5-f*v/Math.max(d,1e-7)]
  }
  function bounds([x,z,size,width,depth],sphere) {
    if(sphere) {
      const r=size/2,[u,v,d]=view(x,r,z)
      // Extremal rays are tangent to the circular sections in XZ and YZ.
      function interval(t) {
        const a=Math.atan2(t,d),b=Math.asin(Math.min(.99999,r/Math.hypot(t,d)))
        return [f*Math.tan(a-b),f*Math.tan(a+b)]
      }
      if(d<=r) return [-1e6,-1e6,1e6,1e6]
      const [x0,x1]=interval(u),[y0,y1]=interval(v)
      return [w/2+x0,h/2-y1,w/2+x1,h/2-y0]
    }
    const xs=[],ys=[]
    for(const i of [-.5,.5]) for(const j of [0,1]) for(const k of [-.5,.5]) {
      const [u,v]=project([x+i*width,j*size,z+k*depth])
      xs.push(u);ys.push(v)
    }
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]
  }
  return {project,bounds,f,c,s,height,distance,pitch_deg:pitch,fov_deg:fov}
}

export function fitLayout(w,h,items,hints) {
  const camera=hints.camera??{}, scale=hints.scale_m??1, marks=hints.landmarks??[]
  keys(camera,['height_m','distance_m','pitch_deg','fov_deg'])
  check(Number.isFinite(scale)&&scale>=.001&&scale<=1000,'scale_m must be between 0.001 and 1000.')
  for(const m of marks) {
    keys(m,['world','pixel','object','offset'])
    check(tuple(m.pixel,2)&&m.pixel[0]>=0&&m.pixel[0]<=w&&m.pixel[1]>=0&&m.pixel[1]<=h,'Landmark pixel must be inside the reference.')
    check(m.object===undefined ? tuple(m.world,3)&&!m.offset :
      items.some(i=>i.id===m.object)&&!m.world&&tuple(m.offset??[0,0,0],3),'Use a world landmark or a named object and optional offset.')
  }
  const known=items.filter(i=>i.height_m&&i.kind==='sphere')
  const calibration=marks.filter(m=>m.world)
  const maxPixels=Math.max(...items.map(o=>o.bbox[3]-o.bbox[1]))
  const fov=camera.fov_deg??46
  const distance=camera.distance_m??scale*h/(2*maxPixels*Math.tan(fov*rad/2))
  const height=camera.height_m??scale*1.6
  const pitch=camera.pitch_deg??clamp(Math.atan2(height-scale*.5,distance)/rad,0,42)
  const parameters=['height_m','distance_m','pitch_deg','fov_deg']
  const start=[height,distance,pitch,fov]
  const ranges=[[scale*.1,scale*200],[scale*.25,scale*500],[-20,68],[10,105]]
  const inferred=[]
  for(const [i,key] of parameters.entries()) {
    check(Number.isFinite(start[i])&&start[i]>=ranges[i][0]&&start[i]<=ranges[i][1],'Out-of-range camera '+key)
    const fit=calibration.length>=4 || (known.length>=2&&(i===0||i===2))
    if(camera[key]!==undefined||!fit) ranges[i]=[start[i],start[i]]
    if(camera[key]===undefined) inferred.push(key)
  }
  function calibrate(p) {
    const cam=pinhole(w,h,p)
    const r=calibration.flatMap(m=>cam.project(m.world).map((x,i)=>x-m.pixel[i]))
    // Equal physical sizes at different image scales constrain eye height
    // and pitch independently of the unknown horizontal ground origin.
    for(const item of known) {
      const [,top,,bottom]=item.bbox
      const t=Math.atan((h/2-top)/cam.f),b=Math.atan((h/2-bottom)/cam.f)
      const radius=item.height_m/2, length=radius/Math.sin((t-b)/2)
      r.push((cam.height+length*Math.sin(mid(t,b)-p[2]*rad)-radius)*cam.f/length)
    }
    return r
  }
  const fitted=solve(start,ranges,calibrate)
  const cam=pinhole(w,h,fitted)
  const solids=items.map(o=>{
    const [l,t,r,b]=o.bbox, sphere=o.kind==='sphere'
    const v=(h/2-b)/cam.f
    const groundDepth=cam.height/Math.max(.001,cam.s-v*cam.c)
    const d=o.height_m?cam.f*o.height_m/(b-t):Math.min(groundDepth,scale*200)
    const x=(mid(l,r)-w*.5)*d/cam.f
    const size=o.height_m??d*(b-t)/cam.f
    const z=cam.distance-(cam.c+cam.s*v)*d
    const width=d*(r-l)/cam.f,depth=o.depth_m??Math.min(width,size)*.7
    const limits=[[-500*scale,500*scale],[cam.distance-500*scale,cam.distance-.01*scale],
      o.height_m?[size,size]:[.01*scale,100*scale],[.01*scale,100*scale],[depth,depth]]
    const residuals=p=>cam.bounds(p,sphere).map((a,i)=>a-o.bbox[i])
    const values=solve([x,z,size,width,depth],limits,residuals)
    const [cx,cz,sy,sx,sz]=values
    check(values.every(Number.isFinite)&&sy>0&&sx>0&&sz>0,'No finite fit for '+o.id)
    return {...o,center:[cx,sy/2,cz],size:sphere?[sy,sy,sy]:[sx,sy,sz],
      edge_rms_px:Math.sqrt(sumSquares(residuals(values))/4)}
  })
  return {solids,scale,camera:{height_m:cam.height,distance_m:cam.distance,pitch_deg:cam.pitch_deg,
    fov_deg:cam.fov_deg,inferred,world_landmarks:calibration.length,known_diameters:known.length}}
}

const num=v=>v.toFixed(9)
const vec=a=>'math.Vec3.new('+a.map(num).join(', ')+')'
const paint=c=>'0x'+c.map(x=>x.toString(16).padStart(2,'0')).join('')
export function sceneSource({solids,camera,scale},image,background,floor,light) {
  const {height_m:y,distance_m:d,pitch_deg:p,fov_deg:f}=camera
  const extent=Math.max(scale,d,...solids.flatMap(o=>o.center.map(Math.abs)),...solids.flatMap(o=>o.size))
  const nodes=solids.map(o=>{
    const geometry=o.kind==='sphere'?'shape: .Sphere, radius: '+num(o.size[0]/2):'shape: .Box, size: '+vec(o.size)
    return '        Node { id: "'+o.id+'", '+geometry+', position: '+vec(o.center)+', color: '+paint(o.color)+', material: .Diffuse }'
  })
  const placements=solids.map(o=>'place_on("'+o.id+'", "ground")')
  return [
    'namespace blood3d','',
    '// Generated starting point. Edit each solid independently. Y is set by place_on.',
    'pub fn scene() -> Scene {',
    '    Scene {',
    '        camera: Camera { eye: '+vec([0,y,d])+', target: '+vec([0,y-d*Math.tan(p*rad),0])+',',
    '            fov_y: '+num(f*rad)+', aspect: '+num(image.width/image.height)+', near: '+num(.01*scale)+', far: '+num(extent*50)+' }',
    '        lighting: Lighting { background: '+paint(background)+', ambient: '+num(light.ambient)+', directional: '+num(light.directional)+', toward_light: '+vec(light.direction)+' }',
    '        nodes: [',
    '        Node { id: "ground", shape: .Plane, size: '+vec([extent*30,1,extent*30])+', color: '+paint(floor)+', material: .Unlit },',
    nodes.join(',\n'),'        ]',
    '        placements: ['+placements.join(', ')+']','    }','}',''
  ].join('\n')
}
