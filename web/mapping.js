import { acquireTexture } from './textures.js'

// UVTransform follows Three's setUvTransform order, in WebGL column order.
export function uvMatrix({offset=[0,0],repeat=[1,1],center=[0,0],rotation=0,gltf_transform=false}={}) {
  for (const pair of [offset,repeat,center]) {
    if (pair?.length!==2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) throw Error('Expected a finite UV pair')
  }
  const [x,y] = offset, [a,b] = repeat, [u,v] = center
  if (!Number.isFinite(rotation)) throw Error('Expected UV rotation in radians')
  const c = Math.cos(rotation), s = Math.sin(rotation)
  // KHR_texture_transform scales before rotating. This changes both
  // off-diagonal terms when the scale differs between U and V.
  const matrix = gltf_transform
    ? new Float32Array([a*c,-a*s,0, b*s,b*c,0, x+u-a*c*u-b*s*v,y+v+a*s*u-b*c*v,1])
    : new Float32Array([a*c,-b*s,0, a*s,b*c,0, x+u-a*(c*u+s*v),y+v+b*(s*u-c*v),1])
  if (!matrix.every(Number.isFinite)) throw Error('UV transform overflows float32')
  return matrix
}

// Convert the portable Blood layout to the same descriptors used by JS.
// A loaded image remains owned by the asset manager for context restoration.
export function pageMaps(maps, loaded) {
  const result = {output:maps.output,exposure:maps.exposure}
  for (const slot of ['color','normal','occlusion','metallic_roughness','emissive']) {
    const entry = maps[slot]
    if (!entry) continue
    const t = entry.texture
    let data = t.data
    if (t.images.length) {
      const sources = t.images.map(id => {
        if (!loaded?.has(id)) throw Error('Missing image asset '+id)
        return loaded.get(id)
      })
      data = t.target==='cube' ? sources : sources[0]
    } else if (t.target==='cube') {
      const n = data.length/6
      data = Array.from({length:6},(_,i)=>data.slice(i*n,(i+1)*n))
    }
    result[slot] = {...entry,texture:{
      target:t.target,format:t.format,colorSpace:t.color_space,data,
      width:t.width || undefined,height:t.height || undefined,depth:t.depth,
      flipY:t.flip_y,premultiplyAlpha:t.premultiply_alpha,
      wrapS:t.wrap_s,wrapT:t.wrap_t,wrapR:t.wrap_r,minFilter:t.min_filter,magFilter:t.mag_filter,
      mipmaps:t.mipmaps,anisotropy:t.anisotropy
    }}
  }
  return result
}

const mappingColor = `
vec3 toLinear(vec3 c) {
  return mix(pow((c + 0.055) / 1.055,vec3(2.4)), c / 12.92, lessThanEqual(c,vec3(0.04045)));
}
vec3 toSrgb(vec3 c) {
  return mix(1.055 * pow(max(c,vec3(0.0)),vec3(1.0/2.4)) - 0.055, 12.92 * c, lessThanEqual(c,vec3(0.0031308)));
}
`

// A single specialized shader covers a mesh's color, normal and material
// maps. Only validated attribute names and fixed GLSL fragments enter source.
export function prepareMapping(layout,maps,pass=false,shading,copies=false) {
  const {color,normal,output='srgb',exposure=1} = maps
  if (maps.transmission && !shading) throw Error('Transmission requires a surface material')
  if (!pass && !color && !normal) throw Error('Supply a color or normal map')
  if (!['linear','srgb'].includes(output) || !Number.isFinite(exposure) || !Number.isFinite(Math.fround(exposure)) || exposure<0) {
    throw Error('Expected linear or srgb output and nonnegative exposure')
  }
  const attributes = new Set()
  const textures = new Map()
  let vertex = '', assign = '', fragment = mappingColor
  function checkSurfaceMap(slot,t,channel='rgb') {
    if (slot==='color'||slot==='normal') return
    if (!shading || (t.target??'2d')!=='2d' || channel!=='rgb' || t.premultiplyAlpha ||
        (slot!=='emissive' && t.colorSpace==='srgb') ||
        (slot!=='occlusion' && !['rgb8','rgba8','rgba32f'].includes(t.format??'rgba8'))) {
      throw Error('Expected a straight 2D '+slot+' map on a lit draw. Only emissive may use sRGB.')
    }
  }
  for (const slot of ['color','normal','occlusion','metallic_roughness','emissive']) {
    const m=maps[slot]
    if (!m) continue
    const {uv='uv',texture:t,channel='rgb',slice=0} = m
    const target = t?.target ?? '2d'
    const sampler = new Map([['2d','sampler2D'],['3d','sampler3D'],['array','sampler2DArray'],['cube','samplerCube']]).get(target)
    if (!t || !sampler || !['r','g','b','a','rgb'].includes(channel)) throw Error('Unsupported texture target or channel')
    checkSurfaceMap(slot,t,channel)
    if (slot==='normal' && (target!=='2d' || t.colorSpace==='srgb' || channel!=='rgb' || t.premultiplyAlpha ||
        !['rgba8','rgb8','rgba32f'].includes(t.format??'rgba8'))) throw Error('Normal maps require linear 2D RGB data')
    if (!Number.isFinite(slice) || (target==='array' && (!Number.isInteger(slice) || slice<0 || slice>=t.depth)) ||
        (target==='3d' && (slice<0 || slice>1))) throw Error('Invalid texture slice')
    fragment += 'uniform highp '+sampler+' '+slot+'Tex;\n'
    let coords
    if (target==='cube') {
      if (!layout.has('normal')) throw Error('Cube maps require a normal attribute')
      coords = 'N'
    } else {
      if (typeof uv!=='string' || !/^uv[0-9]*$/.test(uv) || !layout.has(uv)) throw Error('Missing texture coordinates '+uv)
      attributes.add(uv)
      vertex += 'uniform mat3 '+slot+'Matrix; out vec2 '+slot+'UV;\n'
      assign += slot+'UV = ('+slot+'Matrix * vec3(vec2('+uv+'),1.)).xy;\n'
      fragment += 'in vec2 '+slot+'UV;\n'
      coords = slot+'UV'
      if (target!=='2d') {
        fragment += 'uniform float '+slot+'Slice;\n'
        coords = 'vec3('+coords+','+slot+'Slice)'
      }
    }
    textures.set(slot,{texture:t,target,matrix:uvMatrix(m),slice,sample:'texture('+slot+'Tex,'+coords+')'})
  }
  let shade = 'vec3 N = dot(worldNormal,worldNormal)>0. ? normalize(worldNormal) : vec3(0.);\n'
  if (shading) {
    if (maps.transmission) fragment += '\n#define SURFACE_TRANSMISSION\n'
    fragment += shading.fragment
    if (!normal && layout.has('tangent')) {
      attributes.add('tangent')
      vertex += 'out vec3 brushTangent;\n'
      assign += 'brushTangent = mat3(modelMatrix)*vec3(tangent.xyz);\n'
      fragment += '\nin vec3 brushTangent;\n'
      shade += 'surfaceTangent = brushTangent;\n'
    }
    shade += `
    if (dot(N,N)==0.) N=normalize(cross(dFdx(worldPoint),dFdy(worldPoint)));
    else if (!gl_FrontFacing) N=-N;
    vec3 variation=max(abs(dFdx(N)),abs(dFdy(N)));
    surfaceSlope=max(max(variation.x,variation.y),variation.z);
    surfaceOcclusion = ${maps.occlusion?'texture(occlusionTex,occlusionUV).r':'1.'};
    surfaceMR = ${maps.metallic_roughness?'texture(metallic_roughnessTex,metallic_roughnessUV).bg':'vec2(1.)'};
    surfaceEmission = ${maps.emissive?'texture(emissiveTex,emissiveUV).rgb':'vec3(1.)'};
    `
  }
  if (normal) {
    if (!layout.has('normal')) throw Error('Normal maps require a normal attribute')
    const tangent = layout.has('tangent')
    if (tangent) attributes.add('tangent')
    vertex += tangent ? 'out vec4 basis;\n' : 'out vec3 surfacePoint;\n'
    assign += tangent ? (pass
      ? 'basis = vec4(mat3(modelMatrix) * vec3(tangent.xyz),float(tangent.w)*sign(determinant(mat3(modelMatrix))));\n'
      : 'basis = vec4(tangent);\n') : 'surfacePoint = point;\n'
    fragment += tangent ? 'in vec4 basis;\n' : 'in vec3 surfacePoint;\n'
    shade += tangent ? `
    vec3 T = normalize(basis.xyz - N * dot(basis.xyz,N));
    vec3 B = cross(N,T) * basis.w;` : `
    vec3 dx = dFdx(surfacePoint), dy = dFdy(surfacePoint);
    vec2 du = dFdx(normalUV), dv = dFdy(normalUV);
    vec3 T = cross(dy,N)*du.x + cross(N,dx)*dv.x;
    vec3 B = cross(dy,N)*du.y + cross(N,dx)*dv.y;
    float inv = inversesqrt(max(max(dot(T,T),dot(B,B)),1e-20));
    T *= inv; B *= inv;`
    shade += `
    vec3 mapN = texture(normalTex, normalUV).xyz * 2. - 1.;
    ${shading?'mapN.xy *= surfaceNormalScale(); surfaceTangent = T;':''}
    N = normalize(mat3(T,B,N) * mapN);
`
  }
  const component = color?.channel ?? 'rgb'
  const colorSample = color && shading && textures.get('color').target==='2d'
    ? 'texture(colorTex, surfaceUV(colorUV,N,worldPoint))' : textures.get('color')?.sample
  shade += 'vec4 texel = '+(colorSample ?? 'vec4(1.)')+';\n'
  if (color?.texture.premultiplyAlpha) shade += 'if (texel.a>0.) texel.rgb /= texel.a;\n'
  if (component!=='rgb') shade += 'texel = vec4(vec3(texel.'+component+'),1.);\n'
  fragment += 'uniform float exposure; uniform vec3 clearRGB;\n'
  shade += `
    ${pass ? 'float alpha = ignoreAlpha ? 1. : opacity * texel.a * vertexAlpha; if (alpha<=0. || alpha<alphaTest) discard;' : 'if (texel.a<=0.) discard;'}
    if (ids) { pixel = vec4(${copies?'objectID':'tint'},1.); return; }
    ${shading ? shading.shade+'\nlinear = toneMaterial(linear);' : `
    float light = dot(N,N)>0. ? intensity.x + intensity.y * max(0.,dot(N,towardLight)) : 1.;
    vec3 linear = texel.rgb * toLinear(tint) * paint * light * exposure;
    ${pass ? 'linear *= baseColor;' : 'linear = mix(toLinear(clearRGB),linear,clamp(texel.a,0.,1.));'}`}
    pixel = vec4(${output==='srgb'?'toSrgb(linear)':'linear'},${pass?'alpha':'1.'});`
  function build(gl,scope,program,background) {
    const handles = new Map()
    const bindShading = shading?.bind(gl,scope,program)
    const location = name => gl.getUniformLocation(program,name)
    const transmission = maps.transmission
    if (transmission && (transmission.gl!==gl || transmission.cube || typeof transmission.bind!=='function'))
      throw Error('Expected a 2D transmission target from this context')
    const transmissionUnit = transmission && location('transmissionImage')
    const brightness = location('exposure'), clear = location('clearRGB')
    for (const [slot,m] of textures) {
      const source = m.texture.renderTarget
      if (source && (m.target!=='2d' || source.cube || source.gl!==gl)) {
        throw Error('Expected a 2D render target from this context')
      }
      const handle = source
        ? {bind:unit=>source.bind(unit,m.texture.attachment??0,false)}
        : acquireTexture(gl,scope,m.texture)
      handles.set(slot,{handle,unit:handles.size,sampler:location(slot+'Tex'),
        transform:location(slot+'Matrix'),layer:location(slot+'Slice')})
    }
    return {
      inspectMaps() {
        return Array.from(handles,([slot,{handle}])=>({slot,target:textures.get(slot).target,bind:unit=>handle.bind(unit)}))
      },
      activate() {
        gl.uniform1f(brightness,exposure)
        gl.uniform3fv(clear,background)
        for (const [name,h] of handles) {
          const entry = textures.get(name)
          gl.uniform1i(h.sampler,h.unit)
          gl.uniform1f(h.layer,entry.slice)
          gl.uniformMatrix3fv(h.transform,false,entry.matrix)
        }
      },
      bind(camera,draw,ids) {
        for (const h of handles.values()) h.handle.bind(h.unit)
        if (transmission) {
          gl.uniform1i(transmissionUnit,10)
          transmission.bind(10,0,false)
        }
        bindShading?.(camera,draw,ids)
      },
      edit(slot,op,value) {
        const entry = textures.get(slot)
        if (!entry) throw Error('No texture bound to '+slot)
        if (entry.texture.renderTarget || value?.renderTarget) throw Error('Render target attachments are read-only')
        const {handle} = handles.get(slot)
        if (op==='replace') {
          checkSurfaceMap(slot,value)
          if ((value.target??'2d')!==entry.target || Boolean(value.premultiplyAlpha)!==Boolean(entry.texture.premultiplyAlpha) ||
              (slot==='normal' && (value.colorSpace==='srgb' || !['rgba8','rgb8','rgba32f'].includes(value.format??'rgba8'))) ||
              (entry.target==='array' && entry.slice>=value.depth)) throw Error('Incompatible replacement for '+slot)
          handle.replace(value)
          entry.texture = value
        } else handle[op](value)
      }
    }
  }
  return {attributes,vertex,assign,fragment,shade,build}
}
