import { TAU, unit, tint } from './mesh.js'

const tires=0x141a21, trim=0x18212b, alloy=0xcad1cf
const palette=[0xf2eee3,0x39444b,0x20252e,0xebece6,0xa7b3ba,0x182734,0x889399,0xeeeae0,
  0x824141,0x516577,0xc9cdd0,0x233848,0x313336,0xe7e7de,0x606a69,0x15161c]

// Continuous filleted cross sections. The windshields slope between the belt line and roof.
function shells(m,rings,color,kind,detail) {
  const steps=detail?8:3, count=steps*4, base=m.v.length/10
  rings.forEach(([y,w,front,back,rad,tilt],j) => {
    for(let i=0;i<count;i++){
      const corner=Math.floor(i/steps)
      const a=(corner+Math.max(0,Math.min(1,((i%steps)-(detail&&corner%2?2:0))/(steps-(detail?3:1)))))*Math.PI/2
      const u=Math.cos(a),v=Math.sin(a), side=corner===0||corner===3?1:-1
      const x=side*(w-rad)+u*rad
      const z=(corner<2?back-rad:front+rad)+v*rad
      const n=unit([u,tilt*(.35+Math.abs(v)),v])
      // Crown the centre of the bonnet, windscreen and trunk across their width.
      const f=i%steps
      const end=corner===0||corner===2
      const span=w-rad
      const edge=steps-3
      let point=[x,y,z]
      if(detail&&end&&f>=edge){
        const t=(steps-1-f)/2, frontEnd=corner===2
        const k=frontEnd?-1:1
        point=[k*span*t,y+(1.-t*t)*.026,(frontEnd?front:back)+k*(1.-t*t)*.074]
      }else if(detail&&!end&&f<=2){
        const t=f/2,k=corner===1?1:-1
        point=[-k*span*t,y+(1.-t*t)*.026,(corner===1?back:front)+k*(1.-t*t)*.074]
      }
      m.vertex(point,n,color,kind)
      const p=base+j*count+i,q=base+j*count+(i+1)%count
      if(j) m.i.push(p,q,p-count,q,q-count,p-count)
    }
  })
}

function wheel(m,x,z,s,detail) {
  const c=.342
  m.rod([x-s*.2,c,z],[x,c,z],.345,tires,0,detail?24:10)
  const ring = (r,offset,color,kind=0) => {
    const p=[x+s*offset,c,z]
    const seg=detail?20:10
    for(let i=0;i<seg;i++){
      const a=TAU*i/seg,b=TAU*(i+1)/seg
      const at=t=>[p[0],c+r*Math.cos(t),z+r*Math.sin(t)]
      m.quad(p,at(a),at(b),p,color,kind,[s,0,0])
    }
  }
  ring(.345,0,tires)
  ring(.239,.004,alloy,4)
  if(!detail) return
  ring(.207,.008,trim)
  ring(.068,.014,alloy,4)
  for(let i=0;i<10;i++){
    const a=TAU*i/10
    m.rod([x+s*.012,c,z],[x+s*.013,c+.22*Math.cos(a),z+.22*Math.sin(a)],.022,alloy,4,4,.011)
  }
}

// The car faces local -distance. Parked traffic reverses on the other side of the street.
export function car(m,o,ground,rng) {
  const [x,y,d]=o.p, hero=o.id==='crossing'
  const moving=hero||o.id.startsWith('traffic-')||o.id==='side-traffic'
  if(moving)m.actor=hero?10:o.id==='side-traffic'?11:1+Number(o.id.slice(8))
  const yaw=hero?Math.atan2(o.world[8],o.world[0]):(x>0?Math.PI:0)+(rng()-.5)*.052
  const suv=rng()>.58 && !hero
  const w=hero?.965:.87+rng()*.114, length=hero?2.405:moving?2.29:2.12+rng()*.36
  const h=hero?o.dimensions[1]:(suv?1.56:1.337)+rng()*.178
  const body=hero?o.color:palette[Math.floor(rng()*palette.length)]
  const detail=d<115||moving, close=d<79||moving
  const slope=(ground(d+1)-ground(d-1))*.5
  if(!moving)m.at(x,y,d,yaw,slope)
  const box=m.box.bind(m)
  const rear=length-(suv?.31:.6), roofBack=rear-(suv?.362:.66)
  const belt=suv?.988:.887
  if(d>209&&!moving){
    box(0,.56,0,w*2,.79,length*2,body,2)
    box(0,.73,-length,.83,.23,.08,trim)
    box(0,1.19,.22,w*1.72,h-.83,2.65,0x374955,3)
    box(0,.18,0,w*1.85,.32,length*1.65,tires)
    return
  }
  box(0,.26,0,1.58,.29,length*1.67,0x101719)
  shells(m,[[.22,w-.13,-length+.12,length-.11,.25,-1.1],[.33,w-.041,-length,length,.33,-.38],
    [.445,w-.008,-length,length,.346,.19],[.515,w-.017,-length+.005,length-.008,.352,-.13],
    [.64,w-.015,-length+.034,length-.02,.46,.1],[.703,w,-length+.119,length-.092,.475,.47],
    [belt-.141,w-.018,-length+.202,length-.134,.39,.92],
    [belt-.094,w-.05,-length+.332,length-.159,.38,1.47],
    [belt-.036,w-.069,-length+.65,length-.21,.28,2.2],[belt,w-.087,-1.21,rear,.25,3.3]],
    body,2,detail)
  shells(m,[[belt,w-.093,-1.21,rear,.25,.15],[belt+.077,w-.104,-1.085,rear-.057,.24,.49],
    [h-.198,w-.171,-.531,roofBack+.146,.27,.47],[h-.139,w-.213,-.428,roofBack+.049,.238,.73],[h-.098,w-.228,-.34,roofBack,.225,1.16]],0x243948,3,detail)
  shells(m,[[h-.098,w-.228,-.34,roofBack,.225,1.15],[h-.02,w-.345,-.18,roofBack-.18,.22,3.0],
    [h,w-.52,.118,roofBack-.345,.115,7.],[h+.004,.03,.31,.48,.015,18]],body,2,detail)
  for(const s of [-1,1]){
    for(const z of [-length+.83,length-.8]){
      if(close){
        for(let i=0;i<16;i++){
          const angle=i=>-.28+i*(Math.PI+.56)/16
          const pt=t=>[s*(w+.018),.342+.39*Math.sin(t),z+.39*Math.cos(t)]
          m.rod(pt(angle(i)),pt(angle(i+1)),.033,suv?0x21252c:body,suv?0:2,5)
          const hub=[s*(w+.017),.342,z]
          m.quad(hub,pt(angle(i)),pt(angle(i+1)),hub,tires,0,[s,0,0])
        }
      }
      if(moving)m.joint=z<0?1:2
      wheel(m,s*(w+.044),z,s,close)
      m.joint=0
    }
    for(const [z0,z1,col,r] of [[-1.12,-.31,body,.044],[.21,.21,trim,.049],[rear-.09,roofBack-.12,body,.087]]){
      m.rod([s*(w-.108),belt,z0],[s*(w-.227),h-.071,z1],r,col,2)
    }
    m.rod([s*(w-.081),belt,-1.15],[s*(w-.081),belt,rear-.01],.015,alloy,4,4)
    box(s*(w+.028),belt+.089,-.897,.238,.12,.178,body,2)
    box(s*(w+.044),belt+.086,-.799,.19,.093,.018,trim)
    if(close){
      box(s*w,.248,0,.078,.125,2.23,trim)
      box(s*(w+.034),.307,0,.011,.017,2.186,alloy,4)
      box(s*(w-.057),belt+.012,-.86,.165,.118,.086,trim)
      box(s*(w+.026),belt+.092,-.97,.197,.018,.046,0xf3e5d9,4)
      for(const [z0,z1] of [[-1.125,-.32],[.076,.076],[roofBack+.38,roofBack-.074]]){
        m.rod([s*(w-.079),belt+.023,z0],[s*(w-.22),h-.094,z1],.019,trim,0,5)
      }
      m.rod([s*(w-.221),h-.09,-.295],[s*(w-.221),h-.09,roofBack-.13],.021,trim)
      for(const z of [.103,1.07]){
        box(s*(w-.025),belt-.134,z,.04,.037,.17,alloy,4)
        m.rod([s*w,.35,z+.12],[s*(w-.054),belt-.025,z+.12],.007,trim,0,3)
      }
      if(suv){
        m.rod([s*.55,h+.038,-.16],[s*.55,h+.038,roofBack-.18],.029,trim)
        for(const z of [-.13,roofBack-.21]) box(s*.55,h,z,.08,.07,.14,trim)
      }
    }
    // Lamps wrap around both fenders.
    for(const dir of [-1,1]){
      const red=dir>0, col=red?0xb82122:0xc6d3db
      const cy=red?belt-.171:.689
      const z=dir*(length-(red?.071:.048))
      box(s*(w-.347),cy,z,.402,.105,.077,col,red?8:4)
      box(s*(w-.34),cy+.046,z+dir*.031,.362,.029,.023,red?0xff4e36:0xffedcc,moving?(red?14:13):8)
      if(close){
        for(let k=0;k<2;k++){
          const xx=s*(w-.29-k*.14)
          box(xx,cy-.014,z+dir*.042,.086,.061,.022,red?0xd22116:0xe4e8ed,moving?(red?14:13):red?8:4)
        }
        box(s*(w-.165),cy-.012,z+dir*.034,.057,.101,.032,0xe09a41,hero&&s>0?15:8)
      }
      box(s*(w-.086),cy,z-dir*.187,.121,.137,.31,col,red?8:4)
      box(s*(w-.22),.354,dir*(length-.02),.18,.048,.054,red?0xb02b19:trim)
    }
  }
  box(0,.55,-length-.069,w*.9,.273,.045,trim)
  box(0,.35,-length-.057,.99,.085,.053,tires)
  if(close){
    for(const s of [-1,1]){
      const bumper=s*(w-.29)
      box(bumper,.398,-length+.022,.23,.125,.066,trim)
      box(bumper,.409,-length-.019,.145,.031,.022,alloy,4)
      m.rod([s*.076,belt+.046,-1.148],[s*.627,belt+.048,-1.113],.011,trim,0,5)
      m.rod([s*.63,.223,length-.181],[s*.63,.223,length+.027],.052,alloy,4,12)
      box(s*.63,.223,length+.033,.073,.074,.009,tires)
    }
    box(0,.696,-length-.061,.831,.019,.055,alloy,4)
    box(0,.517,length+.057,.48,.218,.066,trim)
  }
  if(detail){
    box(0,.183,-length+.18,1.56,.058,.21,tires)
    box(0,belt-.162,length-.17,1.19,.148,.091,body,2)
    box(0,belt+.05,rear-.008,1.34,.033,.14,trim)
    box(0,h-.079,roofBack+.035,1.32,.051,.159,body,2)
    box(0,h-.1,roofBack+.118,.47,.032,.036,0xd8402a,moving?14:8)
    for(let i=0;i<5;i++) box(0,.448+.055*i,-length-.097,.78,.012,.018,0x68757b,4)
    for(const s of [-1,1]) {
      box(0,.49,s*(length+.097),.352,.174,.027,0xd8d5c5)
      box(0,.725,s*(length-.026),.102,.056,.058,alloy,4)
      for(let i=0;i<6;i++) box(-.124+.05*i,.49,s*(length+.112),.018,.065,.004,trim)
    }
    box(0,.29,length,1.38,.097,.043,trim)
    box(0,belt-.04,length-.151,1.42,.029,.071,alloy,4)
  }
  if(hero){
    box(0,h+.07,.304,1.09,.092,.84,trim)
    box(0,h+.148,.304,.88,.099,.6,body,2)
    m.rod([0,h+.13,.26],[0,h+.37,.26],.19,trim,3,16)
    box(0,h+.37,.26,.38,.045,.37,body)
  }
}
