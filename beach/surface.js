const vertexShader=`
precision highp float;
in vec3 position, props, color;
uniform mat4 viewMatrix, projectionMatrix;
uniform vec2 flow;
out vec3 world, pigment;
out vec2 depths;
flat out float kind;
float shore(vec2 p){
  return p.x+.43*p.y+.64 + .09*sin(p.y*1.3)+.1*sin(p.y*.44);
}
void main(){
  vec3 v=position;
  float t=flow.x;
  kind=props.x;
  pigment=color;
  depths=vec2(0.);
  if(kind<-.5){
    gl_Position=vec4(v.xy,.9999998,1.);
  }else{
    if(kind<.5){
      float x=shore(v.xz);
      float sand=clamp(.135*x,-2.,.39)+.012*sin(v.x*3.2+v.z*2.1)+.009*sin(v.z*5.3);
      float phase=1.58*x-1.8*t+.38*sin(v.z*.97+.34*t);
      float wave=sin(phase)+.25*sin(phase*2.-.7);
      float water=flow.y+.049*wave+.017*sin(x*2.7-t*2.26-.85*v.z)+.011*sin(v.z*4.+t*2.);
      water*=1.-smoothstep(32.,115.,-v.z);
      v.y=max(sand,water);
      depths=vec2(water-sand,wave);
    }else if(kind>2.5){
      float a=props.y;
      float travel=mod(t*4.1+43.+a*4.5,156.)-78.;
      v.x+=travel;
      v.z+=props.z*.19*sin(.54*t+a)+1.9*sin(.29*t+a);
      v.x+=props.z*.29;
      v.y+=.58*sin(.72*t+2.*a)+props.z*.42*sin(12.*t+a)*smoothstep(-.7,.7,cos(t+a));
    }else if(kind>1.5){
      float gust=.57*sin(t*1.33+v.z*.59)+.31*sin(2.81*t+props.y)+.12*sin(t*5.73+v.x*2.5);
      v.xz+=vec2(-.23,.115)*gust*props.z;
      v.y+=.125*props.z*sin(t*2.41+props.y+v.z);
      pigment*=1.+.12*gust;
    }
    gl_Position=projectionMatrix*viewMatrix*vec4(v,1.);
  }
  world=v;
}`
const fragmentShader=`
precision highp float;
uniform sampler2D sky, sand, foam, shadow, ripples;
uniform vec2 flow;
uniform vec3 observer;
in vec3 world,pigment;
in vec2 depths;
flat in float kind;
out vec4 pixel;
float sat(float v){return clamp(v,0.,1.);}
void main(){
  float t=flow.x;
  vec2 p=world.xz;
  if(kind<-.5){
    vec2 uv=vec2(.489+.39*world.x+.056*sin(.023*t),1.-1.3*(world.y-.112));
    pixel=vec4(texture(sky,uv).rgb*mix(vec3(.55,.93,.97),vec3(.95,1.,1.),smoothstep(.55,1.,uv.y)),1.);
    return;
  }
  if(kind>.5){
    vec3 c=pigment;
    if(kind<1.5){
      float r=texture(sand,p*.81+world.y*.16,-1.5).r;
      float scar=texture(foam,p*.96+world.y*.23,-1.).r;
      c*=1.65-.78*scar-.61*smoothstep(3.4,4.95,world.y);
      float ring=fract(world.y*9.+.13*sin(14.*p.x)+.32*r);
      c*=(.26+.97*r)*(.61+.39*smoothstep(.015,.16,ring)+.24*smoothstep(.79,1.,ring));
      c=mix(c,c.bgr*.49,.72*(1.-smoothstep(.2,1.,world.y)));
    }
    pixel=vec4(mix(c,vec3(.54,.74,.87),smoothstep(22.,110.,-p.y)*.48),1.);
    return;
  }
  vec2 wind=vec2(sin(t*1.4+p.x*.53),cos(t*1.9+p.y*.31));
  float shade=texture(shadow,(vec2(p.x+6.,-p.y)+wind*.06)/32.).r;
  shade*=1.-smoothstep(25.,32.,-p.y);
  shade*=1.-.48*smoothstep(.06,.44,depths.x);
  vec3 light=mix(vec3(1.),vec3(.11,.245,.47),smoothstep(.04,.86,shade));
  vec3 grit=texture(sand,p*.477,-1.1).rgb;
  vec3 dry=texture(sand,p/4.3,-1.4).rgb;
  dry=mix(dry,grit,.42);
  dry=vec3(.89,.795,.712)+(dry-vec3(.86,.807,.73))*1.82;
  dry*=vec3(1.08,1.035,1.04)*(.67+.42*texture(sand,p/8.11+.44).g);
  // Dry shell flecks and fine grains fade under the incoming swash.
  float grains=texture(sand,p*1.09,-1.6).r;
  dry+=vec3(.51,.52,.58)*(grains-.86);
  vec3 wet=mix(dry,vec3(.93,.70,.52),.57)*vec3(.87,.92,.96);
  float depth=depths.x;
  float damp=1.-smoothstep(.02,.26,world.y-.61*flow.y);
  vec3 land=mix(dry,wet,damp);
  land*=1.-.18*texture(foam,p*.39,-1.2).r*smoothstep(.21,.39,world.y);
  land+=vec3(.066,.12,.145)*smoothstep(-.105,0.,depth);
  if(depth<-.05){pixel=vec4(land*light,1.);return;}
  vec2 current=vec2(.071,.021)*t;
  vec3 n1=texture(ripples,p*.21-current).rgb-.5;
  vec3 n2=texture(ripples,p*.67+current.yx*.65+n1.xy*.04).rgb-.5;
  vec3 n3=texture(ripples,p*1.83-current*.67).rgb-.5;
  vec2 chop=n1.xy+n2.xy*.66+n3.xy*.43;
  vec3 N=normalize(vec3(chop.x*.51,1.,chop.y*.57));
  vec3 V=normalize(observer-world);
  float facing=sat(dot(V,N));
  float offshore=max(0.,-p.x-.43*p.y-.65);
  float d=max(0.,depth+chop.x*.025);
  float swell=texture(ripples,vec2(p.x*.039,p.y*.096)-current*.21,-1.5).b-.5;
  float glint=pow(sat(dot(N,normalize(V+vec3(.66,.61,-.44)))),96.);
  float deep=smoothstep(1.55,23.,offshore+chop.x*4.+n1.z*3.+swell*3.);
  float caustic=texture(foam,p*.43+chop*.09+current*.17).r;
  vec3 bottom=texture(sand,p*.326+chop*.037).rgb*vec3(1.,1.06,.98);
  bottom+=.135*caustic;
  vec3 lagoon=mix(vec3(.005,.58,.52),vec3(.007,.122,.218),deep);
  lagoon*=.93+.53*chop.y+.3*n1.z+.25*caustic+.41*swell;
  vec3 water=mix(bottom,lagoon,1.-exp(-d*5.1));
  float fresnel=pow(1.-facing,4.);
  water=mix(water,mix(vec3(.64,.88,1.),vec3(.04,.29,.51),deep),fresnel*.37);
  water+=vec3(.96,.975,1.)*(glint*2.1+pow(sat(.39+chop.x+.4*chop.y),6.)*.68);
  // Slow, long wave groups stay visible beyond the capillary ripples.
  float reef=texture(foam,vec2(p.x*.041,p.y*.081)-current*.08,-2.).r;
  water+=smoothstep(4.,21.,-p.y)*vec3(.105,.193,.212)*(reef-.21+.93*swell);
  water=mix(water,vec3(.035,.20,.35),smoothstep(75.,390.,-p.y));
  float edge=depth+.013*n2.z+.01*n3.z+.013*n1.z;
  vec2 advect=p*.26+chop*.031-current*.39;
  float lace=texture(foam,advect).r;
  float spray=texture(foam,p*.69+chop*.04+current*.43).g;
  float wash=exp(-d*2.4)*(.72+.47*smoothstep(-.7,.9,depths.y));
  float crest=smoothstep(.42,1.,depths.y+.56*n1.z)*exp(-d*1.75);
  float rim=1.-smoothstep(.001,.012,abs(edge-.004));
  float bubbles=sat((lace+.68*spray)*(wash+crest*1.2)+rim*(.86+.68*spray));
  water=mix(water,vec3(.975,.988,1.),bubbles);
  vec3 c=mix(land,water,smoothstep(-.003,.003,edge))*light;
  pixel=vec4(c,1.);
}`

// A periodic height spectrum gives the ripples coherent slopes at every scale.
function slopes() {
  const canvas=document.createElement('canvas'), n=256
  canvas.width=canvas.height=n
  const ctx=canvas.getContext('2d'), img=ctx.createImageData(n,n)
  const h=new Float32Array(n*n)
  const at=(x,y)=>(x&255)+((y&255)<<8)
  for(let k=1;k<68;k++){
    const th=k*2.39996, scale=3+k*.83
    const u=Math.round(scale*Math.cos(th)),v=Math.round(scale*Math.sin(th))
    const row=Float32Array.from({length:n},(_,i)=>Math.sin(i*Math.PI/128+th*7)/scale)
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)h[at(x,y)]+=row[(x*u+y*v)&255]
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=at(x,y)*4
    img.data[i]=128+(h[at(x+1,y)]-h[at(x-1,y)])*286
    img.data[i+1]=128+(h[at(x,y+1)]-h[at(x,y-1)])*286
    img.data[i+2]=128+h[at(x,y)]*97
    img.data[i+3]=255
  }
  ctx.putImageData(img,0,0)
  return canvas
}

export async function createSurface(shadow) {
  const images=await Promise.all(['sky','sand','foam'].map(async name=>{
    const img=new Image()
    img.src=new URL(name+'.png',import.meta.url)
    await img.decode()
    return img
  }))
  images.push(shadow,slopes())
  const slots=['sky','sand','foam','shadow','ripples']
  const repeat=i=>i!==0 && i!==3
  return {
    vertexShader,fragmentShader,stride:9,antialias:true,mergeable:true,
    attributes:[['position',0,3],['props',3,3],['color',6,3]],
    bind(gl,program,scope) {
      const flow=gl.getUniformLocation(program,'flow')
      const eye=gl.getUniformLocation(program,'observer')
      const textures=images.map((image,i)=>{
        gl.uniform1i(gl.getUniformLocation(program,slots[i]),i)
        return scope.texture(image,tex=>{
          gl.bindTexture(gl.TEXTURE_2D,tex)
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false)
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE)
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image)
          for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])
            gl.texParameteri(gl.TEXTURE_2D,axis,repeat(i)?gl.REPEAT:gl.CLAMP_TO_EDGE)
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
          gl.generateMipmap(gl.TEXTURE_2D)
        })
      })
      return {
        activate(){textures.forEach((tex,i)=>{
          gl.activeTexture(gl.TEXTURE0+i)
          gl.bindTexture(gl.TEXTURE_2D,tex)
        })},
        update(c){gl.uniform2fv(flow,c.flow);gl.uniform3fv(eye,c.eye)}
      }
    },
    three(T){
      const uniforms={flow:{value:null},observer:{value:null}}
      const textures=images.map((img,i)=>{
        const texture=new T.Texture(img)
        texture.flipY=false
        if(repeat(i)) texture.wrapS=texture.wrapT=T.RepeatWrapping
        texture.needsUpdate=true
        uniforms[slots[i]]={value:texture}
        return texture
      })
      return {uniforms,update(c){uniforms.flow.value=c.flow;uniforms.observer.value=c.eye},
        dispose(){textures.forEach(tex=>tex.dispose())}}
    }
  }
}
