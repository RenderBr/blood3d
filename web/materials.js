// Keep one program per map/light layout. The material is a packed block of
// nine vec4s, written with one call even when consecutive draws differ.
const surfaceModels = ['standard','physical','lambert','phong','toon','matcap','normal','depth','shadow']
const surfaceTones = ['none','reinhard','aces']
const surfaceBindings = new WeakMap()

export function prepareMaterial(descriptor={}) {
  const m = {
    model:'standard',roughness:1,metalness:0,emissive:[0,0,0],occlusion_strength:1,normal_scale:1,
    tone_mapping:'none',exposure:1,transmission:0,thickness:0,attenuation_distance:0,
    attenuation_color:[1,1,1],ior:1.5,specular:1,specular_color:[1,1,1],clearcoat:0,
    clearcoat_roughness:0,anisotropy:0,anisotropy_rotation:0,sheen:0,sheen_color:[1,1,1],
    sheen_roughness:.5,dispersion:0,iridescence:0,iridescence_ior:1.3,iridescence_thickness:400,
    shininess:30,...descriptor
  }
  const model = surfaceModels.indexOf(m.model), tone = surfaceTones.indexOf(m.tone_mapping)
  if (model<0 || tone<0) throw Error('Material: unknown shading model or tone mapping')
  const finite = x=>Number.isFinite(x) && Number.isFinite(Math.fround(x))
  for (const k of ['roughness','metalness','occlusion_strength','transmission','specular','clearcoat',
                   'clearcoat_roughness','anisotropy','sheen','sheen_roughness','iridescence']) {
    if (!finite(m[k]) || m[k]<0 || m[k]>1) throw Error('Material: expected '+k+' in [0,1]')
  }
  for (const k of ['exposure','thickness','attenuation_distance','dispersion','iridescence_thickness','shininess']) {
    if (!finite(m[k]) || m[k]<0) throw Error('Material: expected finite nonnegative '+k)
  }
  for (const k of ['ior','iridescence_ior','normal_scale','anisotropy_rotation']) {
    if (!finite(m[k]) || (k.endsWith('ior') && m[k]<1)) throw Error('Material: invalid '+k)
  }
  for (const k of ['emissive','attenuation_color','specular_color','sheen_color']) {
    const c=m[k]
    if (c?.length!==3 || !Array.from(c).every(x=>finite(x)&&x>=0&&(k==='emissive'||x<=1)))
      throw Error('Material: invalid linear RGB '+k)
  }
  return new Float32Array([
    model,m.roughness,m.metalness,m.occlusion_strength,
    ...m.emissive,m.normal_scale,
    m.transmission,m.thickness,m.attenuation_distance,m.ior,
    ...m.attenuation_color,m.dispersion,
    ...m.specular_color,m.specular,
    m.clearcoat,m.clearcoat_roughness,m.anisotropy,m.anisotropy_rotation,
    ...m.sheen_color,m.sheen,
    m.sheen_roughness,m.iridescence,m.iridescence_ior,m.iridescence_thickness,
    m.shininess,tone,m.exposure,0
  ])
}

export function bindMaterial(gl,program,material) {
  if (!surfaceBindings.has(program)) surfaceBindings.set(program,gl.getUniformLocation(program,'surface[0]'))
  gl.uniform4fv(surfaceBindings.get(program),material)
}

export const materialShader = `
uniform mat4 viewMatrix, projectionMatrix;
uniform vec4 surface[9];
const float invSurfacePi = 0.31830988618;
float surfaceOcclusion;
vec2 surfaceMR;
vec3 surfaceEmission;
vec3 surfaceTangent = vec3(0.);
float surfaceSlope;

float surfaceNormalScale() { return surface[1].w; }
int surfaceModel() { return int(surface[0].x); }

vec2 surfaceUV(vec2 uv,vec3 n,vec3 p) {
  if (surfaceModel()!=5) return uv;
  vec3 v = projectionMatrix[3][3]==1. ? vec3(0.,0.,1.) : normalize(-(viewMatrix*vec4(p,1.)).xyz);
  vec3 x = normalize(vec3(v.z,0.,-v.x));
  vec3 normal = mat3(viewMatrix)*n;
  return .5+.495*vec2(dot(x,normal),dot(cross(v,x),normal));
}

float surfaceFifth(float c) {
  float x=clamp(1.-c,0.,1.);
  return x*x*x*x*x;
}

vec3 surfaceF0(vec3 base,float metal) {
  float ior = surface[2].w;
  float r = (ior-1.)/(ior+1.);
  return mix(surface[4].rgb*surface[4].w*r*r,base,metal);
}

// Thin-film phase for three representative wavelengths in nanometers.
// This is a single internal reflection approximation.
vec3 surfaceFresnel(vec3 f0,float cosine,float metal) {
  vec3 f = mix(f0,vec3(mix(surface[4].w,1.,metal)),surfaceFifth(cosine));
  if (surface[7].y==0. || surface[7].w==0.) return f;
  float n=surface[7].z;
  float path=2.*surface[7].w*sqrt(max(n*n-1.+cosine*cosine,0.));
  float film=(n-1.)/(n+1.);
  vec3 phase=6.28318530718*path/vec3(650.,530.,460.);
  vec3 interference=2.*film*sqrt(max(vec3(0.),f))*(1.-f)*cos(phase);
  return clamp(f+surface[7].y*interference,0.,1.);
}

// Anisotropic Trowbridge-Reitz distribution with height-correlated
// Smith masking. Isotropic surfaces avoid constructing a tangent frame.
float surfaceGGX(vec3 n,vec3 v,vec3 l,vec3 h,float rough,float aniso) {
  float a = max(.045,rough);
  a *= a;
  float nl=max(dot(n,l),0.), nv=max(dot(n,v),0.), nh=max(dot(n,h),0.);
  float d,gv,gl;
  if (aniso==0.) {
    float a2=a*a, divisor=1.+(a2-1.)*nh*nh;
    d=a2/(divisor*divisor);
    gv=sqrt(a2+(1.-a2)*nv*nv);
    gl=sqrt(a2+(1.-a2)*nl*nl);
  } else {
    vec3 t=surfaceTangent - n*dot(surfaceTangent,n);
    if (dot(t,t)<1e-8) t=cross(n,abs(n.y)<.99?vec3(0.,1.,0.):vec3(1.,0.,0.));
    t=normalize(t);
    t=t*cos(surface[5].w)+cross(n,t)*sin(surface[5].w);
    mat3 frame=transpose(mat3(t,cross(n,t),n));
    vec3 widths=vec3(mix(a,1.,aniso*aniso),a,1.);
    vec3 e=(frame*h)/widths;
    float q=dot(e,e);
    d=1./(widths.x*widths.y*q*q);
    gv=length((frame*v)*widths);
    gl=length((frame*l)*widths);
  }
  return .5*invSurfacePi*d/max(1e-6,gv*nl+gl*nv);
}

float surfaceRoughness() { return min(1.,max(.045,surfaceMR.g*surface[0].y)+surfaceSlope); }
float surfaceMetal() { return clamp(surfaceMR.r*surface[0].z,0.,1.); }
float surfaceCoat(float nv) { return surface[5].x*(.04+.96*surfaceFifth(nv)); }

// Tensor-product Bernstein fit for 1 / E - 1, where E is the directional
// albedo of unit-Fresnel GGX with height-correlated masking. Fit by least
// squares on a 31x30 (roughness, N.V) grid with 80x64 half-vector samples
// per cell. The roughness^2 factor enforces zero loss for perfect mirrors.
vec4 surfaceBasis(float x) {
  float y=1.-x;
  return vec4(y*y*y,3.*x*y*y,3.*x*x*y,x*x*x);
}
float surfaceLoss(float rough,float nv) {
  const mat4 coeff=mat4(
     7.3987,-2.1226, .4663,.0176,
    -4.8598, 4.3619, .2007,.9991,
      .2363, -.9173,1.2098,1.5114,
     -.0721,  .1225, .2100,2.2675);
  return max(0.,rough*rough*dot(surfaceBasis(rough),coeff*surfaceBasis(nv)));
}

// The lighting loop applies irradiance and the cosine term after this call.
vec3 directBRDF(vec3 base,vec3 N,vec3 V,vec3 L) {
  int model=surfaceModel();
  vec3 diffuse=base*invSurfacePi;
  if (model==2) return diffuse;
  float nl=max(0.,dot(N,L));
  if (model==4) return diffuse*(nl<.5?.35:1.)/max(nl,1e-6);
  if (model>4 || nl<=0.) return vec3(0.);
  vec3 H=normalize(V+L);
  float nh=max(dot(N,H),0.), vh=max(dot(V,H),0.), nv=max(dot(N,V),0.);
  if (model==3) {
    float gloss=surface[8].x;
    vec3 spec=mix(surface[4].rgb*surface[4].w,vec3(1.),surfaceFifth(vh));
    return diffuse+spec*((gloss+2.)*.125*invSurfacePi)*pow(nh,max(.0001,gloss));
  }
  float rough=surfaceRoughness(), metal=surfaceMetal();
  vec3 f0=surfaceF0(base,metal);
  vec3 F=surfaceFresnel(f0,vh,metal);
  // Only the dielectric fraction contributes diffuse light.
  vec3 dielectric=surfaceFresnel(surfaceF0(base,0.),vh,0.);
  vec3 lobes=diffuse*(1.-dielectric)*(1.-metal)*(1.-surface[2].x);
  vec3 compensation=1.+f0*surfaceLoss(rough,nv);
  lobes+=F*compensation*surfaceGGX(N,V,L,H,rough,surface[5].z);
  if (surface[6].w>0.) {
    float exponent=1./max(.01,surface[7].x);
    float cloth=.5*(2.+exponent)*pow(max(1.-nh*nh,0.),.5*exponent)*invSurfacePi;
    lobes+=surface[6].rgb*surface[6].w*cloth/max(.001,4.*(nv+nl-nv*nl));
  }
  if (surface[5].x>0.) {
    float specular=.04+.96*surfaceFifth(vh);
    float coatRough=min(1.,max(.045,surface[5].y)+surfaceSlope);
    lobes=lobes*(1.-surfaceCoat(nv))+surface[5].x*specular*surfaceGGX(N,V,L,H,coatRough,0.);
  }
  return lobes;
}

#ifdef SURFACE_TRANSMISSION
uniform highp sampler2D transmissionImage;
#endif

vec3 surfaceTransmission(vec3 ray,float rough) {
#ifdef SURFACE_TRANSMISSION
  vec4 p=projectionMatrix*viewMatrix*vec4(worldPoint+ray*surface[2].y,1.);
  if (p.w>0. && all(lessThanEqual(abs(p.xy),vec2(p.w)))) {
    vec2 uv=.5*(p.xy/p.w+1.);
    vec2 blur=vec2(rough*rough*surface[2].y/p.w*.08,0.);
    return .25*(texture(transmissionImage,uv+blur).rgb+texture(transmissionImage,uv-blur).rgb+
                 texture(transmissionImage,uv+blur.yx).rgb+texture(transmissionImage,uv-blur.yx).rgb);
  }
#endif
  return environment(ray,rough);
}

vec3 surfaceGlass(vec3 N,vec3 V,float rough) {
  float ior=surface[2].w;
  vec3 ray=refract(-V,N,1./ior);
  vec3 color=surfaceTransmission(ray,rough);
  if (surface[3].w>0.) {
    float spread=(ior-1.)*.025*surface[3].w;
    color.r=surfaceTransmission(refract(-V,N,1./max(1.,ior-spread)),rough).r;
    color.b=surfaceTransmission(refract(-V,N,1./(ior+spread)),rough).b;
  }
  if (surface[2].z>0. && surface[2].y>0.) {
    float path=surface[2].y/max(.001,abs(dot(ray,N)));
    color*=pow(surface[3].rgb,vec3(path/surface[2].z));
  }
  return color;
}

vec3 indirectBRDF(vec3 base,vec3 N,vec3 V,vec3 irradiance) {
  int model=surfaceModel();
  float ao=mix(1.,clamp(surfaceOcclusion,0.,1.),surface[0].w);
  vec3 diffuse=base*irradiance*invSurfacePi;
  if (model>=2) return diffuse*ao;
  float rough=surfaceRoughness(),metal=surfaceMetal(),nv=max(0.,dot(N,V));
  vec3 F=surfaceFresnel(surfaceF0(base,metal),nv,metal);
  vec3 reflected=reflect(-V,N);
  vec3 ambient=environment(reflected,rough)*F;
  vec3 transmitted=vec3(0.);
  if (surface[2].x>0.) transmitted=base*surfaceGlass(N,V,rough);
  ambient+=(1.-F)*(1.-metal)*mix(diffuse,transmitted,surface[2].x);
  if (surface[5].x>0.) ambient=mix(ambient,environment(reflected,surface[5].y),surfaceCoat(nv));
  return ambient*ao;
}

vec3 finishMaterial(vec3 color,vec3 base,vec3 N,vec3 V,inout float alpha) {
  int model=surfaceModel();
  if (model==5) return base;
  if (model==6) return .5+.5*mat3(viewMatrix)*N;
  if (model==7) return vec3(1.-gl_FragCoord.z);
  if (model==8) { alpha*=1.-shadowVisibility; return base; }
  return color+surface[1].rgb*surfaceEmission;
}

vec3 toneMaterial(vec3 color) {
  color=max(vec3(0.),color*surface[8].z);
  if (surface[8].y==1.) return color/(1.+color);
  if (surface[8].y==2.) {
    color=min(color,vec3(1.e4));
    return clamp((color*(2.51*color+.03))/(color*(2.43*color+.59)+.14),0.,1.);
  }
  return color;
}
`
