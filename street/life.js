import {TAU,random} from './mesh.js'
import { walkers } from './motion.js'

// Local joint meshes. The vertex shader bends each leg and counter-swings its arm.
function person(m,i){
  const clothes=[0x985336,0x375366,0x3f4546,0xe5b98e,0x26334c,0x958775,0x66504c,0x35465f]
  const skin=[0xba7d5f,0x8d5c44,0xd7a37b,0xb98062][i%4]
  const shirt=clothes[i],pants=i%3===0?0x435468:0x282c36
  m.rod([0,.79,0],[0,1.37,0],.158,shirt,0,10,.204)
  m.rod([0,1.37,0],[0,1.48,0],.204,shirt,0,10,.087)
  m.rod([0,1.44,0],[0,1.57,0],.071,skin)
  m.rod([0,1.52,-.022],[0,1.715,-.024],.084,skin,0,9,.11)
  m.rod([0,1.673,-.02],[0,1.76,-.019],.12,0x352c28,0,9,.071)
  m.rod([0,1.76,-.019],[0,1.788,-.021],.071,0x352c28,0,9,.001)
  if(i%3===1)m.box(0,1.173,.167,.326,.427,.208,0x45382e)
  for(const s of [-1,1]){
    m.joint=s<0?1:2
    m.rod([s*.084,.87,0],[s*.09,.47,0],.087,pants,0,7,.071)
    m.joint+=2
    m.rod([s*.09,.47,0],[s*.09,.079,0],.07,pants,0,7,.048)
    m.box(s*.09,.057,-.049,.127,.106,.238,0x292929)
    m.joint=s<0?5:6
    m.rod([s*.17,1.389,0],[s*.206,1.059,.053],.075,shirt,0,6,.061)
    m.rod([s*.206,1.059,.053],[s*.215,.819,-.085],.061,shirt,0,6,.04)
    m.rod([s*.215,.82,-.085],[s*.215,.708,-.106],.046,skin)
  }
}
export function life(batch){
  for(let i=0;i<walkers;i++)batch('walker-'+i,m=>{m.actor=12+i;person(m,i)})
  batch('gulls',m=>{
    const r=random(1018)
    for(let i=0;i<9;i++){
      m.actor=20+i
      const grey=0x716a62
      m.rod([-.32,0,0],[.19,0,0],.013,grey,0,6,.082)
      m.rod([.19,0,0],[.38,.023,0],.082,grey,0,6,.011)
      for(const s of [-1,1]){
        m.quad([-.11,0,0],[.15,0,0],[.083,.08,s*.41],[-.114,.046,s*.38],grey)
        m.quad([-.114,.046,s*.38],[.083,.08,s*.41],[-.16,r()*.04,s*.78],[-.17,0,s*.66],grey)
      }
    }
  })
}
