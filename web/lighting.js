import { acquireTexture } from './textures.js'
import { createResources } from './resources.js'
import { makeRenderTarget } from './targets.js'
import { programFor } from './world.js'
import { materialShader, prepareMaterial, bindMaterial } from './materials.js'

const lampTypes=['ambient','hemisphere','directional','point','spot','rect']
const lampDefaults={type:'directional',position:[0,1,0],target:[0,0,0],intensity:1,color:[1,1,1],ground:[0,0,0],
  distance:0,decay:2,angle:Math.PI/4,penumbra:0,width:1,height:1,roll:0}
function rigCheck(ok,where) {
  if(!ok) throw Error('Light rig: invalid '+where)
}
const lampNumber=x=>Number.isFinite(x)&&Number.isFinite(Math.fround(x))
const lampTriple=v=>v?.length===3&&v.every(lampNumber)
const lampColor=v=>lampTriple(v)&&v.every(c=>c>=0)
function lampUnit(v) {
  const length=Math.hypot(...v)
  return v.map(x=>x/length)
}
const lampDot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
function lampFrame(light,index) {
  const {type,position:p,target:t,color,ground,intensity,distance,decay,angle,penumbra,width,height,roll}=light
  rigCheck(lampTypes.includes(type)&&lampTriple(p)&&lampTriple(t)&&lampColor(color)&&lampColor(ground)&&
    [intensity,distance,decay,angle,penumbra,width,height,roll].every(lampNumber)&&
    intensity>=0&&distance>=0&&decay>=0&&angle>0&&angle<Math.PI/2&&penumbra>=0&&penumbra<=1&&width>0&&height>0,'light '+index)
  const axis=p.map((c,i)=>c-t[i])
  const z=type==='point'||type==='ambient'?[0,0,1]:lampUnit(axis)
  rigCheck(lampTriple(z),'target for light '+index)
  const right=z[0]===0&&z[2]===0 ? [1,0,0] : lampUnit([z[2],0,-z[0]])
  const up=[z[1]*right[2],z[2]*right[0]-z[0]*right[2],-z[1]*right[0]]
  const c=Math.cos(roll),s=Math.sin(roll)
  const x=right.map((v,i)=>v*c+up[i]*s),y=up.map((v,i)=>v*c-right[i]*s)
  return {x,y,z}
}

function lampCamera({x,y,z},{type,position:p,angle},{near:n,far:f,span}) {
  const view=[x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0,
    -lampDot(x,p),-lampDot(y,p),-lampDot(z,p),1]
  const k=1/Math.tan(angle)
  const projection=type==='spot'
    ? [k,0,0,0, 0,k,0,0, 0,0,-(f+n)/(f-n),-1, 0,0,-2*f*n/(f-n),0]
    : [2/span,0,0,0, 0,2/span,0,0, 0,0,-2/(f-n),0, 0,0,-(f+n)/(f-n),1]
  const clip=view.map((_,i)=>{
    const c=i&12,r=i&3
    return projection[r]*view[c]+projection[r+4]*view[c+1]+projection[r+8]*view[c+2]+projection[r+12]*view[c+3]
  })
  return {view,projection,clip}
}

// Match the nine real SH basis functions with the cosine convolution already
// applied. The constant term of a unit-radiance probe produces pi irradiance.
const lampProbe=`
uniform vec3 sh[9];
vec3 probeIrradiance(vec3 n) {
  return sh[0]*0.886227 + 1.023328*(sh[1]*n.y+sh[2]*n.z+sh[3]*n.x)
    + 0.858086*(sh[4]*n.x*n.y+sh[5]*n.y*n.z+sh[7]*n.x*n.z)
    + sh[6]*(0.743125*n.z*n.z-0.247708) + sh[8]*(0.429043*(n.x*n.x-n.y*n.y));
}`

const lampSky=`
uniform highp samplerCube skyTexture;
uniform vec3 skyParams;
vec3 skyRadiance(vec3 d) {
  vec3 v=vec3(skyParams.x*d.x-skyParams.y*d.z,d.y,skyParams.y*d.x+skyParams.x*d.z);
  return textureLod(skyTexture,v,0.).rgb * skyParams.z;
}`

// Fixed Hammersley sequence over GGX half vectors. No time-varying noise.
const lampIBL=`
vec3 environment(vec3 d,float roughness) {
  if (roughness<0.04) return skyRadiance(d);
  vec3 a=normalize(cross(abs(d.z)<0.999 ? vec3(0,0,1) : vec3(1,0,0),d));
  vec3 b=cross(d,a);
  vec3 sum=vec3(0.);
  float weight=0.;
  float alpha=roughness*roughness;
  for(int i=0;i<16;i++) {
    float u=float(i)/16.;
    float h=float((i>>3)|((i&4)>>1)|((i&2)<<1)|((i&1)<<3))/16.;
    float z=sqrt((1.-h)/(1.+(alpha*alpha-1.)*h));
    float phi=6.2831853*u;
    vec3 m=d*z + sqrt(max(0.,1.-z*z))*(a*cos(phi)+b*sin(phi));
    vec3 l=reflect(-d,m);
    float cosine=max(0.,dot(l,d));
    sum+=skyRadiance(l)*cosine;
    weight+=cosine;
  }
  return sum/weight;
}`
// Immutable cube lighting. Build five linear roughness levels once per rig
// and context generation. Keep the original texture for sky and sharp rays.
const filteredIBL=`
uniform highp samplerCube filteredSky;
vec3 environment(vec3 d,float roughness) {
  if (roughness<0.04) return skyRadiance(d);
  vec3 v=vec3(skyParams.x*d.x-skyParams.y*d.z,d.y,skyParams.y*d.x+skyParams.x*d.z);
  float level=roughness*5.-1.;
  vec3 radiance=textureLod(filteredSky,v,max(0.,level)).rgb*skyParams.z;
  if (level>=0.) return radiance;
  return mix(skyRadiance(d),radiance,(roughness-.04)/.16);
}`

const lampTriangle=`precision highp float;
out vec2 screen;
void main() {
  screen=gl_VertexID==0 ? vec2(-1,-1) : gl_VertexID==1 ? vec2(3,-1) : vec2(-1,3);
  gl_Position=vec4(screen,1.,1.);
}`

function prefilterRig(gl,scope,source) {
  // Extensions must be reacquired after WebGL context restoration.
  rigCheck(gl.getExtension('EXT_color_buffer_float'),'restored HDR color support')
  const original=acquireTexture(gl,scope,source)
  const program=programFor(gl,{
    vertexShader:lampTriangle,
    fragmentShader:`precision highp float;
    in vec2 screen;
    uniform int face;
    uniform float roughness;
    out vec4 pixel;
    ${lampSky}
    ${lampIBL}
    void main() {
      float x=screen.x,y=screen.y;
      vec3 d=face==0 ? vec3(1,-y,-x) : face==1 ? vec3(-1,-y,x) :
        face==2 ? vec3(x,1,y) : face==3 ? vec3(x,-1,-y) :
        face==4 ? vec3(x,-y,1) : vec3(-x,-y,-1);
      pixel=vec4(min(environment(normalize(d),roughness),vec3(65504.)),1.);
    }`
  },scope)
  const framebuffer=scope.framebuffer(), vao=scope.vertexArray(), texture=scope.texture()
  const cube=gl.TEXTURE_CUBE_MAP
  let ready=false
  return {
    bind() {
      gl.activeTexture(gl.TEXTURE0+11)
      gl.bindTexture(cube,texture)
    },
    prepare() {
      if (ready) return
      const saved=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)
      const viewport=gl.getParameter(gl.VIEWPORT)
      const scissor=gl.isEnabled(gl.SCISSOR_TEST)
      try {
        // Called within scopedDrawState. Preserve the outer pass's viewport,
        // scissor and framebuffer, including multisampled offscreen targets.
        this.bind()
        gl.texStorage2D(cube,5,gl.RGBA16F,64,64)
        gl.texParameteri(cube,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
        gl.texParameteri(cube,gl.TEXTURE_MAX_LEVEL,4)
        gl.disable(gl.SCISSOR_TEST)
        gl.disable(gl.CULL_FACE)
        gl.disable(gl.BLEND)
        gl.disable(gl.DEPTH_TEST)
        gl.disable(gl.STENCIL_TEST)
        gl.colorMask(true,true,true,true)
        gl.bindVertexArray(vao)
        gl.useProgram(program)
        original.bind(5)
        gl.uniform1i(gl.getUniformLocation(program,'skyTexture'),5)
        gl.uniform3f(gl.getUniformLocation(program,'skyParams'),1,0,1)
        const face=gl.getUniformLocation(program,'face'), rough=gl.getUniformLocation(program,'roughness')
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,framebuffer)
        for(let level=0;level<5;level++) {
          gl.viewport(0,0,64>>level,64>>level)
          gl.uniform1f(rough,(level+1)/5)
          for(let i=0;i<6;i++) {
            gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_CUBE_MAP_POSITIVE_X+i,texture,level)
            rigCheck(gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE,'HDR prefilter target')
            gl.uniform1i(face,i)
            gl.drawArrays(gl.TRIANGLES,0,3)
          }
        }
        ready=true
      } finally {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,saved)
        gl.viewport(...viewport)
        if(scissor)gl.enable(gl.SCISSOR_TEST)
      }
    }
  }
}

const lampShadow=`
uniform bool receivesShadow;
float sampleShadow(highp sampler2D depths, mat4 clip, vec3 options, vec3 normal) {
  if (!receivesShadow) return 1.;
  vec4 ndc=clip*vec4(worldPoint+normal*options.y,1.);
  if (ndc.w<=0.) return 1.;
  vec3 uv=ndc.xyz/ndc.w*0.5+0.5;
  if (any(lessThan(uv,vec3(0.))) || any(greaterThan(uv,vec3(1.)))) return 1.;
  float ref=uv.z-options.x;
  if (options.z==0.) return step(ref,texture(depths,uv.xy).r);
  float visibility=0.;
  for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++)
    visibility+=step(ref,texture(depths,uv.xy+vec2(i,j)*options.z).r);
  return visibility/9.;
}`

function rigShader(rig,shadows,filtered) {
  const active=shadows.length>0
  const fragment=`
uniform vec4 lamps[48];
uniform int lampCount;
uniform vec3 fogRGB;
uniform vec4 fogRange;
float shadowVisibility=1.;
${rig.environment ? lampSky+(filtered?filteredIBL:lampIBL) : 'vec3 environment(vec3 d, float roughness) {return vec3(0.);}'}
${rig.probe.length ? lampProbe : 'vec3 probeIrradiance(vec3 n){return vec3(0.);}'}
${active ? lampShadow : ''}
${shadows.map((_,i)=>`uniform highp sampler2D depths${i}; uniform mat4 clip${i}; uniform vec3 shadowParams${i};`).join('\n')}
float lampVisibility(int i,vec3 n) {
  ${shadows.map(({index},i)=>`if(i==${index})return sampleShadow(depths${i},clip${i},shadowParams${i},n);`).join('\n')}
  return 1.;
}
${materialShader}
vec3 lightSurface(vec3 base,vec3 N,vec3 V) {
  vec3 diffuseLight=probeIrradiance(N)+3.14159265*environment(N,1.);
  vec3 outgoing=vec3(0.);
  for(int i=0; i<8; i++) {
    if(i>=lampCount)break;
    vec4 radiant=lamps[i*6],pos=lamps[i*6+1],axis=lamps[i*6+2];
    vec4 ground=lamps[i*6+3],u=lamps[i*6+4],v=lamps[i*6+5];
    int kind=int(radiant.w);
    if(kind==0) { diffuseLight+=radiant.rgb; continue; }
    if(kind==1) { diffuseLight+=mix(ground.rgb,radiant.rgb,0.5+0.5*dot(N,axis.xyz)); continue; }
    if(kind==5) {
      // Midpoint quadrature of the one-sided emitter's solid angle.
      for(int j=0;j<16;j++) {
        vec3 R=pos.xyz-worldPoint + (float(j%4)-1.5)*u.xyz*0.25+(float(j/4)-1.5)*v.xyz*0.25;
        vec3 L=R*inversesqrt(max(dot(R,R),1.e-10));
        float a=max(dot(N,L),0.)*max(dot(L,axis.xyz),0.)*v.w/max(dot(R,R),1.e-8);
        if(a>0.) outgoing+=directBRDF(base,N,V,L)*radiant.rgb*a;
      }
      continue;
    }
    vec3 L=axis.xyz;
    float attenuation=1.;
    if(kind>=3) {
      vec3 delta=pos.xyz-worldPoint;
      float d=length(delta);
      if(d<=0.)continue;
      L=delta/d;
      attenuation=1./max(pow(d,axis.w),0.01);
      if(pos.w>0.) {
        float w=clamp(1.-pow(d/pos.w,4.),0.,1.);
        attenuation*=w*w;
      }
      if(kind==4) {
        float cosine=dot(L,axis.xyz);
        attenuation*=u.w>ground.w ? smoothstep(ground.w,u.w,cosine) : step(ground.w,cosine);
      }
    }
    float visibility=lampVisibility(i,N);
    shadowVisibility*=visibility;
    float nl=max(dot(N,L),0.);
    if(nl>0.) outgoing+=directBRDF(base,N,V,L)*radiant.rgb*(visibility*attenuation*nl);
  }
  return outgoing+indirectBRDF(base,N,V,diffuseLight);
}`
  const shade=`
    vec3 V=projectionMatrix[3][3]==1. ? transpose(mat3(viewMatrix))[2] :
      normalize((inverse(viewMatrix)[3]).xyz-worldPoint);
    vec3 base=texel.rgb*toLinear(tint)*paint*baseColor;
    vec3 linear=lightSurface(base,N,V);
    linear=finishMaterial(linear,base,N,V,alpha);
    float fogDepth=max(0.,-(viewMatrix*vec4(worldPoint,1.)).z);
    float fogAmount=fogRange.w==1. ? smoothstep(fogRange.x,fogRange.y,fogDepth) :
      1.-exp(-fogRange.z*fogRange.z*fogDepth*fogDepth);
    linear=mix(linear,fogRGB,fogAmount)*exposure;`
  return {fragment,shade}
}

function skyPass(gl,scope,rig) {
  const texture=acquireTexture(gl,scope,rig.environment)
  const source={
    vertexShader:lampTriangle,
    fragmentShader:`precision highp float;
    uniform mat4 view,projection;
    in vec2 screen;
    out vec4 pixel;
    ${lampSky}
    void main() {
      vec3 d=transpose(mat3(view))*normalize((inverse(projection)*vec4(screen,1.,1.)).xyz);
      vec3 c=skyRadiance(d);
      pixel=vec4(mix(1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,12.92*c,lessThanEqual(c,vec3(.0031308))),1.);
    }`
  }
  const program=programFor(gl,source,scope),vao=scope.vertexArray()
  const location=name=>gl.getUniformLocation(program,name)
  const view=location('view'),projection=location('projection'),params=location('skyParams'),sampler=location('skyTexture')
  return (camera,sky)=>{
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.STENCIL_TEST)
    gl.colorMask(true,true,true,true)
    gl.useProgram(program)
    gl.bindVertexArray(vao)
    texture.bind(5)
    gl.uniform1i(sampler,5)
    gl.uniform3fv(params,sky)
    gl.uniformMatrix4fv(view,false,camera.view)
    gl.uniformMatrix4fv(projection,false,camera.projection)
    gl.drawArrays(gl.TRIANGLES,0,3)
  }
}

// Light transforms and energy can change between submissions. Light count,
// shadow allocation, environment and probe layout specialize the program.
export function makeLightRig(gl,config,legacy) {
  const descriptor=config??{lights:[
    {type:'ambient',intensity:(legacy?.ambient??1)*Math.PI},
    {type:'directional',intensity:(legacy?.directional??0)*Math.PI,position:legacy?.toward_light??[0,0,1]}
  ]}
  const rig={lights:[],probe:[],rotation:0,environment_intensity:1,...descriptor}
  rigCheck(Array.isArray(rig.lights)&&rig.lights.length<=8,'light count')
  rigCheck(Array.isArray(rig.probe)&&(rig.probe.length===0||rig.probe.length===9)&&rig.probe.every(lampTriple),'probe')
  rigCheck(!rig.sky||rig.environment,'sky')
  rigCheck(!rig.environment||(rig.environment.target==='cube'&&['rgb8','rgba8','rgba32f'].includes(rig.environment.format??'rgba8')),'environment')
  rig.lights=rig.lights.map(l=>{
    const light={...lampDefaults,...l}
    for(const k of ['position','target','color','ground']) light[k]=Array.from(light[k])
    return light
  })
  if (rig.fog) rig.fog={mode:'linear',near:1,far:100,density:.01,color:[1,1,1],...rig.fog}
  const frames=[],packed=new Float32Array(8*24),sky=new Float32Array(3)
  const count=rig.lights.length
  function update() {
    rigCheck(rig.lights.length===count,'light count change. Recreate the draw list')
    const f=rig.fog
    rigCheck(!f||(['linear','exp2'].includes(f.mode)&&lampColor(f.color)&&[f.near,f.far,f.density].every(lampNumber)&&
      f.near>=0&&f.far>f.near&&f.density>=0),'fog')
    rigCheck(lampNumber(rig.rotation)&&lampNumber(rig.environment_intensity)&&rig.environment_intensity>=0,'rotation or intensity')
    sky.set([Math.cos(rig.rotation),Math.sin(rig.rotation),rig.environment_intensity])
    rig.lights.forEach((l,i)=>{
      const {x,y,z}=frames[i]=lampFrame(l,i)
      packed.set([...l.color.map(c=>c*l.intensity),lampTypes.indexOf(l.type),
        ...l.position,l.distance,...z,l.decay,...l.ground.map(c=>c*l.intensity),Math.cos(l.angle),
        ...x.map(c=>c*l.width),Math.cos(l.angle*(1-l.penumbra)),...y.map(c=>c*l.height),l.width*l.height/16],24*i)
    })
    rigCheck(packed.every(Number.isFinite),'derived lighting values')
  }
  update()
  let skyOwner,filtered,dirty=true
  function invalidate() { dirty=true }
  const shadows=[]
  function dispose() {
    skyOwner?.dispose()
    filtered?.dispose()
    for(const s of shadows) s.target.dispose()
    gl.canvas.removeEventListener('webglcontextrestored',invalidate)
  }
  try {
    rig.lights.forEach((l,index)=>{
      if(!l.shadow)return
      rigCheck(shadows.length<4&&['directional','spot'].includes(l.type),'shadow caster. Use up to four spot or directional lights')
      const s=l.shadow={size:512,near:.1,far:50,span:10,bias:.0005,normal_bias:0,filter:'pcf',auto_update:true,...l.shadow}
      rigCheck(Number.isInteger(s.size)&&s.size>0&&s.size<=4096&&[s.near,s.far,s.span,s.bias,s.normal_bias].every(lampNumber)&&
        s.near>0&&s.near<s.far&&s.span>0&&['hard','pcf'].includes(s.filter)&&typeof s.auto_update==='boolean','shadow parameters')
      shadows.push({index,s,target:makeRenderTarget(gl,{width:s.size,height:s.size,colors:0})})
    })
    if(shadows.length)gl.canvas.addEventListener('webglcontextrestored',invalidate)
    if(rig.environment?.width>=4 && gl.getExtension('EXT_color_buffer_float')) {
      filtered=createResources(gl,scope=>prefilterRig(gl,scope,rig.environment))
    }
    if(rig.sky)skyOwner=createResources(gl,scope=>skyPass(gl,scope,rig))
  } catch(err) { dispose();throw err }
  const shader=rigShader(rig,shadows,filtered)
  return {
    inspectShadows() {
      return shadows.map(({index,s,target,clip})=>({index,size:s.size,clip,bind:unit=>target.bind(unit,'depth',false)}))
    },
    rig,dispose,invalidate,units:filtered?12:6+shadows.length,
    before(camera,draws) {
      update()
      filtered?.current.prepare()
      for(const entry of shadows) {
        const {index,s,target}=entry
        if(!dirty&&!s.auto_update)continue
        const shadow=lampCamera(frames[index],rig.lights[index],s)
        target.pass({clear:{depth:1}},()=>{
          for(const draw of draws) if(draw.cast_shadow) {
            // Reuse the mesh, alpha test and clipping path. Never sample the
            // active depth attachment or write an object code into the scene.
            draw.renderer.submit(shadow,true,{...draw,shadow:true,apply(){
              gl.disable(gl.STENCIL_TEST)
              gl.disable(gl.POLYGON_OFFSET_FILL)
              gl.depthMask(true)
              gl.depthFunc(gl.LEQUAL)
            }})
          }
        })
        entry.clip=shadow.clip
      }
      dirty=false
      skyOwner?.current(camera,sky)
    },
    shading(descriptor) {
      const material=prepareMaterial(descriptor??{model:'lambert'})
      return {...shader,bind(gl,scope,program){
        const location=name=>gl.getUniformLocation(program,name)
        const env=rig.environment && acquireTexture(gl,scope,rig.environment)
        const filteredSky=location('filteredSky')
        const texture=location('skyTexture'),params=location('skyParams'),probe=location('sh[0]')
        const lamps=location('lamps[0]'),count=location('lampCount'),receive=location('receivesShadow')
        const fogRGB=location('fogRGB'),fogRange=location('fogRange')
        const slots=shadows.map((_,i)=>({depth:location('depths'+i),clip:location('clip'+i),params:location('shadowParams'+i)}))
        return (camera,draw,ids)=>{
          if(env) {
            gl.uniform1i(texture,5)
            env.bind(5)
            if (filtered) {
              gl.uniform1i(filteredSky,11)
              filtered.current.bind()
            }
          }
          shadows.forEach(({target,s,clip},i)=>{
            const slot=slots[i]
            gl.uniform1i(slot.depth,6+i)
            if(ids) {
              gl.activeTexture(gl.TEXTURE0+6+i)
              gl.bindTexture(gl.TEXTURE_2D,null)
            } else {
              target.bind(6+i,'depth',false)
              gl.uniformMatrix4fv(slot.clip,false,clip)
              gl.uniform3f(slot.params,s.bias,s.normal_bias,s.filter==='hard'?0:1/target.width)
            }
          })
          // Material mode can affect the UVs used for alpha cutouts, even
          // when the fragment exits before the lighting calculations.
          bindMaterial(gl,program,material)
          if(ids)return
          gl.uniform1i(receive,draw.receive_shadow)
          gl.uniform4fv(lamps,packed)
          gl.uniform1i(count,rig.lights.length)
          gl.uniform3fv(params,sky)
          if(rig.probe.length) gl.uniform3fv(probe,rig.probe.flat())
          const f=rig.fog
          gl.uniform3fv(fogRGB,f?.color??[0,0,0])
          gl.uniform4f(fogRange,f?.near??0,f?.far??1,f?.density??0,f?.mode==='linear'?1:0)
        }
      }}
    }
  }
}
