import { makeRenderTarget } from './targets.js'
import { programFor } from './world.js'
import { createResources } from './resources.js'

// All effects operate in linear RGB. Tone mapping and display conversion
// belong exclusively to the output draw. No texture is sampled while active.
const postVertex = `
out vec2 uv;
void main() {
  uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`
const postPrelude = `
precision highp float;
precision highp sampler2D;
in vec2 uv;
out vec4 pixel;
uniform sampler2D image, sceneDepth, auxiliary, coverage, rightDepth;
uniform vec2 texel;
uniform vec3 tint;
uniform mat4 projection;
uniform float strength, radius, threshold, focus, saturation, contrast, decay, time;
uniform int stereo;
uniform bool masked, inverted;
float luma(vec3 c) { return dot(c,vec3(.2126,.7152,.0722)); }
vec3 sampleRGB(vec2 p) { return texture(image,p).rgb; }
float depthAt(vec2 p) {
  bool right = stereo==2 ? p.x>=.5 : stereo==3 && mod(gl_FragCoord.x,2.)>=1.;
  if(stereo==2) p.x=p.x*2.-float(right);
  float z=right ? texture(rightDepth,p).r : texture(sceneDepth,p).r;
  if(projection[2][3]==0.) return z;
  return abs(projection[3][2]/(z*2.-1.+projection[2][2]));
}`
const postSource = {
  combine:`
void main() {
  if(stereo==2) pixel=uv.x<.5 ? texture(image,uv*vec2(2.,1.))
    : texture(auxiliary,uv*vec2(2.,1.)-vec2(1.,0.));
  else if(stereo==3) pixel=mod(gl_FragCoord.x,2.)<1. ? texture(image,uv) : texture(auxiliary,uv);
  else pixel=vec4(sampleRGB(uv).r,texture(auxiliary,uv).gb,1.);
}`,
  extract:`
void main() {
  vec3 sum=vec3(0.);
  for(int i=-5;i<=5;i++) {
    vec3 c=sampleRGB(uv+vec2(float(i)*texel.x*radius*.4,0.));
    float y=luma(c);
    sum+=c*(max(0.,y-threshold)/max(y,1.e-5))*exp(-float(i*i)/8.);
  }
  pixel=vec4(sum/4.985904,1.);
}`,
  bloom:`
vec3 effect(vec2 p, vec3 c) {
  vec3 sum=vec3(0.);
  for(int i=-5;i<=5;i++)
    sum+=texture(auxiliary,p+vec2(0.,float(i)*texel.y*radius*.4)).rgb*exp(-float(i*i)/8.);
  return c+strength*tint*sum/4.985904;
}`,
  outline:`
vec3 effect(vec2 p, vec3 c) {
  vec2 d=radius*texel;
  float z=depthAt(p), edge=0.;
  for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++)
    edge=max(edge,abs(z-depthAt(p+vec2(i,j)*d)));
  return mix(c,tint,step(max(1.e-6,threshold),edge)*clamp(strength,0.,1.));
}`,
  fxaa:`
// Directional luma search with bilinear taps on the nearest-filtered target.
vec3 bilinear(vec2 p) {
  vec2 q=p/texel-.5, f=fract(q);
  vec2 a=(floor(q)+.5)*texel;
  return mix(mix(sampleRGB(a),sampleRGB(a+vec2(texel.x,0.)),f.x),
             mix(sampleRGB(a+vec2(0.,texel.y)),sampleRGB(a+texel),f.x),f.y);
}
vec3 effect(vec2 p, vec3 c) {
  float nw=luma(sampleRGB(p+texel*vec2(-1.,1.))),ne=luma(sampleRGB(p+texel));
  float sw=luma(sampleRGB(p-texel)),se=luma(sampleRGB(p+texel*vec2(1.,-1.)));
  float lo=min(luma(c),min(min(nw,ne),min(sw,se)));
  float hi=max(luma(c),max(max(nw,ne),max(sw,se)));
  if(hi-lo<max(.0312,hi*.125)) return c;
  vec2 dir=vec2(nw+ne-sw-se,nw+sw-ne-se);
  float reduce=max(.0078125,(nw+ne+sw+se)*.03125);
  dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+reduce),-8.,8.)*texel;
  vec3 a=.5*(bilinear(p-dir/6.)+bilinear(p+dir/6.));
  vec3 b=.5*a+.25*(bilinear(p-dir*.5)+bilinear(p+dir*.5));
  return mix(c,luma(b)<lo||luma(b)>hi?a:b,clamp(strength,0.,1.));
}`,
  dof:`
vec3 effect(vec2 p, vec3 c) {
  float z=depthAt(p);
  float blur=radius*clamp(strength*abs(z-focus)/max(z,1.e-5),0.,1.);
  vec3 sum=c;
  for(int i=1;i<=16;i++) {
    float a=float(i)*2.399963;
    sum+=sampleRGB(p+texel*blur*sqrt(float(i)/16.)*vec2(cos(a),sin(a)));
  }
  return sum/17.;
}`,
  grade:`
vec3 effect(vec2 p, vec3 c) {
  vec3 graded=mix(vec3(luma(c)),c,saturation)*tint;
  return mix(c,max(vec3(0.),(graded-.5)*contrast+.5),clamp(strength,0.,1.));
}`,
  afterimage:`
vec3 effect(vec2 p, vec3 c) {
  return max(c,texture(auxiliary,p).rgb*decay);
}`,
  copy:`void main() { pixel=texture(image,uv); }`,
  output:`
uniform int tone;
uniform bool encode;
void main() {
  vec4 base=texture(image,uv);
  vec3 c=max(vec3(0.),base.rgb*strength);
  if(tone==1) c=c/(1.+c);
  if(tone==2) {
    c=min(c,vec3(1.e4));
    c=clamp(c*(2.51*c+.03)/(c*(2.43*c+.59)+.14),0.,1.);
  }
  if(encode) c=mix(1.055*pow(c,vec3(1./2.4))-.055,c*12.92,lessThanEqual(c,vec3(.0031308)));
  pixel=vec4(c,base.a);
}`
}
const postMain = `
void main() {
  vec4 base=texture(image,uv);
  float m=masked ? texture(coverage,uv).r : 1.;
  if(masked && inverted) m=1.-m;
  pixel=vec4(mix(base.rgb,effect(uv,base.rgb),m),base.a);
}`

function postCheck(ok,label) {
  if(!ok) throw Error('Post-processing: '+label)
}
function postPositive(x) {
  return Number.isFinite(x) && Number.isFinite(Math.fround(x)) && x>=0
}

function postEffect(e,count) {
  const result={enabled:true,strength:1,radius:3,threshold:.65,focus:4,contrast:1,saturation:1,
    color:[1,1,1],decay:.92,invert_mask:false,animate:false,...e}
  const {kind,enabled,color,animate,invert_mask,fragment,mask}=result
  postCheck(['grade','bloom','outline','fxaa','dof','afterimage','custom'].includes(kind),'unknown effect '+kind)
  postCheck([enabled,animate,invert_mask].every(v=>typeof v==='boolean'),'invalid switch')
  postCheck(kind!=='custom' || typeof fragment==='string' && fragment.trim(),'missing custom effect')
  postCheck(mask==null || Number.isInteger(mask) && mask>=0 && mask<count,'invalid mask index')
  postCheck(Array.isArray(color) && color.length===3 && color.every(postPositive),'expected linear RGB')
  postCheck(['strength','radius','threshold','focus','contrast','saturation','decay'].every(key=>postPositive(result[key]))
    && result.focus>0 && result.decay<=1,'invalid controls for '+kind)
  return Object.freeze({...result,color:Object.freeze(color.slice())})
}

// Parallel eye axes with opposite off-center frusta converge on the same plane.
export function postEye(camera,offset,convergence,parallel) {
  const view=new Float32Array(camera.view),projection=new Float32Array(camera.projection)
  postCheck(projection[11]===-1,'stereo expects perspective')
  view[12]-=offset
  if(parallel) projection[0]*=2
  projection[8]-=offset*projection[0]/convergence
  const eye=camera.eye && camera.eye.map((x,i)=>x+offset*view[4*i])
  return {...camera,view,projection,eye}
}

export function makePostChain(gl,config,maskTargets) {
  const {format='rgba8',output='srgb',tone_mapping='none',exposure=1,stereo='off',
    eye_separation=.064,convergence=5}=config
  const mode=['off','anaglyph','parallel','barrier'].indexOf(stereo)
  const tone=['none','reinhard','aces'].indexOf(tone_mapping)
  postCheck(['rgba8','rgba16f'].includes(format) && ['srgb','linear'].includes(output) &&
    tone>=0 && postPositive(exposure),'invalid output options')
  postCheck(mode>=0 && postPositive(eye_separation) && postPositive(convergence) && convergence>0,'invalid stereo options')
  let effects,owner,enabled=true,valid=false,previous,previousTime
  let buffers=[],width=0,height=0
  function reset() { valid=false }
  function release() {
    for(const target of buffers) target.dispose()
    buffers=[]
    width=height=0
    reset()
  }
  function replace(next) {
    postCheck(owner?.state!=='disposed' && Array.isArray(next),'expected live chain and effect list')
    const list=Object.freeze(next.map(e=>postEffect(e,maskTargets.length)))
    // Acquire before releasing the previous chain. Live programs with identical
    // sources remain shared, and an invalid custom shader cannot break a frame.
    const fresh=createResources(gl,scope=>{
      const vao=scope.vertexArray()
      function compile(kind,source) {
        const fragmentShader=postPrelude+'\n'+(source??postSource[kind])
        try {
          const program=programFor(gl,{vertexShader:postVertex,fragmentShader},scope,'post:'+fragmentShader)
          const names='image sceneDepth auxiliary coverage rightDepth texel projection time stereo tone encode masked inverted tint strength radius threshold focus saturation contrast decay'
          const uniforms=Object.fromEntries(names.split(' ').map(k=>[k,gl.getUniformLocation(program,k)]))
          return {program,uniforms}
        } catch(err) {
          throw Error('Post-processing '+kind+': '+err.message+'\n'+fragmentShader.split('\n').map((s,i)=>(i+1)+' '+s).join('\n'))
        }
      }
      const active=list.filter(e=>e.enabled)
      const gpu={vao,output:compile('output'),combine:mode && compile('combine'),
        extract:active.some(e=>e.kind==='bloom') && compile('extract'),
        copy:active.some(e=>e.kind==='afterimage') && compile('copy'),
        steps:active.map(e=>({e,shader:compile(e.kind,(e.kind==='custom'?e.fragment:postSource[e.kind])+postMain)}))}
      reset()
      return gpu
    })
    owner?.dispose()
    effects=list
    owner=fresh
    release()
  }
  replace(config.effects)
  function allocate(w,h,gpu) {
    if(width===w && height===h) return
    release()
    const history=gpu.steps.filter(s=>s.e.kind==='afterimage').length
    const count=1+Math.min(2,gpu.steps.length+Number(!!mode))+Number(!!gpu.extract)+history
    try {
      for(let i=0;i<count;i++)
        buffers.push(makeRenderTarget(gl,{width:w,height:h,depth:false,format:i?format:'rgba8'}))
      width=w
      height=h
    } catch(error) { release(); throw error }
  }
  return {
    get effects() {return effects},
    get animated() {return effects.some(e=>e.enabled && e.animate)},
    get stereo() {return mode!==0},
    get enabled() {return enabled},
    set enabled(on) {postCheck(typeof on==='boolean','expected boolean');enabled=on;reset()},
    get error() {return owner.error??buffers.find(t=>t.error)?.error},
    eye(camera,side) {return postEye(camera,eye_separation*side*.5,convergence,mode===2)},
    replace,reset,
    dispose() {release();owner.dispose()},
    // Called by makePassRenderer within its GL state guard.
    run(scene,right,camera,time) {
      const gpu=owner.current
      allocate(scene.width,scene.height,gpu)
      const view=[...camera.view,...camera.projection]
      if(valid && (time<previousTime || view.some((v,i)=>Math.abs(v-previous[i])>1e-5))) reset()
      const historyReady=valid
      reset()
      previous=view
      previousTime=time
      gl.bindVertexArray(gpu.vao)
      for(const cap of [gl.DEPTH_TEST,gl.STENCIL_TEST,gl.CULL_FACE,gl.BLEND,gl.DITHER]) gl.disable(cap)
      gl.colorMask(true,true,true,true)
      let current=scene
      const swap=()=>current===buffers[1]?buffers[2]:buffers[1]
      function draw(shader,dest,e,auxiliary) {
        const {program,uniforms:u}=shader
        dest.pass({},()=>{
          gl.useProgram(program)
          current.bind(0)
          scene.bind(1,'depth')
          ;(auxiliary??current).bind(2)
          ;(maskTargets[e?.mask]??current).bind(3)
          ;(right??scene).bind(4,'depth')
          gl.uniform1i(u.image,0)
          gl.uniform1i(u.sceneDepth,1)
          gl.uniform1i(u.auxiliary,2)
          gl.uniform1i(u.coverage,3)
          gl.uniform1i(u.rightDepth,4)
          gl.uniform2f(u.texel,1/width,1/height)
          gl.uniformMatrix4fv(u.projection,false,camera.projection)
          gl.uniform1f(u.time,time)
          gl.uniform1i(u.stereo,mode)
          gl.uniform1i(u.tone,tone)
          gl.uniform1i(u.encode,output==='srgb')
          gl.uniform1i(u.masked,e?.mask!=null)
          gl.uniform1i(u.inverted,!!e?.invert_mask)
          gl.uniform1f(u.strength,e?.strength??exposure)
          if(e) {
            gl.uniform3fv(u.tint,e.color)
            for(const k of ['radius','threshold','focus','saturation','contrast','decay']) gl.uniform1f(u[k],e[k])
          }
          gl.drawArrays(gl.TRIANGLES,0,3)
        })
        return dest
      }
      if(mode) current=draw(gpu.combine,swap(),null,right)
      if(enabled) {
        let tail=buffers.length
        const scratch=gpu.extract && buffers[--tail]
        for(const {shader,e} of gpu.steps) {
          const history=e.kind==='afterimage' && buffers[--tail]
          const aux=e.kind==='bloom' ? draw(gpu.extract,scratch,e) : history && historyReady ? history : current
          current=draw(shader,swap(),e,aux)
          if(history) draw(gpu.copy,history)
        }
      }
      const result=draw(gpu.output,buffers[0])
      valid=enabled
      return result
    }
  }
}
