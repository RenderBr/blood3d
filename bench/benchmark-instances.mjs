// Measure the shipped instance API. Both engines receive the same geometry,
// matrices, colors, codes and camera sequence. No image readbacks in CPU time.
import {readFileSync,writeFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {serve} from '../tools/server.mjs'
import {buildInstanceExample} from '../tests/instance-example.mjs'

async function run({asset,samples,warmups}) {
  const T=await import('/three.module.js')
  const {makeInstanceRenderer}=await import('/instances.js')
  const {context,backend,readPixels,rgb}=await import('/world.js')
  const {measure,compare,imageError}=await import('/compare.js')
  const width=640,height=480
  const canvas=()=>Object.assign(document.createElement('canvas'),{width,height})
  const targets=[canvas(),canvas()]
  const lighting={background:0,ambient:.45,directional:.75,toward_light:[-.48,.64,.6]}
  const result={backend:backend(context(targets[0])),revision:T.REVISION,width,height,samples,warmups,scenes:[]}
  const matrix=(x,y,z,sx=1,sy=sx,sz=sx)=>new Float32Array([sx,0,0,0,0,sy,0,0,0,0,sz,0,x,y,z,1])
  const cube=new T.BoxGeometry()
  const box={attributes:['position','normal'].map((name,buffer)=>({name,buffer,size:3})),
    buffers:['position','normal'].map(k=>({data:cube.attributes[k].array})),indices:cube.index.array}
  const palette=[[.89,.21,.07],[.05,.4,.82],[.86,.76,.1],[.12,.7,.42],[.75,.72,.88]]
  const boxFamily=()=>({levels:[{draws:[{geometry:0}]}]})
  function makeScene(name) {
    const plan={geometry:[box],families:[boxFamily()],instances:[]}
    const moving=[]
    function add(model,family=0,color=palette[plan.instances.length%palette.length]) {
      plan.instances.push({code:(Math.imul(plan.instances.length+1,0x9e3779)&0xffffff),model,color,family})
    }
    if(name==='imported') {
      // Preserve the seven GLB primitive transforms. Use the same diffuse
      // material on both sides to isolate geometry and submission costs.
      plan.geometry=asset.geometry.slice(0,6).map(g=>({...g,buffers:g.buffers.slice(0,2),attributes:g.attributes.slice(0,2)}))
      const draws=asset.families[0].levels[0].draws.slice(0,7).map(({geometry,model})=>({geometry,model:new Float32Array(model)}))
      plan.families=[{levels:[{draws},{distance:26,draws:draws.slice(0,4)}]}]
      for(let row=0;row<12;row++) for(let col=0;col<16;col++) add(matrix((col-7.5)*3.3,0,(row-5.5)*2.2))
    } else if(name==='primitives') {
      for(let row=0;row<64;row++) for(let col=0;col<64;col++)
        add(matrix((col-31.5)*.57,0,(row-31.5)*.57,.42,.45+(row*col%9)*.115,.42))
    } else {
      // Independent moving cars, fixed road markings and a city block on
      // either side. One shared prototype for all 128 two-part vehicles.
      plan.families.push({levels:[{draws:[
        {geometry:0,model:matrix(0,.4,0,1.55,.72,3.45)},
        {geometry:0,model:matrix(0,.99,.15,1.32,.53,1.87),state:{base_color:[.24,.37,.5]}}
      ]}]})
      add(matrix(0,-.11,0,15,.2,180),0,[.12,.14,.16])
      for(let i=0;i<36;i++) {
        const z=i*5-87.5
        for(const x of [-3.2,0,3.2]) add(matrix(x,.005,z,.07,.02,2),0,[.99,.9,.55])
        for(const side of [-1,1]) {
          const h=(i*7+side*2+2)%11+3
          add(matrix(10*side,h*.5,z,5,h,4.72))
        }
      }
      for(let lane=0;lane<4;lane++) for(let i=0;i<32;i++) {
        moving.push(plan.instances.length)
        add(matrix((lane-1.5)*3.2,0,i*5.5+lane*.74-88),1)
      }
    }
    const frames=Array.from({length:samples},(_,i)=>{
      const camera=new T.PerspectiveCamera(52,width/height,.2,150)
      if(name==='street') {
        camera.position.set(1.4*Math.sin(i*.04),5.8,32-i*.15)
        camera.lookAt(0,1,14-i*.15)
      } else {
        const t=i*.012
        camera.position.set(19*Math.sin(t),13,19*Math.cos(t))
        camera.lookAt(0,0,0)
      }
      camera.updateMatrixWorld()
      const edits=moving.map(index=>{
        const model=plan.instances[index].model.slice()
        model[14]=((model[14]+264+(model[12]<0?-1:1)*i*.22)%176)-88
        return {index,model}
      })
      return {camera,view:new Float32Array(camera.matrixWorldInverse.elements),
        projection:new Float32Array(camera.projectionMatrix.elements),edits}
    })
    return {plan,frames}
  }
  function reference(plan) {
    const gl=context(targets[1])
    const renderer=new T.WebGLRenderer({canvas:targets[1],context:gl,antialias:false,alpha:false})
    renderer.setClearColor(0)
    renderer.sortObjects=false
    const scene=new T.Scene(), groups=[], changes=plan.instances.map(()=>[])
    let bytes=0
    for(const [family,f] of plan.families.entries()) for(const draw of f.levels[0].draws) {
      const geom=new T.BufferGeometry(), mesh=plan.geometry[draw.geometry]
      for(const a of mesh.attributes) {
        const data=new Float32Array(mesh.buffers[a.buffer].data)
        geom.setAttribute(a.name,new T.BufferAttribute(data,a.size))
        bytes+=data.byteLength
      }
      geom.setIndex(new T.BufferAttribute(new Uint16Array(mesh.indices),1))
      bytes+=geom.index.array.byteLength
      const ids={value:false}
      const material=new T.RawShaderMaterial({
        glslVersion:T.GLSL3,side:T.DoubleSide,
        uniforms:{ids,baseColor:{value:new T.Vector3(...(draw.state?.base_color??[1,1,1]))}},
        vertexShader:`precision highp float;
          in vec3 position,normal,instanceColor,objectCode;
          in mat4 instanceMatrix;
          uniform mat4 viewMatrix,projectionMatrix;
          out vec3 N, paint;
          flat out vec3 id;
          void main(){
            vec3 point=(instanceMatrix*vec4(position,1.)).xyz;
            N=transpose(inverse(mat3(instanceMatrix)))*normal;
            paint=instanceColor;
            id=objectCode;
            gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
          }`,
        fragmentShader:`precision highp float;
          uniform bool ids;
          uniform vec3 baseColor;
          in vec3 N,paint;
          flat in vec3 id;
          out vec4 pixel;
          void main(){
            if(ids){pixel=vec4(id,1.);return;}
            float light=.45+.75*max(0.,dot(normalize(N),vec3(-.48,.64,.6)));
            vec3 c=baseColor*paint*light;
            pixel=vec4(mix(1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,12.92*c,lessThanEqual(c,vec3(.0031308))),1.);
          }`
      })
      const indices=plan.instances.map((e,i)=>e.family===family?i:-1).filter(i=>i>=0)
      const batch=new T.InstancedMesh(geom,material,indices.length)
      const codes=new Float32Array(indices.length*3)
      const local=draw.model?new T.Matrix4().fromArray(draw.model):null
      const m=new T.Matrix4()
      for(const [slot,index] of indices.entries()) {
        const item=plan.instances[index]
        const set=model=>{
          m.fromArray(model)
          if(local) m.multiply(local)
          batch.setMatrixAt(slot,m)
        }
        set(item.model)
        changes[index].push(set)
        batch.setColorAt(slot,new T.Color(...item.color))
        codes.set(rgb(item.code),slot*3)
      }
      geom.setAttribute('objectCode',new T.InstancedBufferAttribute(codes,3))
      bytes+=batch.instanceMatrix.array.byteLength+batch.instanceColor.array.byteLength+codes.byteLength
      const moving=family===1
      if(moving) {
        batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
        // The street wraps across the whole road. A static center/radius
        // would be wrong. The road remains visible throughout this sequence.
        batch.frustumCulled=false
      } else batch.computeBoundingSphere()
      groups.push({batch,ids,moving})
      scene.add(batch)
    }
    return {gl,
      draw(frame,pick=false) {
        for (const e of frame.edits) for (const set of changes[e.index]) set(e.model)
        for(const g of groups) {
          g.ids.value=pick
          if(g.moving) g.batch.instanceMatrix.needsUpdate=true
        }
        renderer.render(scene,frame.camera)
      },
      stats:()=>({bytes,draws:renderer.info.render.calls,triangles:renderer.info.render.triangles}),
      dispose(){
        for(const {batch} of groups) { batch.geometry.dispose();batch.material.dispose();batch.dispose() }
        renderer.dispose()
      }
    }
  }
  for(const name of ['imported','primitives','street']) {
    const {plan,frames}=makeScene(name)
    const blood=makeInstanceRenderer(targets[0],plan,{lighting})
    const engines=[{gl:blood.gl,stats:()=>blood.stats,draw(frame,ids=false){
      for (const e of frame.edits) blood.update(plan.instances[e.index].code,{model:e.model})
      blood.draw(frame,ids)
    }},reference(plan)]
    const checks=[]
    const detail=[]
    try {
      for(const i of [0,Math.floor(samples/2),samples-1]) for(const ids of [false,true]) {
        const [a,b]=engines.map(engine=>{engine.draw(frames[i],ids);return readPixels(engine.gl)})
        const diff=compare(a,b,0)
        if(ids && diff.max!==0) throw Error(name+' ID mismatch '+JSON.stringify(diff))
        blood.cull=false
        engines[0].draw(frames[i],ids)
        if(!readPixels(blood.gl).every((v,k)=>v===a[k])) throw Error(name+' full-detail mismatch')
        blood.cull=true
        checks.push({i,ids,...diff})
        if(name==='imported'&&!ids) {
          blood.adaptive=true
          blood.draw(frames[i])
          detail.push({i,...imageError(a,readPixels(blood.gl)),triangles:blood.stats.triangles})
          blood.adaptive=false
        }
      }
      const timings=await measure(engines,frames,warmups,0)
      const paths=timings.map((t,i)=>({name:i?'three':'blood3d',...engines[i].stats(),...t}))
      if(name==='imported') {
        blood.adaptive=true
        const [adaptive]=await measure([engines[0]],frames,warmups,0)
        paths.push({name:'blood3d-adaptive',...blood.stats,...adaptive})
      }
      result.scenes.push({name,count:plan.instances.length,checks,detail,paths})
    } finally {blood.dispose();engines[1].dispose()}
  }
  return result
}

const html=readFileSync(buildInstanceExample(),'utf8')
const asset=JSON.parse(html.split('id="scene">')[1].split('</script>')[0])[1].instance_plan
const {server,url}=await serve(0,null,true)
let browser
try {
  const quick=process.argv.includes('--quick')
  browser=await chromium.launch(process.argv.includes('--chrome')?{channel:'chrome'}:{})
  const page=await browser.newPage()
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}))
  await page.goto(url)
  const result=await page.evaluate(run,{asset,samples:quick?8:90,warmups:quick?2:24})
  result.browser=browser.version()
  writeFileSync('out/instance-tests/'+(quick?'quick':'benchmark')+'.json',JSON.stringify(result,null,2)+'\n')
  console.log(result.backend,result.browser,result.scenes[0].detail)
  console.table(result.scenes.flatMap(s=>s.paths.map(p=>({scene:s.name,name:p.name,draws:p.draws,
    triangles:p.triangles,bytes:p.bytes,cpu:p.submission_ms.median.toFixed(3),
    gpu:p.gpu_ms?.median.toFixed(3)??'unavailable',sync:p.synchronized_ms.median.toFixed(3),
    p95:p.synchronized_ms.p95.toFixed(3)}))))
} finally {await browser?.close();server.close()}
