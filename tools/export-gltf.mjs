import {requireData} from './export-model.mjs'

const optional = list => list?.length ? list : undefined
const parsed = text => text ? JSON.parse(text) ?? undefined : undefined
const knownExtensions = new Set(['KHR_lights_punctual','KHR_texture_transform','KHR_materials_unlit'])
const types = {SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}
const names = {position:'POSITION',normal:'NORMAL',tangent:'TANGENT',color:'COLOR_0',uv:'TEXCOORD_0'}

// Serialize only live streams. Imported accessors may have been sparse,
// interleaved or shared, and edits to Geometry take precedence over the source.
class Streams {
  views = []
  accessors = []
  chunks = []
  offset = 0
  view(bytes,target) {
    const index = this.views.push({buffer:0,byteOffset:this.offset,byteLength:bytes.length,target})-1
    const padding = Buffer.alloc((4-bytes.length%4)%4)
    this.chunks.push(bytes,padding)
    this.offset += bytes.length+padding.length
    return index
  }
  add(values,type,where,target,componentType=5126) {
    const size = types[type]
    requireData(size && values?.length && !(values.length%size),where,'Missing or incomplete accessor data')
    const floats = componentType===5126, width = componentType===5123 ? 2 : 4
    const bytes = Buffer.alloc(values.length*width)
    const min = Array(size).fill(Infinity), max = Array(size).fill(-Infinity)
    for (let i=0;i<values.length;i++) {
      const x = values[i]
      requireData(Number.isFinite(x) && Number.isFinite(Math.fround(x)),where,'Non-finite accessor value')
      if (floats) bytes.writeFloatLE(x || 0,i*width)
      else {
        requireData(Number.isInteger(x) && x>=0 && x<2**(8*width),where,'Invalid unsigned value')
        bytes.writeUIntLE(x,i*width,width)
      }
      const k = i%size, value = floats ? Math.fround(x) : x
      min[k]=Math.min(min[k],value)
      max[k]=Math.max(max[k],value)
    }
    const bufferView = this.view(bytes,target)
    return this.accessors.push({bufferView,componentType,count:values.length/size,type,min,max})-1
  }
  geometry(g,where) {
    requireData(!g.groups?.length && !g.start && !g.count && (g.instances??1)===1,where,
      'Draw groups, partial draw ranges and instancing require baking')
    const attributes = Object.create(null)
    for (const a of g.attributes) {
      const key = Object.hasOwn(names,a.name) ? names[a.name] : a.name.replace(/^uv(\d+)$/,'TEXCOORD_$1')
      const b = g.buffers[a.buffer]
      requireData(/^(POSITION|NORMAL|TANGENT|(?:TEXCOORD|COLOR|JOINTS|WEIGHTS)_\d+|_.+)$/.test(key) &&
        !(key in attributes) && b && (!b.type || b.type==='f32') && !a.divisor && !a.normalized &&
        !a.offset && (!a.stride || a.stride===a.size),where,'Unsupported or missing vertex stream '+key)
      const type = a.size===1 ? 'SCALAR' : 'VEC'+a.size
      attributes[key]=this.add(b.data,type,where+'/'+key,34962,key.startsWith('JOINTS_') ? 5123 : 5126)
    }
    const pos = this.accessors[attributes.POSITION]
    requireData(pos?.type==='VEC3' && Object.values(attributes).every(i=>this.accessors[i].count===pos.count),
      where,'Missing positions or inconsistent vertex counts')
    const result = {attributes}
    if (g.indices?.length) {
      requireData(!(g.indices.length%3) && g.indices.every(i=>i<pos.count),where,'Invalid triangle indices')
      result.indices=this.add(g.indices,'SCALAR',where,34963,pos.count<65536 ? 5123 : 5125)
    } else requireData(!(pos.count%3),where,'Expected a triangle list')
    return result
  }
}

function material(m,map,meta,extension) {
  const info=meta(m)
  const ext={...info.extensions}
  if (m.unlit) ext.KHR_materials_unlit={}
  else delete ext.KHR_materials_unlit
  return {...info,extensions:extension(ext),
    pbrMetallicRoughness:{baseColorFactor:m.base_color,metallicFactor:m.metallic,roughnessFactor:m.roughness,
      baseColorTexture:map(m.base_color_texture),metallicRoughnessTexture:map(m.metallic_roughness_texture)},
    normalTexture:map(m.normal_texture,{scale:m.normal_scale}),
    occlusionTexture:map(m.occlusion_texture,{strength:m.occlusion_strength}),
    emissiveFactor:m.emissive,emissiveTexture:map(m.emissive_texture),
    alphaMode:m.alpha_mode,alphaCutoff:m.alpha_mode==='MASK' ? m.alpha_cutoff : undefined,doubleSided:m.double_sided}
}

export function buildGltf(m) {
  const streams = new Streams(), used = new Set(), cached = new Map(), encoded = new Map()
  const extension = ext => {
    if (!ext || !Object.keys(ext).length) return
    for (const name of Object.keys(ext)) {
      requireData(knownExtensions.has(name),'extensions', 'Unsupported extension '+name)
      used.add(name)
    }
    return ext
  }
  const meta = item=>({name:item.name||undefined,extras:parsed(item.extras),extensions:extension(parsed(item.extensions))})
  function map(binding,props) {
    if (!binding) return
    const {texture:index,tex_coord:texCoord,offset,rotation,scale}=binding
    requireData(m.textures[index],'materials','Missing texture '+index)
    const result={index,texCoord,...props}
    if (offset.some(x=>x!==0) || scale.some(x=>x!==1) || rotation) {
      result.extensions=extension({KHR_texture_transform:{offset,rotation,scale}})
    }
    return result
  }
  function accessor(i,target) {
    const cacheKey=(target??0)+'/'+i
    if (!cached.has(cacheKey)) {
      const a=m.accessors[i], key='accessors/'+i
      requireData(a && a.data?.length===a.count*types[a.shape],key,'Missing animation, skin or morph data')
      cached.set(cacheKey,streams.add(a.data,a.shape,key,target))
    }
    return cached.get(cacheKey)
  }
  const meshes=m.meshes.map(mesh=>({...meta(mesh),weights:optional(mesh.weights),
    primitives:mesh.primitives.map(p=>{
      const {geometry:g,material}=p
      requireData(material==null || m.materials[material],mesh.name,'Missing material')
      if (!encoded.has(g)) encoded.set(g,streams.geometry(g,mesh.id??mesh.name))
      const targets=parsed(p.targets)?.map(t=>Object.fromEntries(Object.entries(t).map(([k,i])=>[k,accessor(i,34962)])))
      return {...meta(p),...encoded.get(g),material:material??undefined,targets:optional(targets)}
    })}))
  const animated = new Set()
  const animations=m.animations.map(r=>{
    const clip=JSON.parse(r.json)
    for (const c of clip.channels) {
      requireData(m.nodes[c.target.node] && clip.samplers[c.sampler],r.name,'Missing animation target or sampler')
      if (c.target.path!=='weights') animated.add(c.target.node)
    }
    for (const s of clip.samplers) {
      s.input=accessor(s.input)
      s.output=accessor(s.output)
    }
    return {...clip,name:r.name||undefined}
  })
  const skins=m.skins.map(r=>{
    const skin=JSON.parse(r.json)
    requireData(skin.joints?.length && skin.joints.every(i=>m.nodes[i]) &&
      (skin.skeleton==null || m.nodes[skin.skeleton]),r.id,'Missing joint or skeleton')
    if (skin.inverseBindMatrices!=null) skin.inverseBindMatrices=accessor(skin.inverseBindMatrices)
    return {...skin,name:r.name||undefined}
  })
  const nodes=m.nodes.map((n,i)=>{
    const node={...meta(n),mesh:n.mesh??undefined,camera:n.camera??undefined,skin:n.skin??undefined,
      weights:optional(n.weights),children:optional(n.children)}
    if (animated.has(i)) {
      const t=n.rest_trs
      requireData(t?.length===10,n.id,'Animated channels require a rest TRS')
      node.translation=t.slice(0,3)
      node.rotation=t.slice(3,7)
      node.scale=t.slice(7)
    } else if (!n.local.every((x,j)=>x===Number(j%5===0))) node.matrix=n.local
    return node
  })
  const textures=m.textures.map(t=>{
    requireData(m.images[t.source] && (t.sampler==null || m.samplers[t.sampler]),t.id,'Missing image or sampler')
    return {...meta(t),source:t.source,sampler:t.sampler??undefined}
  })
  const images=m.images.map(image=>{
    const {data}=image
    const signature=Buffer.from(data?.slice(0,8)??[]).toString('hex')
    const mimeType=signature==='89504e470d0a1a0a' ? 'image/png' : signature.startsWith('ffd8ff') ? 'image/jpeg' : null
    requireData(mimeType && (!image.mime_type || image.mime_type===mimeType) &&
      data.every(x=>Number.isInteger(x) && x>=0 && x<=255),image.id,'Expected embedded PNG or JPEG bytes')
    return {...meta(image),bufferView:streams.view(Buffer.from(data)),mimeType}
  })
  const json={asset:{version:'2.0',generator:'blood3d'},extras:parsed(m.extras),extensions:extension(parsed(m.extensions)),
    scene:m.scene,scenes:m.scenes.map(s=>({...meta(s),nodes:optional(s.nodes)})),nodes:optional(nodes),
    meshes:optional(meshes),materials:optional(m.materials.map(item=>material(item,map,meta,extension))),
    textures:optional(textures),images:optional(images),
    samplers:optional(m.samplers.map(s=>({magFilter:s.mag,minFilter:s.min,wrapS:s.wrap_s,wrapT:s.wrap_t}))),
    cameras:optional(m.cameras.map(c=>({...JSON.parse(c.json),name:c.name||undefined}))),
    animations:optional(animations),skins:optional(skins),accessors:optional(streams.accessors),
    bufferViews:optional(streams.views),extensionsUsed:optional([...used].sort())}
  const bytes=Buffer.concat(streams.chunks)
  if (bytes.length) json.buffers=[{byteLength:bytes.length}]
  return {json,bytes}
}

export function serializeGltf({json,bytes},format) {
  const files={}
  if (format==='glb') {
    const text=Buffer.from(JSON.stringify(json))
    const length=text.length+(4-text.length%4)%4
    const glb=Buffer.alloc(20+length+(bytes.length ? 8+bytes.length : 0),32)
    glb.write('glTF')
    glb.writeUInt32LE(2,4)
    glb.writeUInt32LE(glb.length,8)
    glb.writeUInt32LE(length,12)
    glb.write('JSON',16)
    glb.set(text,20)
    if (bytes.length) {
      glb.writeUInt32LE(bytes.length,20+length)
      glb.write('BIN\0',24+length)
      glb.set(bytes,28+length)
    }
    files['scene.glb']=glb
  } else {
    if (bytes.length) {
      if (format==='external') {
        json.buffers[0].uri='scene.bin'
        files['scene.bin']=bytes
      } else json.buffers[0].uri='data:application/octet-stream;base64,'+bytes.toString('base64')
    }
    files['scene.gltf']=Buffer.from(JSON.stringify(json))
  }
  return files
}
