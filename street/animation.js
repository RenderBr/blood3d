import { vehicles, walkers } from './motion.js'

export const clockUniforms=`
uniform vec4 cars[${vehicles}],drive[${vehicles}],people[${walkers}];
uniform vec3 moment; // elapsed seconds, cycle in radians, twilight
`

// Local vehicle and pedestrian rigs are transformed in exactly the same shader
// on both paths. Keep per-frame uploads small even for articulated geometry.
export const animatedVertex=`
precision highp float;
in vec3 position;
#ifndef BLOOD3D_PACKED
in vec3 normal;
in vec4 pigment;
#endif
uniform mat4 projectionMatrix, viewMatrix;
${clockUniforms}
out vec3 p,n;
out vec4 surface;
flat out int actor;
mat2 rotate2(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
void main(){
#ifdef BLOOD3D_PACKED
  vec3 normal=blood3dAttribute(0).xyz;
  vec4 pigment=blood3dAttribute(1);
#endif
  p=position*vec3(1.,1.,-1.);
  n=normal;
  int packedID=int(pigment.a+.5);
#ifdef BLOOD3D_SPECIALIZED
  actor=0; // Only unrigged foliage enters this shader variant.
#else
  actor=packedID/1000;
#endif
  int part=packedID%1000/40;
  int material=packedID%40;
  surface=vec4(pigment.rgb,float(material));
  float phase=moment.y;
  if(actor>0&&actor<=${vehicles}){
    vec4 pose=cars[actor-1],motion=drive[actor-1];
    if(part!=0){
      float l=actor==10?2.405:2.29;
      vec3 axle=vec3(sign(p.x)*.89,.342,part==1?.83-l:l-.8);
      p-=axle;
      p.yz=rotate2(-motion.y)*p.yz;
      n.yz=rotate2(-motion.y)*n.yz;
      if(part==1){
        p.xz=rotate2(motion.w)*p.xz;
        n.xz=rotate2(motion.w)*n.xz;
      }
      p+=axle;
    }
    p.xz=rotate2(-pose.w)*p.xz;
    n.xz=rotate2(-pose.w)*n.xz;
    p.zy=rotate2(atan(motion.x))*p.zy;
    n.zy=rotate2(atan(motion.x))*n.zy;
    p+=pose.xyz;
  }else if(actor>=12&&actor<20){
    vec4 pose=people[actor-12];
    float gait=phase*83.+float(actor)*1.936;
    float cycle=gait+float(part%2)*3.14159265;
    float stride=.417*sin(cycle);
    if(part==3||part==4){
      p.yz=rotate2(-.67*pow(max(0.,cos(cycle)),2.))*(p.yz-vec2(.47,0.))+vec2(.47,0.);
    }
    if(part>=1&&part<=4) p.yz=rotate2(stride)*(p.yz-vec2(.87,0.))+vec2(.87,0.);
    if(part>=5) p.yz=rotate2(-.78*stride)*(p.yz-vec2(1.39,0.))+vec2(1.39,0.);
    p.y+=.027*cos(gait*2.);
    p.x+=.025*sin(gait);
    p.xz=rotate2(-pose.w)*p.xz;
    p+=pose.xyz;
  }else if(actor>=20){
    float id=float(actor-20);
    float t=fract(moment.x/32.+.28);
    float flap=sin(phase*251.+id*2.3)*(.43+.37*sin(phase*29.+id));
    float wing=abs(p.z);
    p.zy=rotate2(flap*sign(p.z))*p.zy;
    p.z+=wing*.12;
    p.xz=rotate2(-.64)*p.xz;
    p+=vec3(170.*(t-.5)-id*1.65,14.+8.*t+sin(id*1.45)*1.31+sin(phase*6.+id)*.54,82.+34.*t+id*3.4);
  }else if(material==5||material==10){
    float level=clamp((p.y+min(p.z*.144,10.65)-1.)*.074,0.,1.);
    float wind=sin(phase*31.+p.z*.43)+.53*sin(phase*48.+p.x*.74+p.y*.83);
    vec3 offset=vec3(.118*wind,.021*sin(p.z+phase*56.),.052*wind)*level;
    if(material==5){
      float gust=sin(dot(p,vec3(3.7,5.1,.9))+phase*108.);
      offset+=vec3(.026,.021,.012)*gust;
      n.x+=.21*gust;
    }
    p+=offset;
  }
  gl_Position=projectionMatrix*viewMatrix*vec4(p*vec3(1.,1.,-1.),1.);
}`

export const trafficLight=`
float boxDistance(vec2 coords,vec2 halfExtent){
  vec2 q=abs(coords)-halfExtent;
  return length(max(q,0.))+min(max(q.x,q.y),0.);
}
// Soft contact occlusion, low-sun penumbra and headlight pools in car space.
vec3 litStreet(vec3 road, float shadow){
  float ao=1.;
  vec3 lamps=vec3(0.);
  for(int i=0;i<${vehicles};i++){
    vec4 car=cars[i];
    vec2 delta=p.xz-car.xz;
    if(dot(delta,delta)>410.) continue;
    float s=sin(car.w),c=cos(car.w);
    mat2 inverseYaw=mat2(c,s,-s,c);
    vec2 v=inverseYaw*delta;
    float body=boxDistance(v,vec2(.87,2.07));
    ao*=mix(.125,1.,smoothstep(-.23,.54,body));
    float penumbra=boxDistance(inverseYaw*(delta+vec2(.52,1.45)),vec2(1.13,3.17));
    ao*=1.-.47*shadow*(1.-smoothstep(-.2,.25,penumbra));
    float ahead=-v.y-2.;
    if(ahead>0.){
      float beam=abs(abs(v.x)-.62-ahead*.048);
      float light=smoothstep(0.,1.6,ahead)*(1.-smoothstep(2.,16.,ahead));
      lamps+=vec3(1.,.856,.622)*(.035+.34*moment.z)*light*exp(-beam*beam/(.25+.026*ahead*ahead));
    }else if(v.y>2.){
      lamps+=vec3(.39,.025,.006)*(.12+drive[i].z)*exp(-abs(abs(v.x)-.62)*3.-(v.y-2.)*.72);
    }
  }
  float pool=length(vec2(abs(p.x)-5.06,mod(p.z-9.,30.)-15.));
  lamps+=vec3(.83,.503,.226)*.25*moment.z*exp(-.052*pool*pool);
  return road*ao+lamps;
}`
