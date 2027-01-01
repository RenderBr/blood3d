import { TAU, add, unit, tint, random, Mesh } from './mesh.js'
import { life } from './life.js'
import { car } from './cars.js'

function tree(m,o,r) {
  const [x,y,d]=o.p,h=o.size, near=d<125
  m.at(x,y+.16,d)
  const stick=0x44352b
  const height=h*.68
  m.rod([0,0,0],[-.15,height,.2],h*.023,stick,10,9,.106)
  const leaves=[0x304234,0x344831,0x395338,0x4a592b,0x395644,0x485b41]
  const base=leaves[Math.floor(r()*leaves.length)]
  // Index boundaries allow the visibility compiler to keep the branch and
  // canopy shell while varying individual leaf density. No RNG changes.
  m.branches=[]
  const clusters=near?65:d<235?19:10
  for(let b=0;b<clusters;b++){
    const leaves=[]
    const a=b*2.4, f=r(), spread=h*(.092+.188*r())*(1-f*f*.7)
    const center=[Math.cos(a)*spread,h*(.398+f*.52),Math.sin(a)*spread]
    const fork=[center[0]*.38,center[1]*.735,center[2]*.43]
    m.rod([-.1,h*(.24+f*.39),0],fork,h*.009,stick,10,5,h*.006)
    m.rod(fork,center,h*.007,stick,10,5,.024)
    const yellow=(b%7===1||r()>.895)
    const color=yellow?0xb76124:tint(base,.82+f*.28)
    for(let j=0;j<(near?5:2);j++){
      const radius=(.027+r()*.055)*h*(near?1:1.56)
      const q=add(center,[r()-.5,r()-.5,r()-.5],radius*1.92)
      const twig=m.i.length
      if(near){
        m.rod(center,q,.032,stick,10,4,.008)
        for(let z=0;z<3;z++){
          const end=add(q,[Math.cos(z*2+a),.48,Math.sin(z*2+a)],radius*.74)
          m.rod(q,end,.024,stick,10,4,.005)
        }
      }
      const col=tint(color,(.53+r()*.68)*(.9+f*.37))
      const rows=near?5:3,cols=near?8:5
      const shell=m.i.length, first=m.v.length/10
      for(let l=0;l<=rows;l++){
        const el=Math.PI*(l/rows-.5)
        for(let i=0;i<cols;i++){
          const t=i*TAU/cols
          const n=[Math.cos(el)*Math.sin(t),Math.sin(el),Math.cos(el)*Math.cos(t)]
          m.vertex(add(q,n,radius*(.33+r()*.27)),n,tint(col,.47+r()*.88),5)
          const p=first+l*cols+i,next=first+l*cols+(i+1)%cols
          if(l) m.i.push(p,next,p-cols,next,next-cols,p-cols)
        }
      }
      const count=near?(d<80?306:148):d<220?41:9
      leaves.push({twig,shell,first,rows,cols,offset:m.i.length,count,scale:near?1:2.8})
      for(let l=0;l<count;l++){
        const n=unit([r()-.5,r()-.5,r()-.5])
        const p=add(q,n,radius*(.42+r()*.64))
        const sz=(.016+r()*.058)*(near?1:2.8)
        const roll=r()*TAU
        const u=[sz*Math.cos(roll),sz*Math.sin(roll),sz*(r()-.5)]
        const v=[-sz*.61*Math.sin(roll),sz*.61*Math.cos(roll),sz*(r()-.5)]
        const normal=unit(add(n,[r()-.5,r()-.5,r()-.5],1.4))
        m.quad(add(p,u),add(p,v),add(p,u,-.9),add(p,v,-.9),tint(col,.56+r()*1.14),5,normal)
      }
    }
    m.branches.push({end:m.i.length, leaves})
  }
}

function building(m,o,r) {
  const [x,y,d]=o.p, s=Math.sign(x), near=d<165
  const h=o.size*(d<70?.94:d>190?.86:1),w=11.1,l=10.5, start=Math.abs(x)+r()*1.03
  m.at(s*start,y+.2,d,s<0?Math.PI:0)
  const body=[0xb8bbad,0xe3caba,0x93a2aa,0xc7d3d1,0xbe8a70,0xe6d7bd,0xaeada1,0xf5ebdf][Math.floor(r()*8)]
  const trim=tint(body,1.19), dark=tint(body,.48)
  const box=m.box.bind(m)
  const siding=r()>.59?19:r()>.47?18:20
  box(w/2,h/2-1,0,w,h+2,l,body,siding)
  box(w/2,h,0,w+.43,.29,l+.41,trim)
  box(w/2,h-.4,0,w+.24,.14,l+.2,dark)
  box(w/2,h+.36,0,w,.51,l,body)
  box(w/2,h+.68,0,w+.22,.12,l+.18,trim)
  box(3+r()*4,h+1.04,1,2.5+r()*3,1.9,3.2,body)
  box(2,h+.98,-2.3,.82,2.13,.8,dark)
  box(2,h+2.04,-2.3,.91,.16,.91,trim)
  if(d>240) return
  if(d>72&&d<110){
    m.box(w*.49,h+1.31,0,w*.88,2.34,l*.85,body)
    m.box(w*.49,h+2.49,0,w*.9,.16,l*.87,dark)
    m.box(w*.49,h+2.64,0,w*.92,.12,l*.89,trim)
  }
  if(d<160&&r()>.46){
    // Sloping gables facing the avenue and a recessed triangular attic window.
    const top=[-.19,h+3.04,0]
    for(const side of [-1,1]){
      const e=[-.19,h+.51,side*5.56]
      m.quad(top,e,[11.8,e[1],e[2]],[11.8,h+3.04,0],0x624944)
      m.quad([-.17,h+.52,0],top,e,e,body)
      m.rod(top,e,.103,trim)
    }
    box(-.241,h+1.42,0,.023,1.01,1.64,trim)
    box(-.264,h+1.42,0,.023,.83,1.47,0x354347,9)
  }
  const floors=Math.max(2,Math.round(h/3.45))
  const bay=near&&r()>.38
  for(let j=0;j<floors;j++){
    const a=.24+h/floors*(j+.5)
    box(-.04,a-1.55,0,.16,.145,l,trim)
    for(let k=0;k<5;k++){
      const z=(k-2)*2.04
      const glass=tint(0x344754,.64+r()*.7)
      const depth=bay&&j>0&&k!==2?.62:0
      if(depth) box(-.31,a,z,.62,h/floors,2.04,body,siding)
      box(-.055-depth,a,z,.12,2.12,1.36,trim)
      box(-.123-depth,a,z,.041,1.94,1.18,glass,9)
      if(near) {
        box(-.168-depth,a-1.06,z,.33,.116,1.62,trim)
        box(-.16-depth,a,z,.05,.087,1.2,trim)
        box(-.16-depth,a+.49,z,.044,.95,.06,trim)
        if(j===0&&k===2) box(-.16,1.22,z,.15,2.44,1.4,dark)
      }
      const side=s>0?-1:1
      if(near||d>149) {
        box(1.2+k*1.98,a,side*(l/2+.015),1.29,1.99,.096,trim)
        box(1.2+k*1.98,a,side*(l/2+.072),1.13,1.83,.042,glass,9)
        box(1.2+k*1.98,a+.29,side*(l/2+.116),1.18,.074,.046,trim)
        box(1.2+k*1.98,a-.96,side*(l/2+.025),1.48,.126,.35,trim)
        if(near){
          box(1.2+k*1.98,a,side*(l/2+.11),.054,1.84,.058,trim)
          box(1.2+k*1.98,a+1.03,side*(l/2+.085),1.52,.129,.28,trim)
          if(r()>.8)box(1.2+k*1.98,a-.68,side*(l/2+.22),.76,.43,.47,0x8d9289)
        }
      }
    }
  }
  if(near&&s===1&&d>43&&d<86){
    // Steel fire escape along the exposed end wall.
    for(let j=1;j<floors;j++){
      const floor=j*h/floors+.44
      box(2.34,floor,-6,3.42,.09,1.36,0x4c4b46)
      box(2.34,floor+1,-6.67,3.42,.06,.053,0x393e40)
      for(let b=0;b<17;b++) box(.67+b*.205,floor+.52,-6.67,.035,1,.035,0x383e40)
      if(j>1)for(const x of [.97,1.41])m.rod([x,floor,-6.16],[x+1.74,floor-h/floors,-6.16],.042,0x303736)
    }
  }
  if(near){
    for(let j=0;j<3;j++) box(-.12-j*.31,.36-j*.118,.13,.35,.73-j*.236,1.68,0x9b988e)
    box(-.15,.28,-4.14,.31,.55,.66,0x657073)
    m.rod([-.11,0,4.86],[-.11,h,4.86],.064,dark)
    for(let j=0;j<17;j++){
      const z=-5+j*.62
      box(-.168,h-.28,z,.34,.29,.135,trim)
    }
    for(let k=0;k<2;k++){
      const sign=k===0?-1:1
      const cloth=[0x77533d,0x33524e,0x74453c,0x243844][Math.floor(r()*4)]
      const a=sign*3.12
      if(d<64||r()>.58){
        m.quad([-.18,2.98,a-1.8],[-.18,2.98,a+1.8],[-1.22,2.58,a+1.8],[-1.22,2.58,a-1.8],cloth)
        box(-1.208,2.476,a,.041,.216,3.6,cloth)
        box(-1.235,2.412,a,.024,.031,3.6,0xcab9a4)
      }
    }
    m.rod([4,h+.56,3],[4,h+4.22,3],.024,dark)
    for(let j=0;j<4;j++)m.rod([3.25,h+4-j*.257,3],[4.75,h+4-j*.257,3],.018,dark)
  }
}

function wire(m,a,b,sag,r=.017) {
  let last=a
  for(let i=1;i<=12;i++){
    const t=i/12,p=a.map((v,j)=>v+(b[j]-v)*t)
    p[1]-=4*t*(1-t)*sag
    m.rod(last,p,r,0x302b2c,0,4)
    last=p
  }
}

function pole(m,o) {
  const [x,y,d]=o.p, s=Math.sign(x), col=0x485351
  m.at(x,y,d)
  m.rod([0,0,0],[0,o.size+.5,0],.172,col,0,9,.092)
  m.box(0,.63,0,.45,1.26,.45,0x515c55)
  m.box(0,3.48,-.176,.545,.87,.066,0xeedfc7)
  m.box(0,3.77,-.219,.52,.103,.03,0xa34030)
  for(let i=0;i<4;i++) m.box(0,3.56-i*.111,-.217,.38,.022,.024,0x314548)
  if(d<30)return
  wire(m,[0,9.19,0],[-s*3.44,9.86,0],-.39,.053)
  m.box(-s*3.45,9.8,0,.71,.19,.39,0x464d50)
  m.box(-s*3.45,9.69,0,.55,.081,.35,0xffefcd,17)
}

function stop(m,o) {
  m.at(...o.p)
  m.rod([0,0,0],[0,3.3,0],.049,0x787a73)
  for(const [z,rad,col] of [[0,.537,0x292d2e],[-.02,.509,0xf0e8d4],[-.04,.46,0xde1028]]) {
    const corner=i=>[rad*Math.sin((i+.5)*TAU/8),2.94+rad*Math.cos((i+.5)*TAU/8),z]
    for(let i=0;i<8;i++) m.quad([0,2.94,z],corner(i),corner(i+1),[0,2.94,z],col,8,[0,0,-1])
  }
  const letters=['111100111001111','111010010010010','111101101101111','111101111100100']
  letters.forEach((letter,k)=>[...letter].forEach((c,i)=>{
    if(c==='1') m.box((k*4+i%3-7)*.048,3.04-Math.floor(i/3)*.05,-.055,.049,.051,.01,0xfff8e5,8)
  }))
}

function avenue(m,knots,ground) {
  m.quad([-520,-170,1080],[520,-170,1080],[520,560,1080],[-520,560,1080],0xf8dfcb,6)
  for(let i=1;i<knots.length;i++){
    const [a,b]=[knots[i-1],knots[i]], intersection=[2,4,6].includes(i)
    const width=intersection?35:7.21
    const strip=(left,right,y,col,k)=>m.quad([left,ground(a)+y,a],[right,ground(a)+y,a],[right,ground(b)+y,b],[left,ground(b)+y,b],col,k,[0,1,0])
    strip(-width,width,0,0x9a928e,1)
    if(intersection) continue
    for(const s of [-1,1]){
      strip(7.2*s,16*s,.18,0xada699,7)
      for(const end of [a,b]){
        const h=ground(end)
        m.quad([7.2*s,h,end],[16*s,h,end],[16*s,h+.181,end],[7.2*s,h+.181,end],0x827b6c)
      }
      m.quad([7.2*s,ground(a),a],[7.2*s,ground(a)+.18,a],[7.2*s,ground(b)+.18,b],[7.2*s,ground(b),b],0x827c73)
      if(i===1){
        m.quad([9.8*s,ground(a)-.12,a],[9.8*s,ground(a)+1.15,a],[9.8*s,ground(b)+1.15,b],[9.8*s,ground(b)-.12,b],0xb1a494,7)
        for(const h of [1.2,1.65,2.21]) m.rod([9.8*s,ground(a)+h,a],[9.8*s,ground(b)+h,b],.051,0x42504e)
        for(let d=20;d<73;d+=1.48) m.rod([9.8*s,ground(d)+1.1,d],[9.8*s,ground(d)+2.22,d],.045,0x495250)
      }
    }
  }
  for(let i=0;i<15;i++){
    const a=i===0?21.25:19+i*30,b=49+i*30, y=ground(a)+10.6
    if(i===1){
      for(const s of [-1,1])wire(m,[s*8.5,y+.36,a+5],[s*4.4,y+.2,a],.17,.017)
    }
    wire(m,[-8.5,y+.51,a],[8.5,y+.51,a],.57,.016)
    for(const x of [-3.84,-2.68,2.68,3.84]){
      const top=height=>height+10.54+.57*(x/8.5)**2
      wire(m,[x,top(ground(a)),a],[x,top(ground(b)),b],.192,.014)
      m.rod([x,top(ground(a))-.06,a],[x,top(ground(a))+.112,a],.055,0x24262a)
      m.box(x,top(ground(a)),a,.2,.04,.16,0x302a29)
    }
  }
}

export function streetGeometry(scene) {
  const objects=scene.objects.map(o=>({...o,p:[o.world[12],o.world[13],-o.world[14]],size:o.world[0]}))
  const knots=objects.filter(o=>o.id.startsWith('grade')).map(o=>o.p)
  function ground(d) {
    const i=knots.findIndex(p=>p[2]>=d)
    if(i<=0) return i===0?knots[0][1]:knots.at(-1)[1]
    const a=knots[i-1], b=knots[i]
    return a[1]+(d-a[2])*(b[1]-a[1])/(b[2]-a[2])
  }
  const geometry=new Map(),draws=[]
  const matrix=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])
  function batch(id,build) {
    const m=new Mesh()
    build(m)
    geometry.set(id,{...m.build(),branches:m.branches})
    draws.push({shape:id,id,color:[1,1,1],matrix})
  }
  batch('avenue',m=>avenue(m,knots.map(p=>p[2]),ground))
  batch('skyline',m=>{
    const r=random(76211)
    for(let i=0;i<270;i++){
      const d=540+r()*356,x=(r()-.5)*410
      const height=46+Math.sin(x*.13)*5+r()*13+(d-540)*.051
      m.box(x,height/2-3,d,6+r()*17,height,14,tint(0x918677,.7+r()*.6),11)
    }
    for(let i=0;i<8;i++) m.box(111,58+i*2.3,744,32-i*1.96,20,23,0x5a4531,11)
    for(let i=0;i<150;i++){
      const x=r()*276-138,d=501+r()*82,h=33+6*Math.sin(x*.06)+r()*8
      m.box(x,h*.5,d,7+r()*9,h,13,tint(0x887d68,.85+r()*.26))
      for(let j=0;j<5;j++) m.box(x-4+j*1.7,h,d,1+r()*3,r()*4,4,0x62614f)
    }
    for(let i=0;i<43;i++){
      const x=(r()-.5)*145,d=274+r()*110
      if(Math.abs(x)<24)continue
      const height=9+r()*12
      m.box(x,height/2,d,12+r()*15,height,12,tint(0xa9a294,.65+r()*.58),11)
      m.box(x,height+.46,d,15,1.,13,0x897867)
      for(let j=0;j<4;j++)m.box(x+j*2-3,height+.63+r(),d,1+r()*3,2,2,0x655e55)
    }
  })
  batch('hills',m=>{
    const r=random(4582)
    for(let i=0;i<340;i++){
      const x=r()*260-130,d=493+r()*138
      const h=39+Math.sin(x*.107)*2.5+Math.cos(x*.04)*5+r()*5+(d-493)*.069
      m.at(x,h-6,d)
      for(let b=0;b<7;b++){
        const z=r()*5,dx=r()*8-4
        m.rod([dx,-1,z],[dx,4+r()*4,z],1.92,0x3d4a31,5,6,.42+r())
      }
    }
  })
  for(const o of objects) {
    const r=random([...o.id].reduce((n,c)=>Math.imul(n,31)+c.charCodeAt(0),2722))
    if(o.id.startsWith('grade')) continue
    if(o.id.startsWith('park')||o.id.startsWith('house')) {r();r();r()}
    batch(o.id,m=>{
      if(o.id.startsWith('house')) building(m,o,r)
      else if(o.id.startsWith('tree')) tree(m,o,r)
      else if(o.id.startsWith('pole')) pole(m,o)
      else if(o.id==='stop') stop(m,o)
      else car(m,o,ground,r)
    })
  }
  batch('side-traffic',m=>car(m,{id:'side-traffic',p:[0,0,0]},ground,random(546)))
  life(batch)
  return {geometry,draws,ground}
}
