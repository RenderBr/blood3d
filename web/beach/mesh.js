// A perspective grid resolves the swash zone most finely. Palms are anchored
// by the Blood scene and built from rings, curved ribs and individual pinnae.
export function buildCoast(scene) {
  let seed=78139
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
  const {sin,cos,PI}=Math, tau=2*PI
  const vertices=[], indices=[]
  function point(x,y,z,type=0,u=0,flex=0,r=0,g=0,b=0) {
    vertices.push(x,y,z,type,u,flex,r,g,b)
    return vertices.length/9-1
  }
  const quad=(a,b,c,d)=>indices.push(a,b,c,a,c,d)
  quad(point(-1,-1,0,-1),point(1,-1,0,-1),point(1,1,0,-1),point(-1,1,0,-1))
  const columns=320, rows=248
  for(let j=0;j<=rows;j++){
    const d=2.1/(1-j/(rows+0.65))
    for(let i=0;i<=columns;i++){
      const a=point(d*(i/columns-.5)*2.65,0,-d)
      if(i && j) quad(a-columns-2,a-columns-1,a,a-1)
    }
  }
  // Project the same triangles along the sunlight onto the beach. A mipmapped
  // mask softens the penumbra. The shader adds a small wind displacement.
  const shadow=document.createElement('canvas')
  shadow.width=shadow.height=1536
  const ctx=shadow.getContext('2d')
  ctx.fillRect(0,0,1536,1536)
  ctx.fillStyle='#fff'
  const [sx,sy,sz]=scene.lighting.toward_light
  const shadeStart=indices.length
  function palm(x,z,h,lean,depthLean,detail) {
    const floor=.37, bend=rand()*.45
    function center(t){
      return [x+lean*(t+.27*sin(PI*t)),floor+h*t,z+depthLean*t+bend*sin(PI*t)]
    }
    const rings=detail?64:21, sides=detail?13:7
    const rnd=rand()*20
    for(let k=0;k<=rings;k++){
      const t=k/rings, [a,b,c]=center(t)
      const radius=h*(.039-.017*t+.093*Math.exp(-18*t)+.009*Math.pow(t,12))*(1+rand()*.09)
      for(let i=0;i<=sides;i++){
        const th=tau*i/sides
        const l=.5+.85*Math.max(0,cos(th+.24))+.12*rand()
        const v=point(a+radius*cos(th),b-.04+.014*sin(3*th+t*17),c+radius*sin(th),
          1,th,0,.52*l,.376*l,.26*l)
        if(k && i) quad(v-sides-2,v-sides-1,v,v-1)
      }
    }
    const [cx,cy,cz]=center(1)
    const fans=detail?27:17
    for(let f=0;f<fans;f++){
      const a=f*2.39996+rnd+rand()*.24, dx=cos(a), dz=sin(a)
      const maturity=f/fans, length=h*(.41+rand()*.23)
      const reach=length*(.35+.79*Math.sqrt(maturity))
      const sweep=(rand()-.5)*.62, height=length*(1.14-maturity*1.19)
      const sag=length*(.26+.97*maturity)
      const yellow=maturity>.76 && rand()<.72
      const tone=.25+rand()*.67
      const color=yellow?[.71,.438,.115]:[.14+rand()*.22,.29+rand()*.22,.024+rand()*.057]
      const count=detail?49:17
      function leaf(t,side,drop,width,shade){
        const r=reach*t+width+drop*.18
        const q=sweep*t*t+side
        const light=shade*tone
        return point(cx+dx*r-dz*q,cy+height*t-sag*t*t-drop,cz+dz*r+dx*q,
            2,a,t*t+.65*drop,...color.map(v=>v*light))
      }
      for(let i=0;i<=count;i++){
        const t=i/count, w=.026*(1-.82*t)
        const v=leaf(t,w,0,0,1.55)
        leaf(t,-w,0,0,1.15)
        if(i) quad(v-2,v-1,v+1,v)
      }
      for(const side of [-1,1]) for(let i=2;i<count;i++){
        if(rand()<.028) continue
        const t=(i+.55*rand())/count
        const size=length*(.122+.099*rand())*Math.pow(sin(PI*t),.57)
        const extent=side*size*(.61+rand()*.44), droop=size*(.48+rand()*.64)
        const w=reach/count*(.75+.43*rand()), shade=.44+rand()*.92
        for(let j=0;j<=3;j++){
          const p=j/3, dy=droop*p*p-.055*sin(p*PI), shift=size*p*(.24+.38*t)
          const v=leaf(t,p*extent,dy,shift-w*(1-p*.91),shade*(.69+p*.43))
          leaf(t,p*extent,dy+.012,shift+w*(1-p*.91),shade*(1.15+p*.21))
          if(j) quad(v-2,v-1,v+1,v)
        }
      }
    }
  }
  for(const {id,world:m} of scene.objects) {
    const lean=({leaning:-2.72,tall:.38,fork:-2.95,edge:1.18,twin:-.56,young:-.87})[id]
    palm(m[12],m[14],m[0],lean??(rand()-.56)*3,(rand()-.5)*2.2,m[14]>-26)
  }
  for(let i=0;i<56;i++){
    const d=16+rand()*46
    palm(.46*d+3+rand()*6,-d,1+rand()*2.7,(rand()-.5)*1.8,0,false)
  }
  // Short exposed roots and windblown debris break up the tree line.
  for(const {world:m} of scene.objects) {
    if (m[14]<-27) continue
    for(let i=0;i<62;i++) {
      const theta=rand()*tau, len=.53+rand()*1.07, h=.12+rand()*.38, r=.018+rand()*.046
      for(let j=0;j<=6;j++) {
        const t=j/6, a=theta+.19*sin(t*8.+theta), radius=r*(1.-.81*t)
        const x=m[12]+cos(a)*len*t-.29*(1.-t)
        const z=m[14]+sin(a)*len*t
        const y=.32+h*(1-t)+.057*sin(t*PI)+rand()*.044
        for(let k=0;k<=5;k++){
          const u=k*tau/5, l=.41+.48*sin(u)+rand()*.28
          const v=point(x+sin(a)*radius*cos(u),y+radius*sin(u),z-cos(a)*radius*cos(u),
            1,0,0,.38*l,.29*l,.2*l)
          if(j && k) quad(v-7,v-6,v,v-1)
        }
      }
    }
  }
  // A low thicket fills in the inland side of the grove.
  for(let i=0;i<1600;i++){
    const d=22+rand()*55, x=.46*d+4.4+rand()*7
    const h=.56+rand()*1.85, a=rand()*tau, g=.06+rand()*.23
    const v=point(x,.34,-d,2,0,0,.04,.09,.02)
    point(x+.118,h*.67,-d+.06,2,1,.18,g*.66,g,.034)
    point(x+cos(a)*1.14,h+.43,-d+sin(a),2,1,.4,g*.7,g*1.32,.044)
    point(x-.118,h*.67,-d-.06,2,1,.18,g*.53,g*.72,.025)
    quad(v,v+1,v+2,v+3)
  }
  for(let i=shadeStart;i<indices.length;i+=3){
    const v=indices[i]*9
    if(vertices[v+2]<-32) continue
    ctx.beginPath()
    for(let k=0;k<3;k++){
      const o=indices[i+k]*9,h=vertices[o+1]-.31
      const x=(vertices[o]-sx/sy*h+6)*48, y=-(vertices[o+2]-sz/sy*h)*48
      if(k)ctx.lineTo(x,y)
      else ctx.moveTo(x,y)
    }
    ctx.fill()
  }
  // A small flock crosses the bay at different depths. The wing joint
  // weights are evaluated in the vertex shader on the same clock as the sea.
  for(let i=0;i<4;i++){
    const z=-37-i*5, y=5.6+rand()*3.1
    for(const side of [-1,1]){
      const v=point(0,y,z,3,i,0,.34,.43,.5)
      point(.13,y+.058,z+.27*side,3,i,.46,.85,.88,.89)
      point(-.14,y+.074,z+.31*side,3,i,.49,.6,.68,.78)
      point(-.32,y,z,3,i,0,.8,.85,.81)
      quad(v,v+1,v+2,v+3)
      point(-.13,y-.09,z+.68*side,3,i,1,.07,.12,.2)
      indices.push(v+1,v+4,v+2)
    }
  }
  return {shadow,geometry:new Map([['coast',{vertices:new Float32Array(vertices),indices:new Uint32Array(indices)}]])}
}
