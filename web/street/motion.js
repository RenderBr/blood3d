// Deterministic 96-second choreography. Distances are metres, +d along the avenue.
import { TAU } from './mesh.js'
export const period=96
export const vehicles=11, walkers=8
const wrap=(t,length)=>((t%length)+length)%length
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
const smooth=u=>u*u*(3-2*u)
const signed=(t,length)=>wrap(t+length/2,length)-length/2

// Slow for the first intersection. Integrate the velocity so the wheels and chassis
// always agree, including on approach and while accelerating out of the junction.
function travel(t) {
  const a=Math.abs(t)
  return Math.sign(t)*(6.9*a-4.6*Math.atan(.59*a))
}
export function motion(seconds,ground) {
  const t=wrap(seconds,period),phase=TAU*t/period
  const cars=new Float32Array(vehicles*4), drive=new Float32Array(vehicles*4)
  function place(i,x,d,yaw,dist,braking=0,steer=0) {
    const dy=(ground(d+1.43)-ground(d-1.43))/2.86
    cars.set([x,ground(d),d,yaw],4*i)
    drive.set([dy,dist/.345,braking,steer],4*i)
  }
  // Alternating gaps let the turning car join the downhill stream.
  for(let i=0;i<9;i++){
    const inbound=i%2===0
    const arrival=inbound?5.9+19.2*(i/2):-5.7+24*((i-1)/2)
    const elapsed=wrap(t-arrival+(inbound?80:16),96)-(inbound?80:16)
    const dist=travel(elapsed)
    const x=(inbound?-2.04:2.04)+.135*Math.sin(phase*4+i*1.8)
    place(i,x,80+(inbound?-dist:dist),inbound?0:Math.PI,dist,
      smooth(clamp((elapsed+5)/2,0,1))*smooth(clamp(-elapsed,0,1)))
  }
  const a=signed(t,96)
  const turn=8.13-5.09*a-.42*Math.max(a-1.58,0)**2
  const radius=11.45, yaw=clamp(turn/radius,0,Math.PI/2)
  const x=-2.12+radius*(1-Math.cos(yaw))+Math.max(0,turn-radius*Math.PI/2)
  const d=69.33+radius*Math.sin(yaw)+Math.min(turn,0)
  place(9,clamp(x,-37,37),Math.max(-12,d),yaw,-turn,0,.245*smooth(clamp(turn,0,1))*smooth(clamp(18-turn,0,1)))
  const crossing=[12.6,33.2,54.1,78.6].map(s=>signed(t-s,96)).sort((a,b)=>Math.abs(a)-Math.abs(b))[0]
  place(10,clamp(crossing*5.6,-38,38),83.1,-Math.PI/2,crossing*5.6)
  const people=new Float32Array(walkers*4)
  for(let i=0;i<walkers;i++){
    const sign=i%2===0?1:-1, u=wrap(t/period+i*.371,1)
    const far=i>=4
    const start=far?91:12
    const direction=u<.5?1:-1
    const d=start+(1-Math.abs(2*u-1))*58
    // Turn on the sidewalk before reaching traffic. Two clear paths flank the trees.
    const x=sign*(i%4<2?9.27:7.68)
    const corner=wrap(2*u+.006,1)
    const spin=corner<.012?smooth(corner/.012):1
    const heading=direction>0?Math.PI*spin:Math.PI*(1-spin)
    people.set([x,ground(d)+.18,d,heading],i*4)
  }
  const dusk=smooth((1-Math.cos(phase))*.5)
  return {seconds:t,phase,dusk,cars,drive,people}
}

export function shot(world,aspect,t,ground) {
  const state=motion(t,ground)
  const p=state.phase
  const advance=10*(1-Math.cos(p)) + 3.7*Math.sin(3*p)
  const lift=2.1*(1-Math.cos(p*2))+.29*Math.sin(p*4)
  const yaw=.029*Math.sin(p*2)+.016*Math.sin(p*3)
  const pitch=Math.atan(lift/(80-advance))+.01*Math.sin(3*p)
  const camera=world.camera(aspect,[yaw,pitch,1-advance/80])
  const shift=-.144*advance
  camera.eye[1]+=shift
  for(let i=0;i<3;i++) camera.view[12+i]-=camera.view[4+i]*shift
  const zoom=1+.16*(1-Math.cos(3*p))
  camera.projection[0]*=zoom
  camera.projection[5]*=zoom
  return {...camera,...state}
}
