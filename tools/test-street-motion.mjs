import assert from 'node:assert/strict'
import { motion,period,vehicles } from '../web/street/motion.js'

const ground=d=>-.144*d
assert.deepEqual(motion(0,ground),motion(period,ground))
assert.deepEqual(motion(-1,ground),motion(period-1,ground))
assert.equal(motion(period/2,ground).dusk,1)

// Check oriented bounding rectangles on the road plane at film cadence.
function separated(a,b) {
  const axes=t=>[[Math.cos(t),-Math.sin(t)],[Math.sin(t),Math.cos(t)]]
  const dot=(v,w)=>Math.abs(v[0]*w[0]+v[1]*w[1])
  const delta=[a[0]-b[0],a[2]-b[2]]
  const u=axes(a[3]),v=axes(b[3])
  const radius=(basis,w)=>1.08*dot(basis[0],w)+2.51*dot(basis[1],w)
  return [...u,...v].some(w=>dot(delta,w)>radius(u,w)+radius(v,w))
}
for(let i=0;i<period*30;i++){
  const {cars,drive,people}=motion(i/30,ground)
  assert(cars.every(Number.isFinite)&&drive.every(Number.isFinite)&&people.every(Number.isFinite))
  for(let j=0;j<vehicles;j++){
    const a=cars.subarray(4*j,4*j+4)
    if(Math.abs(a[0])>28||a[2]<0)continue
    assert(Math.abs(ground(a[2])-a[1])<.00002)
    for(let k=j+1;k<vehicles;k++){
      const b=cars.subarray(4*k,4*k+4)
      if(Math.abs(a[2]-b[2])<6)assert(separated(a,b),'Traffic overlap at frame '+i)
    }
  }
}
console.log('Street loop, grade and traffic clearances passed at 30 fps')
