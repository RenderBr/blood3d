import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {dirname,join,relative,isAbsolute,resolve,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {openScene,capture} from './render.mjs'
import {nativeReport} from './runner.mjs'
import {check,fitLayout,keys,sceneSource} from './reference-fit.mjs'
import {fitLight} from './reference-light.mjs'
import {decode,localFile,observations} from './reference-images.mjs'

function transform(matrix,p) {
  return [0,1,2,3].map(i=>p.reduce((s,v,j)=>s+matrix[4*j+i]*v,0))
}
function project(frame,p) {
  const {camera,viewport}=frame
  const [x,y,,w]=transform(camera.projection,transform(camera.view,[...p,1]))
  return w>0?[(1+x/w)*viewport.width/2,(1-y/w)*viewport.height/2]:null
}
const plus=(a,b)=>a.map((x,i)=>x+b[i])
const delta=(a,b)=>a.map((x,i)=>x-b[i])
const distance=(a,b)=>Math.hypot(...delta(a,b))

function evidence(obj,front,quarter) {
  const {world,dimensions,shape,id}=obj
  const center=world.slice(12,15)
  const size=dimensions.map((x,i)=>Math.hypot(...world.slice(i*4,i*4+3))*x*(shape==='sphere'?2:1))
  check(['sphere','box'].includes(shape)&&Math.min(...size)>.025*Math.max(...size),
    id+' must be a 3D solid with thickness above 2.5% of its longest side.')
  // Relative displacement of a front and a rear witness point. Test the
  // camera translation separately so a rotating view alone cannot pass.
  const half=world.slice(8,11).map(v=>v*dimensions[2]*(shape==='sphere'?.8:.4))
  function span(frame) {
    const a=project(frame,plus(center,half)),b=project(frame,delta(center,half))
    return a&&b?delta(a,b):null
  }
  const home=span(front),other=span(quarter)
  return {id,center_m:center,size_m:size,depth_shift_px:home&&other?distance(home,other):0}
}

async function measure(page,scene,items,image,labels,landmarks,home,quarter,dir) {
  const load=async pass=>(await decode(page,readFileSync(join(dir,'home',pass+'.png')),image)).data
  const colors=await load('color'),ids=await load('id')
  const {width,height,data}=image
  const total=width*height
  const codeIndex=new Map(),sums=items.map(({id},i)=>{
    const row=home.map.find(o=>o.id===id)
    check(row,'Expected mesh '+id+' in the rendered scene.')
    codeIndex.set(parseInt(row.color.slice(1),16),i+1)
    return {expected:0,match:0,error:0,x:0,y:0}
  })
  for(let p=0;p<total;p++) {
    const label=labels[p]
    if(!label) continue
    const s=sums[label-1],j=p*4
    s.expected++
    s.x+=p%width+.5;s.y+=Math.floor(p/width)+.5
    if(codeIndex.get((ids[j]<<16)|(ids[j+1]<<8)|ids[j+2])!==label) continue
    s.match++
    for(let c=j;c<j+3;c++) s.error+=Math.abs(colors[c]-data[c])
  }
  const objects=items.map((o,i)=>{
    const model=scene.objects.find(v=>v.id===o.id)
    const proof=evidence(model,home.manifest,quarter.manifest)
    const s=sums[i],pixels=home.map.find(v=>v.id===o.id).pixels
    const projected=project(home.manifest,proof.center_m)
    return {...proof,shape:model.shape,material:model.material,color:model.color,reference:o.evidence,
      bbox:o.bbox,reference_pixels:s.expected,rendered_pixels:pixels,quarter_pixels:quarter.map.find(v=>v.id===o.id).pixels,
      silhouette_iou:s.match/(s.expected+pixels-s.match),coverage_delta:(pixels-s.expected)/total,
      color_mae:s.match?s.error/(3*s.match):null,projected_center:projected,
      center_delta_px:projected?delta(projected,[s.x/s.expected,s.y/s.expected]):null}
  })
  const marks=landmarks.map(m=>{
    const p=m.world??plus(objects.find(o=>o.id===m.object).center_m,m.offset??[0,0,0])
    const projected=project(home.manifest,p)
    return {...m,projected,error_px:projected?distance(projected,m.pixel):null}
  })
  const baseline_m=distance(home.manifest.camera.eye,quarter.manifest.camera.eye)
  const verified=objects.filter(o=>o.rendered_pixels>=8&&o.quarter_pixels>=8&&o.depth_shift_px>=1).map(o=>o.id)
  return {objects,landmarks:marks,parallax:{baseline_m,verified,ok:baseline_m>0&&verified.length>0}}
}

export async function reconstruct(reference,{out,hints:hintFile,review}) {
  const hints=hintFile?JSON.parse(localFile(hintFile,256*1024)):{}
  keys(hints,['objects','landmarks','camera','scale_m'])
  const marks=hints.landmarks??[]
  check(Array.isArray(marks)&&marks.length<=128,'Use at most 128 landmarks.')
  check(typeof out==='string'&&out,'Choose a new --out folder.')
  const input=localFile(reference,16*1024*1024)
  const browser=await chromium.launch()
  try {
    const page=await browser.newPage({offline:true})
    const image=await decode(page,input)
    const parts=await observations(page,image,hints,hintFile?dirname(hintFile):'.')
    const layout=fitLayout(image.width,image.height,parts.items,hints)
    const source=review?null:sceneSource(layout,image,parts.background,parts.floor,fitLight(layout,image,parts.labels,parts.floor))
    mkdirSync(dirname(out),{recursive:true})
    mkdirSync(out)
    if(!review) writeFileSync(join(out,'scene.blood'),source,{flag:'wx'})
    const folder=review??out
    const scene=nativeReport(folder)
    check(scene.camera&&!scene.diagnostics.length,scene.diagnostics[0]?.hint??'Scene did not resolve.')
    const session=await openScene(browser,folder)
    try {
      const {width,height}=image
      const frame=pose=>capture(session,{width,height,pose,passes:['color','id'],time:0,out:join(out,pose)})
      const home=await frame('home'),quarter=await frame('quarter')
      const scores=await measure(page,scene,parts.items,image,parts.labels,marks,home,quarter,out)
      const diagnostics=[]
      if(!scores.parallax.ok) diagnostics.push({code:'reconstruction.flat',object:'',hint:'Use two translated views of a visible, non-flat solid.'})
      for(const o of scores.objects) if(!o.rendered_pixels) diagnostics.push({code:'reconstruction.hidden',object:o.id,hint:'Check camera, size and occlusion.'})
      const reconstruction={output:out,image:{width,height},mode:review?'review':'fit',
        camera:home.manifest.camera,lighting:home.manifest.lighting,fit:review?undefined:layout.camera,
        assumptions:['Upright camera facing negative Z. The support plane is Y = 0.',
          'A single view cannot establish absolute scale, hidden geometry or reflectance. Size and depth estimates are coupled.',
          'The scale prior is '+layout.scale+' m. Unspecified box depth uses 70% of the smaller estimated side.',
          'The initial fit estimates a shared diffuse light from sphere pixels and uses median RGB for boxes. Unseen surfaces repeat the color.',
          'Box and ellipse proxies approximate visible labels. Use visible masks for independent silhouette checks.'],
        ...scores}
      const report={schema_version:1,ok:!diagnostics.length,diagnostics,reconstruction}
      writeFileSync(join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
      // Local-only review. Keep source pixels out of the scene and report.
      const rel=relative(out,reference)
      const path=isAbsolute(rel)?pathToFileURL(resolve(reference)).href:rel.split(sep).map(encodeURIComponent).join('/')
      const data=JSON.stringify({reference:path,reconstruction}).replaceAll('<','\\u003c')
      const html=readFileSync(new URL('../web/reconstruction.html',import.meta.url),'utf8')
      writeFileSync(join(out,'review.html'),html.replace('__FIT_DATA__',()=>data),{flag:'wx'})
      return report
    } finally {await session.close()}
  } finally {await browser.close()}
}

export async function reconstructCommand(image,args) {
  check(image&&!image.startsWith('--'),'Supply a local PNG or JPEG.')
  const opts={}
  for(let i=0;i<args.length;i+=2) {
    const key=args[i],value=args[i+1]
    check(['--out','--hints','--review'].includes(key)&&value&&!value.startsWith('--')&&!(key.slice(2) in opts),'Use --out, --hints and --review once each with a path.')
    opts[key.slice(2)]=value
  }
  return reconstruct(image,opts)
}
