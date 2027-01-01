// Work in (east, height, distance down the avenue), convert distance to -Z on upload.
export const TAU = Math.PI * 2
export const sub = (a,b) => a.map((x,i) => x-b[i])
export const add = (a,b,s=1) => a.map((x,i) => x+b[i]*s)
export const cross = ([x,y,z],[u,v,w]) => [y*w-z*v,z*u-x*w,x*v-y*u]
export function unit(v) { const l=Math.hypot(...v)||1; return v.map(x=>x/l) }
export function random(seed) {
  return () => ((seed = (Math.imul(1664525,seed)+1013904223)>>>0) / 4294967296)
}
export const tint = (c,k) => [16,8,0].reduce((v,i) => v*256+Math.round(Math.min(255,((c>>i)&255)*k)),0)

export class Mesh {
  constructor() {
    this.v=[]
    this.actor=0
    this.joint=0
    this.i=[]
    this.at(0,0,0)
  }
  at(x,y,d,yaw=0,grade=0) {
    this.x=x; this.y=y; this.d=d
    this.cos=Math.cos(yaw); this.sin=Math.sin(yaw); this.grade=grade
  }
  vertex([x,y,d],[a,b,c],color,kind) {
    const dz = d*this.cos-x*this.sin
    this.v.push(this.x+x*this.cos+d*this.sin,this.y+y+this.grade*dz,-this.d-dz,
      a*this.cos+c*this.sin,b,c*this.cos-a*this.sin,
      (color>>16)/255,((color>>8)&255)/255,(color&255)/255,kind+this.actor*1000+this.joint*40)
  }
  quad(a,b,c,d,col,k=0,n=null) {
    n ??= unit(cross(sub(b,a),sub(c,a)))
    const i=this.v.length/10
    this.vertex(a,n,col,k); this.vertex(b,n,col,k); this.vertex(c,n,col,k); this.vertex(d,n,col,k)
    this.i.push(i,i+1,i+2,i,i+2,i+3)
  }
  box(x,y,z,w,h,l,col,k=0) {
    const a=x-w/2,b=x+w/2,c=y-h/2,d=y+h/2,e=z-l/2,f=z+l/2
    this.quad([a,c,e],[a,d,e],[b,d,e],[b,c,e],col,k,[0,0,-1])
    this.quad([a,c,f],[b,c,f],[b,d,f],[a,d,f],col,k,[0,0,1])
    this.quad([a,c,e],[a,c,f],[a,d,f],[a,d,e],col,k,[-1,0,0])
    this.quad([b,c,e],[b,d,e],[b,d,f],[b,c,f],col,k,[1,0,0])
    this.quad([a,d,e],[a,d,f],[b,d,f],[b,d,e],col,k,[0,1,0])
    this.quad([a,c,e],[b,c,e],[b,c,f],[a,c,f],col,k,[0,-1,0])
  }
  rod(a,b,r,col,k=0,sides=6,end=r) {
    const axis=unit(sub(b,a))
    const u=unit(cross(axis,Math.abs(axis[1])>.95?[1,0,0]:[0,1,0])), v=cross(u,axis)
    const start=this.v.length/10
    for(let i=0;i<sides;i++){
      const t=i*TAU/sides
      const n=add(u.map(x=>x*Math.cos(t)),v,Math.sin(t))
      this.vertex(add(a,n,r),n,col,k)
      this.vertex(add(b,n,end),n,col,k)
      const p=start+i*2, q=start+((i+1)%sides)*2
      this.i.push(p,p+1,q,q,p+1,q+1)
    }
  }
  build() {
    return { vertices:new Float32Array(this.v), indices:this.v.length/10>65535?new Uint32Array(this.i):new Uint16Array(this.i) }
  }
}
