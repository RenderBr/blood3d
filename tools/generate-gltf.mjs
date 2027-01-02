// Rebuild the original camera fixture with the project's pinned Chromium.
// No external geometry, images, fonts or network requests are needed.
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

function paintAtlas() {
  const image = Object.assign(document.createElement('canvas'),{width:1024,height:1024})
  const ctx = image.getContext('2d')
  function rect(x,y,w,h,color) {
    ctx.fillStyle = color
    ctx.fillRect(x,y,w,h)
  }
  function disk(x,y,r,color) {
    ctx.fillStyle=color
    ctx.beginPath()
    ctx.arc(x,y,r,0,Math.PI*2)
    ctx.fill()
  }
  function radial(x,y,r,...colors) {
    const gradient = ctx.createRadialGradient(x,y,0,x,y,r)
    colors.forEach((c,i)=>gradient.addColorStop(i/(colors.length-1),c))
    disk(x,y,r,gradient)
  }
  rect(0,0,1024,1024,'#171c25')
  rect(0,0,652,392,'#ede6ca')
  for (let y=8;y<392;y+=4) rect(0,y,652,1,'#84736218')
  rect(0,98,652,253,'#4a2826')
  rect(0,103,652,242,'#d75427')
  for (let y=106;y<344;y+=6) for(let x=0;x<651;x+=6) {
    const u=x+y%12/2
    disk(u,y,1.9,'#a02e18')
    disk(u,y+1,1.5,'#f97644')
  }
  rect(0,103,652,5,'#fd9553')
  rect(0,336,652,8,'#b43710')
  rect(0,372,652,28,'#2a3038')
  // Three enameled stripes and four flush screws on the fascia.
  for (const [i,color] of ['#b6f8da','#ffcf54','#fff7e6'].entries()) rect(515+i*14,103,14,241,color)
  for (const x of [36,612]) for (const y of [52,311]) {
    radial(x,y,9,'#dddac4','#b9ae95','#3e454b')
    rect(x-5,y-1,10,2,'#625b52')
  }
  // A stepped sunburst, engraved dial ticks and a reflected studio light.
  const x=256,y=676
  radial(x,y,250,'#223347','#0b1e34','#404959','#0b1016')
  for(let i=0;i<96;i++) {
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(i*Math.PI/48)
    rect(-2,212,4,i%8===0 ? 22 : 10,i===0 ? '#ff8235' : '#d7d8cc')
    ctx.restore()
  }
  radial(x,y,189,'#9dcff1','#459bd7','#6671b6','#273d80','#0e1e3a','#35b0ad','#36577f','#121d28')
  radial(x,y,144,'#050810','#15334c','#253b70','#4a3599','#269a9c')
  for(let i=0;i<9;i++) {
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(i*Math.PI*2/9)
    ctx.beginPath()
    ctx.moveTo(-65,38)
    ctx.lineTo(50,38)
    ctx.lineTo(0,128)
    ctx.fillStyle='#0f1837ad'
    ctx.fill()
    ctx.restore()
  }
  radial(x,y,72,'#050612','#0c162e','#0c1326')
  disk(x-58,y-64,37,'#75eeff88')
  disk(x-73,y-78,20,'#e7fffae0')
  disk(x+53,y+62,17,'#b5f3ffa5')
  disk(x+20,y+70,8,'#ffffff70')
  // Palette, shutter dial, recessed viewfinder and bright ridged flash.
  for (const [i,c] of ['#efe8d7','#15202f','#cdaf7b','#465161','#ff4727','#262e39'].entries()) {
    rect(680+i*56,0,56,72,c)
  }
  rect(680,96,304,148,'#162030')
  rect(692,108,280,124,'#7e8c96')
  for(let j=0;j<20;j++) rect(696+j*14,112,9,116,j%2===0?'#fcf7dd':'#c3dee9')
  rect(704,154,254,28,'#fffbea')
  radial(836,394,122,'#343b47','#4d596a','#202734','#1d2431','#d1c5aa')
  for(let i=0;i<36;i++) {
    ctx.save()
    ctx.translate(836,394)
    ctx.rotate(i*Math.PI/18)
    rect(-2,85,4,i%3===0 ? 22 : 10,i===0 ? '#ff7733' : '#f9eed4')
    ctx.restore()
  }
  rect(680,562,305,141,'#0b1125')
  rect(696,577,272,111,'#29466d')
  rect(702,582,135,55,'#82c0d4')
  rect(702,582,56,55,'#e3faf7')
  for(let i=0;i<96;i++) rect(6+i*10,960,6,64,'#475161')
  return image.toDataURL().split(',')[1]
}

const browser=await chromium.launch()
let atlas
try {
  const page=await browser.newPage()
  atlas=Buffer.from(await page.evaluate(paintAtlas),'base64')
} finally { await browser.close() }

const parts = [], bufferViews=[], accessors=[]
let length=0
function append(bytes,options={}) {
  const data=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes.buffer)
  const view={buffer:0,byteOffset:length,byteLength:data.length,...options}
  const pad=Buffer.alloc((-data.length)&3)
  parts.push(data,pad)
  length+=data.length+pad.length
  return bufferViews.push(view)-1
}
function accessor(spec) { return accessors.push(spec)-1 }

const ivory=[708,36],black=[764,36],brass=[820,36],steel=[876,36],red=[932,36],onyx=[988,36]
const plate=[6,6,640,380], glass=[8,428,496,496], top=[716,274,240,240]
const stripes=(u,v)=>[8+u*940,970+v*40]
const side=(_,v)=>[17,6+380*v]

// Extrude a rounded rectangle or circular profile along +Z. Face and wall
// vertices are distinct for hard normals and separate UV islands.
function primitive(material,build,sparse=false) {
  const points=[],normals=[],uv=[],indices=[]
  function vertex(x,y,z,n,sample) {
    points.push(x,y,z)
    normals.push(...n)
    uv.push(sample[0]/1024,sample[1]/1024)
    return points.length/3-1
  }
  function solid([cx,cy,z],w,h,r,depth,front,wall,segments=4,back=wall) {
    const loop=[]
    for(let j=0;j<4;j++) for(let i=0;i<=segments;i++) {
      if (w===r*2 && h===w && i===segments) continue
      const angle=(j+i/segments)*Math.PI/2
      const a=Math.cos(angle), b=Math.sin(angle)
      const x=(w*.5-r)*(j===0||j===3?1:-1)+r*a
      const y=(h*.5-r)*(j<2?1:-1)+r*b
      loop.push([x,y,a,b])
    }
    const count=loop.length
    for (const dir of [1,-1]) {
      const sample=dir===1?front:back
      const face=(x,y)=>vertex(cx+x,cy+y,z+(dir===1?depth:0),[0,0,dir],sample.length===4
        ? [sample[0]+sample[2]*(x/w+.5),sample[1]+sample[3]*(.5-y/h)] : sample)
      const center=face(0,0)
      const corners=loop.map(([x,y])=>face(x,y))
      for(let i=0;i<count;i++) indices.push(center,corners[i],corners[(i+dir+count)%count])
    }
    for(let i=0;i<=count;i++) {
      const [x,y,a,b]=loop[i%count]
      for(const s of [0,1]) {
        const texel=typeof wall==='function'?wall(i/count,.5-y/h):wall
        const k=vertex(cx+x,cy+y,z+depth*s,[a,b,0],texel)
        if(i>0 && s===1) indices.push(k-3,k-1,k,k-3,k,k-2)
      }
    }
  }
  function cylinder(z,r,depth,front,wall) {
    solid([0,0,z],r*2,r*2,r,depth,front,wall,12,black)
  }
  build(solid,cylinder)
  const count=points.length/3
  const stream=[]
  for (let i=0;i<count;i++) {
    stream.push(...points.slice(i*3,i*3+3),...normals.slice(i*3,i*3+3))
    if (!sparse) stream.push(...uv.slice(i*2,i*2+2))
  }
  const bufferView=append(new Float32Array(stream),{byteStride:sparse?24:32,target:34962})
  const bounds=fn=>[0,1,2].map(j=>Math.fround(fn(...points.filter((_,i)=>i%3===j))))
  const attribute={bufferView,componentType:5126,count,type:'VEC3'}
  const texture={componentType:5126,count,type:'VEC2'}
  if(sparse) {
    // Remove two samples from a tightly packed base, then restore them with
    // sparse values. A loader which ignores the overlay distorts the glass.
    const values=uv.splice(0,4,0,0,0,0)
    texture.bufferView=append(new Float32Array(uv),{target:34962})
    texture.sparse={count:2,indices:{bufferView:append(new Uint8Array([0,1])),componentType:5121},
      values:{bufferView:append(new Float32Array(values))}}
  } else Object.assign(texture,{bufferView,byteOffset:24})
  return {attributes:{
    POSITION:accessor({...attribute,min:bounds(Math.min),max:bounds(Math.max)}),
    NORMAL:accessor({...attribute,byteOffset:12}),
    TEXCOORD_0:accessor(texture)
  }, indices:accessor({bufferView:append(new Uint16Array(indices),{target:34963}),
    componentType:5123,count:indices.length,type:'SCALAR'}),material}
}
const meshes=[
  {name:'Housing',primitives:[
    primitive(0,solid=>solid([0,0,-.41],3,1.8,.16,.82,plate,side,6,plate)),
    primitive(1,solid=>{
      solid([-.83,.65,.41],.81,.31,.05,.06,[681,97,302,146],steel)
      solid([.87,.64,.41],.56,.28,.045,.068,[681,563,302,139],black)
      solid([.32,.63,.41],.21,.21,.1,.04,red,steel)
      solid([1.3,-.16,.41],.18,.94,.08,.075,onyx,black)
    })
  ]},
  {name:'Barrel',primitives:[primitive(1,(_,ring)=>{
    ring(0,.72,.092,brass,steel)
    ring(.09,.68,.075,black,onyx)
    ring(.164,.625,.258,steel,stripes)
    ring(.421,.584,.048,brass,black)
    ring(.468,.564,.095,black,steel)
  })]},
  {name:'OpticalGlass',primitives:[primitive(0,(_,ring)=>ring(0,.54,.018,glass,black),true)]},
  {name:'Dial',primitives:[primitive(1,(_,ring)=>ring(0,.228,.158,top,stripes))]},
  {name:'Shutter',primitives:[primitive(1,(_,ring)=>ring(0,.127,.094,red,brass))]}
]
const upright=[-Math.SQRT1_2,0,0,Math.SQRT1_2]
const nodes=[
  {name:'Camera',rotation:[0,Math.sin(.04),0,Math.cos(.04)],children:[1,6]},
  {name:'Body',mesh:0,children:[2,4,5,7],extras:{serial:'B-013',finish:'persimmon'}},
  {name:'Lens',translation:[-.15,-.106,.407],mesh:1,children:[3]},
  {name:'Glass',matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,.563,1],mesh:2},
  {name:'ISO',translation:[-1.09,.9,0],rotation:upright,mesh:3},
  {name:'Timer',translation:[1.05,.9,0],rotation:upright,scale:[.91,.91,.88],mesh:3},
  {name:'Studio',translation:[2,2,5],camera:0},
  {name:'Button',translation:[.61,.9,.12],rotation:upright,mesh:4}
]
const materials=['Enamel','BrushedMetal'].map((name,i)=>({name,doubleSided:i===0,pbrMetallicRoughness:{
  baseColorTexture:{index:0},metallicFactor:i ? .72 : .04,roughnessFactor:i ? .38 : .81}}))
const times=accessor({bufferView:append(new Float32Array([0,1])),componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]})
const keys=accessor({bufferView:append(new Float32Array([.61,.9,.12,.61,.835,.12])),componentType:5126,count:2,type:'VEC3'})
const doc={
  asset:{version:'2.0',generator:'blood3d camera fixture',copyright:'blood-web3d contributors (MIT)'},
  scene:0,scenes:[{name:'Studio',nodes:[0]}],nodes,meshes,accessors,bufferViews,materials,
  textures:[{name:'Paint',sampler:0,source:0}],samplers:[{wrapS:33071,wrapT:33071,magFilter:9729,minFilter:9987}],
  cameras:[{name:'Preview',type:'perspective',perspective:{yfov:.68,znear:.1,zfar:100}}],
  animations:[{name:'Press',channels:[{sampler:0,target:{node:7,path:'translation'}}],samplers:[{input:times,output:keys,interpolation:'LINEAR'}]}]
}
const save=(name,data)=>writeFileSync('examples/browser/gltf/assets/'+name,data)
save('atlas.png',atlas)
save('camera.bin',Buffer.concat(parts))
save('camera.gltf',JSON.stringify({...doc,buffers:[{uri:'camera.bin',byteLength:length}],images:[{uri:'atlas.png'}]},null,2)+'\n')
const image=append(atlas)
const glb={...doc,buffers:[{byteLength:length}],images:[{bufferView:image,mimeType:'image/png'}]}
const json=Buffer.from(JSON.stringify(glb))
const padded=Buffer.concat([json,Buffer.alloc((-json.length)&3,32)])
const words=(...values)=>Buffer.from(new Uint32Array(values).buffer)
save('camera.glb',Buffer.concat([words(0x46546c67,2,28+padded.length+length,padded.length,0x4e4f534a),
  padded,words(length,0x004e4942),...parts]))
