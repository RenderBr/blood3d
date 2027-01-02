import { compactDepthRG, shadow16GLSL } from '../pcf.js'
import { animatedVertex, clockUniforms, trafficLight } from './animation.js'
import { context, programFor, readPixels } from '../world.js'

// Static geometry and sunlight permit one shared, untimed orthographic shadow bake.
// Project along the light onto y=0, storing the highest intersection in two channels.
const lightSpace=`
uniform vec3 sun;
vec2 projectLight(vec3 p){
  vec2 q = p.xz - p.y * sun.xz / sun.y;
  return vec2((q.x+34.)/64., (q.y+12.)/236.);
}`
function bake(geometry,sun) {
  const canvas=Object.assign(document.createElement('canvas'),{width:2048,height:3072})
  const gl=context(canvas)
  const program=programFor(gl,{
    vertexShader:`precision highp float;
      in vec3 position;
      ${lightSpace}
      void main(){
        vec3 p=position*vec3(1.,1.,-1.);
        gl_Position=vec4(projectLight(p)*2.-1.,-p.y/40.,1.);
      }`,
    fragmentShader:`precision highp float;
      out vec4 pixel;
      void main(){
        float d=floor(gl_FragCoord.z*65535.+.5);
        pixel=vec4(floor(d/256.),mod(d,256.),0.,255.)/255.;
      }`
  })
  gl.useProgram(program)
  gl.uniform3fv(gl.getUniformLocation(program,'sun'),sun)
  gl.clearColor(1,1,1,1)
  gl.enable(gl.DEPTH_TEST)
  gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
  const pos=gl.getAttribLocation(program,'position')
  gl.enableVertexAttribArray(pos)
  const v=gl.createBuffer(),i=gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER,v)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,i)
  gl.vertexAttribPointer(pos,3,gl.FLOAT,false,40,0)
  for(const [name,mesh] of geometry){
    if(/^(skyline|walker-|traffic-|crossing|side-traffic|gulls)/.test(name)) continue
    gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices,gl.STREAM_DRAW)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STREAM_DRAW)
    gl.drawElements(gl.TRIANGLES,mesh.indices.length,mesh.indices instanceof Uint32Array?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT,0)
  }
  const data=readPixels(gl)
  gl.deleteBuffer(v);gl.deleteBuffer(i);gl.deleteProgram(program)
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return {data,width:canvas.width,height:canvas.height}
}

const vertexShader=animatedVertex

const fragmentShader=`
precision highp float;
in vec3 p,n;
in vec4 surface;
flat in int actor;
${clockUniforms}
${trafficLight}
uniform sampler2D shadowMap;
uniform vec3 eye;
out vec4 pixel;
${lightSpace}
float hash(vec2 a) {
  vec3 b=fract(vec3(a.xyx)*vec3(.1031,.11369,.13787));
  b+=dot(b,b.yzx+19.19);
  return fract((b.x+b.y)*b.z);
}
float noise(vec2 x) {
  vec2 a=floor(x), f=fract(x);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(a),hash(a+vec2(1,0)),f.x),mix(hash(a+vec2(0,1)),hash(a+1.),f.x),f.y);
}
float clouds(vec2 uv) {
  return noise(uv)*.55+noise(uv*2.3)*.26+noise(uv*5.7)*.13+noise(uv*13.)*.06;
}
#ifdef BLOOD3D_RENDERER
${shadow16GLSL}
#endif
float shade(vec3 P){
  vec2 uv=projectLight(P);
  if(any(lessThan(uv,vec2(.002)))||any(greaterThan(uv,vec2(.998))))return .38;
  vec2 size=vec2(textureSize(shadowMap,0));
  vec2 tile=uv*size-.5;
#ifdef BLOOD3D_RENDERER
  return bloodShadow16(shadowMap,tile,P.y+.055,40.,80.);
#else
  vec2 f=fract(tile);
  float count=0.;
  for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++){
    vec2 w=clamp(2.-abs(vec2(x,y)-f),0.,1.);
    vec2 rg=texelFetch(shadowMap,ivec2(floor(tile))+ivec2(x,y),0).rg;
    float h=40.-dot(rg,vec2(256.,1.))*(80./257.);
    count+=step(h,P.y+.055)*w.x*w.y;
  }
  return count/9.;
#endif
}
vec3 environment(vec3 R){
  float f=atan(R.x,R.z)*3.;
  float h=R.y+noise(vec2(f*5.,2.))*.35-.49;
  h+=.087*noise(p.xz*vec2(1.,2.))+.071*noise(vec2(f*31.,p.y*.48));
  vec3 lower=mix(vec3(.008,.029,.049),vec3(.30,.315,.27),noise(vec2(f*8.,R.y*5.)));
  vec3 sky=mix(vec3(1.,.81,.66),vec3(.37,.61,.8),smoothstep(.0,.82,R.y));
  // Parallax-corrected reflection of the opposite row of houses.
  float hit=(sign(R.x)*11.-p.x)/(abs(R.x)<.001?.001:R.x);
  vec2 wall=p.zy+hit*R.zy;
  wall.y+=min(wall.x*.144,10.656);
  float floorID=hash(vec2(floor(wall.x/10.),4.));
  vec2 pane=fract(wall/vec2(2.,3.5));
  float windowMask=step(.25,pane.x)*step(.27,pane.y)*step(pane.x,.78)*step(pane.y,.84);
  vec3 face=mix(vec3(.186,.246,.295),vec3(.761,.656,.52),floorID)*(.43+.56*step(R.x,0.));
  face=mix(face,lower*.7,windowMask);
  float inRow=smoothstep(.02,.29,abs(R.x))*(1.-smoothstep(10.,10.45,wall.y-4.*floorID));
  vec3 city=mix(mix(lower,sky,smoothstep(-.045,.014,h)),face,inRow);
  float canopy=clouds(wall*.44+moment.y*.01);
  city=mix(city,lower*.62,smoothstep(.48,.575,canopy)*smoothstep(0.,.27,abs(R.x)));
  city=mix(city,vec3(.232,.204,.182),smoothstep(.02,.39,-R.y));
  return city+vec3(1.,.68,.39)*pow(max(0.,dot(R,sun)),24.)*.94;
}
float line(float d,float w) {return 1.-smoothstep(w,w+max(.001,fwidth(d)),abs(d));}
void main(){
  int kind=int(surface.a+.5);
  vec3 N=normalize(n), V=normalize(eye-p);
  if(dot(N,V)<0.&&kind!=5) N=-N;
  float grain=hash(gl_FragCoord.xy)-.5;
  vec3 base=surface.rgb;
  vec3 c=base;
  vec3 warm=vec3(1.,.785,.57);
  float height=-V.y;
  vec2 skyUV=vec2(-V.x,-V.y);
  float dusk=moment.z;
  vec2 breeze=vec2(sin(moment.y),cos(moment.y)-1.);
  vec3 horizon=vec3(.877,.764,.682);
#ifndef BLOOD3D_SPECIALIZED
  if(kind==6){
    float pattern=clouds(skyUV*vec2(7.,21.)+vec2(3.01,1.84)+breeze*1.65);
    c=mix(horizon,vec3(.875,.789,.772),height*2.95);
    c+=vec3(.1,.083,.064)*(pattern-.48)+.029*smoothstep(-.18,.23,-V.x);
    vec3 evening=mix(vec3(.925,.542,.39),vec3(.228,.301,.49),smoothstep(.055,.327,height));
    c=mix(c,evening+dusk*(pattern-.49)*.31,dusk);
    c+=vec3(.19,.092,.022)*exp(-34.*length(skyUV-vec2(.119,.099)))*dusk;
  }else
#endif
  {
    float shadow=shade(p);
    if(kind==5)shadow=mix(shadow,.42,.16);
    float lambert=max(0.,dot(sun,N));
    vec3 cool=vec3(.42,.537,.647);
    vec3 direct=warm*shadow*(1.-dusk*.67);
    vec3 R=reflect(-V,N);
    float fresnel=pow(1.-clamp(dot(N,V),0.,1.),3.);
    float sparkle=pow(max(0.,dot(R,sun)),105.)*shadow;
    float grit=noise(p.xz*31.+p.y*4.);
#ifndef BLOOD3D_SPECIALIZED
    if(kind==1){
      float x=abs(p.x), d=p.z;
      float lanes=noise(vec2(p.x*1.52,d*.123));
      float paving=clouds(p.xz*vec2(.86,.26));
      float aggregate=.58*grit+.42*noise(p.xz*113.);
      float wear=1.+.16*(lanes-.5)+.18*(paving-.5)+.141*(aggregate-.5)+.043*grain;
      float mark=line(x-.114,.051)*step(d,70.);
      float dash=step(90.,d)*step(mod(d,6.5),2.8)*line(p.x,.06);
      float crosswalk=(line(d-72.3,1.05)+line(d-87.,.84)+line(d-155.,.74))*step(x,6.6)*step(mod(p.x+.51,1.48),.56);
      float stripe=clamp(mark+dash+crosswalk,0.,1.)*smoothstep(.11,.39,aggregate);
      base=mix(base,vec3(.995,.597,.113),stripe);
      float seam=line(x-6.94,.019);
      float cracks=line(p.x-.32*noise(p.zx*1.45)-1.7+.045*(d-24.),.006)*smoothstep(.43,.66,lanes);
      float cover=length(p.xz-vec2(-2.37,32.7));
      float iron=1.-smoothstep(.319,.348,cover);
      base*=wear*(1.-.24*seam-.46*cracks-iron*(.39+.087*sin(cover*144.)));
      float ao=1.-.72*smoothstep(4.15,5.27,x)*step(x,7.12);

      ao*=1.-.15*smoothstep(48.,84.,d);
      ao*=1.-.33*line(d-21.3-1.18*p.x,.192);
      ao*=1.-.32*line(d-21.16-1.18*p.x,.042);

      float longShadow=smoothstep(.07,.21,p.x-1.8-.025*(d-20.))*(1.-smoothstep(2.64,2.89,p.x-.025*(d-20.)));
      float bars=1.-smoothstep(.07,.18,abs(mod(d+.2*p.x,1.51)-.64));
      ao*=1.-.32*longShadow*max(bars,max(line(p.x-2.09-.025*(d-20.),.07),line(p.x-2.54-.025*(d-20.),.043)));
      c=base*(cool*.86+direct*.70)*ao;
      c+=shadow*vec3(.049,.039,.031)*(.64+lanes);
    }else
#endif
    if(kind==5){
      float flecks=hash(floor((p.xy+p.z*.61)*18.));
      float rim=pow(max(0.,dot(sun,N)),.7);
      c=base*(vec3(.48,.64,.72)+direct*(.68+rim*1.95))*(.81+flecks*.42);
      c+=vec3(.62,.26,.041)*shadow*rim*rim*.47;
      float fleck=noise((p.xy+p.z*.36)*8.6);
      c*=.75+.49*fleck;
      c+=vec3(.36,.293,.085)*pow(fleck,4.)*(.34+shadow);
    }
#ifndef BLOOD3D_SPECIALIZED
    else if(kind==2||kind==3||kind==4){
      vec3 env=environment(R);
      float streetHeight=actor>0?p.y-cars[actor-1].y:p.y+min(.144*p.z,10.656);
      float edge=smoothstep(.42,.87,R.y);
      float rim=pow(max(0.,dot(R,normalize(vec3(.21,.74,.7)))),8.);
      if(kind==2){
        c=base*(cool*(.79+.22*N.y)+direct*lambert*1.13);
        c=mix(c,env,.14+.57*fresnel+.12*max(0.,N.y));
        c+=warm*rim*(.29+.32*shadow)+vec3(.234,.22,.201)*pow(max(0.,N.y),7.)*shadow;
        c*=.65+.35*smoothstep(.18,.93,streetHeight);
        c+=warm*shadow*pow(max(0.,dot(R,sun)),11.)*.266;
      }else if(kind==3){
        float tint=smoothstep(.89,1.69,streetHeight);
        c=vec3(.016,.033,.046)+env*(.104+.61*fresnel+.21*tint)*(.31+.69*edge);
        c+=vec3(.043,.093,.121)*tint;
        c*=1.-.36*smoothstep(1.34,1.58,streetHeight);
        c+=vec3(.037,.045,.052)*noise(p.xz*2.);
      }else{
        c=env*.97+base*.15;
      }
      float glint=pow(max(0.,1.-abs(N.y-.385)),14.)*smoothstep(.54,.94,abs(N.x));
      c+=sparkle*warm*1.7+warm*glint*(.42+.33*shadow);
    }else if(kind==8){
      c=base*(.88+.21*shadow);
    }else if(kind==9){
      c=base*.34+environment(R)*(.28+.43*fresnel);
      c*=.8+.19*smoothstep(.18,.57,fract(p.y*5.9));
    }else if(kind>=18){
      float along=abs(N.z)>.5?p.x:p.z;
      float mortar=0.;
      float streaks=noise(vec2(3.*along,p.y*.6));
      if(kind==18){
        vec2 brick=vec2(along*2.84+.5*mod(floor(p.y*7.2),2.),p.y*7.2);
        base=mix(base,vec3(.628,.336,.212),.84)*(.72+hash(floor(brick))*.38);
        mortar=.16*(1.-smoothstep(.032,.115,min(fract(brick.x),fract(brick.y))));
      }else if(kind==19){
        float board=fract(p.y*4.2);
        base*=.765+.22*smoothstep(0.,.24,board)+.042*board;
        mortar=.083*step(.89,board);
      }
      float detail=.87+.083*streaks+.11*noise(vec2(along,p.y)*14.);
      float ambient=.46+.54*smoothstep(.36,2.68,p.y+min(.144*p.z,10.6));
      c=(base*detail+mortar)*(cool+direct*(.26+lambert))*ambient;
    }else if(kind==11){
      float glazing=step(.48,fract(p.x*.42))*step(.36,fract(p.y*.32));
      c=base*(.67-.31*glazing-.08*step(.88,fract(p.y*.32)));
    }
#endif
    else{
      float textureNoise=.96+.11*(grit-.25);
#ifndef BLOOD3D_SPECIALIZED
      if(kind==7) textureNoise*=1.-.24*(1.-smoothstep(.01,.053,abs(mod(p.z+1.,2.25)-1.)));
#endif
      if(kind==10) textureNoise*=.72+.42*noise(p.xz*26.+p.y*.9);
      c=base*(cool*(.88+.22*N.y)+direct*(.18+1.04*lambert))*textureNoise;
#ifndef BLOOD3D_SPECIALIZED
      if(kind==0 && abs(p.x)>10.5) {
        c*=.9+.11*noise(p.xz*.72+p.y*.18)+.061*step(.25,fract(p.y*3.7));
      }
#endif
    }
    c*=mix(vec3(1.),vec3(.34,.394,.567),dusk);
#ifndef BLOOD3D_SPECIALIZED
    if(kind==1)c=litStreet(c,shadow);
    if(kind==7||kind==1){
      for(int w=0;w<8;w++){
        vec2 delta=p.xz-people[w].xz;
        c*=1.-.51*exp(-15.*dot(delta,delta));
        vec2 shadePos=delta+vec2(.29,.86);
        float along=dot(shadePos,normalize(vec2(.31,.94)));
        float across=dot(shadePos,normalize(vec2(-.94,.31)));
        c*=1.-.35*shadow*exp(-22.*across*across-along*along);
      }
    }
    if(kind==9){
      vec2 cell=floor(vec2(mix(abs(p.x),p.z,step(.5,abs(N.x)))*.49,p.y*.293));
      float id=hash(cell);
      float blinds=.82+.18*smoothstep(.23,.33,fract(p.y*8.));
      float warmWindow=smoothstep(.57,.624,id*.52+dusk*.362);
      c+=mix(vec3(.65,.56,.44),vec3(.974,.487,.165),hash(cell+134.))*blinds*warmWindow*(.19+.78*dusk);
    }
    if(kind==17)c+=vec3(1.,.74,.42)*smoothstep(.08,.53,dusk);
    if(kind==13)c=vec3(1.,.955,.841);
    if(kind==14)c=vec3(.57,.025,.015)+vec3(.61,.119,.034)*max(dusk*.72,drive[actor-1].z);
    if(kind==15&&drive[9].w>.01&&fract(moment.x*1.5)<.53)c=vec3(1.,.58,.024);
#endif
    float distanceFog=1.-exp(-max(0.,p.z-24.)*.00305);
    vec3 fog=mix(vec3(.396,.473,.537),horizon,smoothstep(124.,635.,p.z));
    fog+=.058*clouds(skyUV*19.+p.z*.003);
    fog=mix(fog,mix(vec3(.157,.187,.274),vec3(.87,.476,.354),smoothstep(123.,649.,p.z)),dusk);
    c=mix(c,fog,distanceFog*(kind==13||kind==14?.51:1.));
    if(dusk>.03){
      vec3 ray=-V;
      float flare=0.;
      for(int i=0;i<6;i++){
        float depth=54.+30.*float(i);
        float road=-min(.144*depth,10.656)-.038*clamp(depth-89.,0.,69.)+.076*max(depth-172.,0.);
        float u=(depth-eye.z)/max(.01,ray.z);
        vec2 hit=eye.xy+ray.xy*u;
        vec2 diff=vec2(abs(hit.x)-5.05,hit.y-road-9.69);
        float distance=length(diff);
        flare+=(1.-smoothstep(.03,.13,distance)+.66*exp(-distance*2.35))*smoothstep(depth-1.,depth,p.z);
      }
      c+=flare*vec3(1.,.62,.262)*smoothstep(.12,.76,dusk);
    }
  }
  c=(c-.45)*1.065+.45;
  c=vec3(.034,.059,.076)+c*vec3(.976,.96,.927);
  pixel=vec4(c+grain*.017,1.);
}`

export function makeSurface(geometry,lighting) {
  const [x,y,z]=lighting.toward_light,sun=[x,y,-z]
  const {data,width,height}=bake(geometry,sun)
  const shadow=compactDepthRG(data,width,height)
  return { vertexShader,fragmentShader,mergeable:true,antialias:true,stride:10,attributes:[['position',0,3],['normal',3,3],['pigment',6,4]],
    depthPrepass:{minArea:.04,focus:[0,0,0],radius:55},
    vertexPacking:{first:'normal',unit:2},
    visibility(draw) {
      const mesh=geometry.get(draw.shape)
      // Rigs animate outside their bind poses. Keep them visible. Static
      // positions are already in world space. animation.js bounds wind by
      // 1.53 * (.118,.0,.052) + (.026,.042,.012) metres.
      if (!mesh || mesh.vertices[9]>=1000) return {mesh}
      const parts=mesh.branches?.map(branch=>({
        end:branch.end,
        parts:[{end:branch.leaves[0].twig},
          ...branch.leaves.map(leaf=>({end:leaf.offset+leaf.count*6}))]
      }))
      return {mesh,padding:[.207,.043,.092],parts,specialize:!!parts}
    },
    bind(gl,program,scope){
      const texture=shadow.upload(gl,scope)
      gl.uniform1i(gl.getUniformLocation(program,'shadowMap'),0)
      gl.uniform3fv(gl.getUniformLocation(program,'sun'),sun)
      const eye=gl.getUniformLocation(program,'eye')
      const [cars,drive,people,moment]=['cars[0]','drive[0]','people[0]','moment'].map(name=>gl.getUniformLocation(program,name))
      return {activate(){
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D,texture)
      },update(c){
        if(eye) gl.uniform3f(eye,c.eye[0],c.eye[1],-c.eye[2])
        if(cars) gl.uniform4fv(cars,c.cars)
        if(drive) gl.uniform4fv(drive,c.drive)
        if(people) gl.uniform4fv(people,c.people)
        gl.uniform3f(moment,c.seconds,c.phase,c.dusk)
      }}
    },
    three(T){
      const texture=new T.DataTexture(data,width,height,T.RGBAFormat)
      texture.needsUpdate=true
      const eye=new T.Vector3()
      const uniforms={eye:{value:eye},sun:{value:sun},shadowMap:{value:texture},
        cars:{value:null},drive:{value:null},people:{value:null},moment:{value:new T.Vector3()}}
      return {uniforms,update(c){
        eye.set(c.eye[0],c.eye[1],-c.eye[2])
        for(const key of ['cars','drive','people'])uniforms[key].value=c[key]
        uniforms.moment.value.set(c.seconds,c.phase,c.dusk)
      },dispose(){texture.dispose()}}
    }
  }
}
