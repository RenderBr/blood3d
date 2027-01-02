import {readFileSync,statSync} from 'node:fs'
import {resolve} from 'node:path'
import {decodeReference} from '../web/reference.js'
import {check,keys,tuple} from './reference-fit.mjs'

export function localFile(file,limit) {
  const stat=statSync(file)
  check(stat.isFile()&&stat.size<=limit,'Expected a regular local file up to '+limit+' bytes.')
  return readFileSync(file)
}

function dimensions(buf) {
  if(buf.length>=24&&buf.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&buf.toString('ascii',12,16)==='IHDR') {
    return [buf.readUInt32BE(16),buf.readUInt32BE(20),'image/png']
  }
  if(buf[0]===255&&buf[1]===216) {
    let i=2
    while(i+9<buf.length&&buf[i]===255) {
      while(buf[i]===255) i++
      const id=buf[i++]
      if([192,193,194].includes(id)&&i+7<buf.length) return [buf.readUInt16BE(i+5),buf.readUInt16BE(i+3),'image/jpeg']
      if(i+2>buf.length||id===218) break
      const size=buf.readUInt16BE(i)
      if(size<2) break
      i+=size
    }
  }
  throw Error('Use a PNG or JPEG reference with intact dimensions.')
}

export async function decode(page,buf,same) {
  const [w,h,type]=dimensions(buf)
  check(w>=16&&h>=16&&w<=4096&&h<=4096&&w*h<=4194304,'Expected sides of 16–4096 pixels and at most 4,194,304 pixels.')
  const {width,height,pixels}=await page.evaluate(decodeReference,{type,bytes:buf.toString('base64')})
  check(width*height===w*h&&(!same||width===same.width&&height===same.height),'Mask and reference dimensions must match.')
  return {width,height,data:Buffer.from(pixels,'base64')}
}

function medianColor(data,pixels) {
  const channels=[new Uint32Array(256),new Uint32Array(256),new Uint32Array(256)]
  for(const p of pixels) for(let i=0;i<3;i++) channels[i][data[p*4+i]]++
  return channels.map(hist=>{
    let sum=0
    for(let i=0;i<256;i++) if((sum+=hist[i])>=pixels.length/2) return i
  })
}

// Automatic proposals for simple high-contrast references. Use masks for
// touching objects or a photograph with a varied background.
function components(image,background,floor) {
  const {width:w,height:h,data}=image
  const flags=new Uint8Array(w*h),stack=new Uint32Array(w*h),result=[]
  for(let i=0;i<flags.length;i++) {
    const d=c=>Math.max(Math.abs(data[4*i]-c[0]),Math.abs(data[4*i+1]-c[1]),Math.abs(data[4*i+2]-c[2]))
    if(data[4*i+3]>=128&&Math.min(d(background),d(floor))>34) flags[i]=1
  }
  let n
  function visit(i) {if(flags[i]) {flags[i]=0;stack[n++]=i}}
  for(let seed=0;seed<flags.length;seed++) if(flags[seed]) {
    n=0
    visit(seed)
    let border=false
    for(let cursor=0;cursor<n;cursor++) {
      const p=stack[cursor],x=p%w
      if(!x||x===w-1||p<w||p>=w*(h-1)) border=true
      if(x) visit(p-1)
      if(x<w-1) visit(p+1)
      visit(p-w);visit(p+w)
    }
    if(!border&&n>=Math.max(24,w*h*.0008)) result.push(stack.slice(0,n))
  }
  return result.sort((a,b)=>b.length-a.length).slice(0,16)
}

// Visible silhouette annotations use pixel-edge coordinates. Scan at
// pixel centers with even-odd filling so vertices cannot double count.
function polygonPixels(points,w,h) {
  check(Array.isArray(points)&&points.length>=3&&points.length<=256&&points.every(p=>tuple(p,2)&&
    p[0]>=0&&p[0]<=w&&p[1]>=0&&p[1]<=h),'Expected 3–256 in-frame polygon vertices.')
  const pixels=[]
  for(let y=.5;y<h;y++) {
    const crossings=[]
    for(let i=0;i<points.length;i++) {
      const [x0,y0]=points[i],[x1,y1]=points[(i+1)%points.length]
      if((y0>y)!==(y1>y)) crossings.push(x0+(x1-x0)*(y-y0)/(y1-y0))
    }
    crossings.sort((a,b)=>a-b)
    for(let i=0;i<crossings.length;i+=2) {
      for(let x=Math.ceil(crossings[i]-.5);x+.5<crossings[i+1];x++) pixels.push(Math.floor(y)*w+x)
    }
  }
  return pixels
}

export async function observations(page,image,hints,dir) {
  const {width:w,height:h,data}=image
  const row=y=>medianColor(data,Array.from({length:w},(_,x)=>w*y+x))
  const background=row(0),floor=row(h-1)
  const labels=new Uint8Array(w*h),items=[]
  const supplied=hints.objects
  if(supplied!==undefined) check(Array.isArray(supplied)&&supplied.length&&supplied.length<=32,'Supply 1–32 named objects.')
  const regions=supplied??components(image,background,floor)
  check(regions.length,'No separate foreground regions. Supply object boxes or masks in --hints.')
  for(const [index,region] of regions.entries()) {
    const hint=supplied?region:{id:'object-'+(index+1)}
    keys(hint,['id','kind','bbox','height_m','depth_m','mask','polygon'])
    const {id,height_m,depth_m}=hint
    check(typeof id==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(id)&&id!=='ground'&&!items.some(o=>o.id===id),'Use unique simple IDs other than ground.')
    for(const value of [height_m,depth_m]) if(value!==undefined) check(Number.isFinite(value)&&value>=.0001&&value<=10000,'Use positive dimensions in meters for '+id)
    let pixels=[],evidence
    if(!supplied) { pixels=region;evidence='segmentation' }
    else if(hint.polygon!==undefined) {
      check(hint.mask===undefined&&hint.bbox===undefined,'Choose one label source per object.')
      pixels=polygonPixels(hint.polygon,w,h)
      evidence='polygon'
    }
    else if(hint.mask!==undefined) {
      check(!hint.bbox&&typeof hint.mask==='string'&&hint.mask.length>0,'Supply a local mask or a bbox for '+id)
      const mask=await decode(page,localFile(resolve(dir,hint.mask),16*1024*1024),image)
      for(let i=0;i<labels.length;i++) if(mask.data[4*i]>=128&&mask.data[4*i+3]>=128) pixels.push(i)
      evidence='mask'
    } else {
      check(tuple(hint.bbox,4)&&hint.bbox.every(Number.isInteger),'Expected bbox [left,top,right,bottom] or mask for '+id)
      const [l,t,r,b]=hint.bbox
      check(l>=0&&t>=0&&r<=w&&b<=h&&r-l>=3&&b-t>=3,'Invalid bbox for '+id)
      for(let y=t;y<b;y++) for(let x=l;x<r;x++) {
        if(hint.kind==='sphere'&&((2*x+1-l-r)/(r-l))**2+((2*y+1-t-b)/(b-t))**2>1) continue
        pixels.push(y*w+x)
      }
      evidence=hint.kind==='sphere'?'ellipse proxy':'rectangle proxy'
    }
    check(pixels.length>=8,'Empty or tiny mask for '+id)
    let l=w,t=h,r=0,b=0
    for(const p of pixels) {
      check(!labels[p],'Overlapping labels for '+id+'. Provide disjoint visible masks.')
      labels[p]=index+1
      const x=p%w,y=Math.floor(p/w)
      l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x+1);b=Math.max(b,y+1)
    }
    const aspect=(r-l)/(b-t),fill=pixels.length/((r-l)*(b-t))
    const kind=hint.kind??(aspect>.8&&aspect<1.22&&fill<.89?'sphere':'box')
    check(['sphere','box'].includes(kind)&&!(kind==='sphere'&&depth_m!==undefined),'Use sphere or box. Only boxes accept depth_m.')
    items.push({id,kind,bbox:[l,t,r,b],height_m,depth_m,color:medianColor(data,pixels),evidence})
  }
  return {labels,items,background,floor}
}
