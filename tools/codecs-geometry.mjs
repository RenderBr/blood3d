import { check, integer, runtime } from './codecs-runtime.mjs'

export async function meshoptStream(extension,view,source,at,reserve) {
  const {mode,count,byteStride:stride,filter='NONE'}=extension
  const isVertex=mode==='ATTRIBUTES'
  check(integer(count,16777216,1) && integer(stride,256,1) &&
    (isVertex ? stride%4===0 : (mode==='TRIANGLES' || mode==='INDICES') && (stride===2 || stride===4)) &&
    (mode!=='TRIANGLES'||count%3===0) && count*stride===view.byteLength &&
    (view.byteStride===undefined || view.byteStride===stride),at,
    'Inconsistent Meshopt mode, stride, count or output length.')
  const valid=filter==='NONE' ||
    (isVertex && ((filter==='EXPONENTIAL') || (filter==='QUATERNION' && stride===8) ||
      (['OCTAHEDRAL','COLOR'].includes(filter) && (stride===4||stride===8))))
  check(valid,at,'Invalid Meshopt filter for the declared stride.')
  reserve(count*stride,at)
  const {MeshoptDecoder}=await import('three/addons/libs/meshopt_decoder.module.js')
  await MeshoptDecoder.ready
  const data=new Uint8Array(count*stride)
  try {MeshoptDecoder.decodeGltfBuffer(data,count,stride,source,mode,filter)}
  catch {check(false,at,'Meshopt rejected the compressed stream.')}
  return data
}

const components=new Map([
  [5120,['DT_INT8',1]],[5121,['DT_UINT8',1]],[5122,['DT_INT16',2]],[5123,['DT_UINT16',2]],
  [5125,['DT_UINT32',4]],[5126,['DT_FLOAT32',4]]
])
const widths=new Map([['SCALAR',1],['VEC2',2],['VEC3',3],['VEC4',4]])

export async function dracoStreams(input,accessors,primitive,attrs,at,reserve) {
  check((primitive.mode??4)===4 && input.length>=11 && Buffer.from(input.subarray(0,5)).toString()==='DRACO' &&
    input[7]===1 && attrs && Object.hasOwn(attrs,'POSITION') && Object.keys(attrs).length<=32,
    at,'Expected a Draco triangle mesh with POSITION and up to 32 attributes.')
  const declarations=Object.entries(attrs).map(([semantic,id])=>{
    const index=primitive.attributes?.[semantic]
    check(integer(index,accessors.length-1) && integer(id),at,'Missing accessor or Draco ID for '+semantic+'.')
    const a=accessors[index],w=widths.get(a.type),c=components.get(a.componentType)
    check(w && c && !a.sparse && integer(a.count,16777216,1),at,'Unsupported accessor for '+semantic+'.')
    const bytes=w*c[1]*a.count
    reserve(bytes,at)
    return {index,id,width:w,count:a.count,bytes,format:c[0]}
  })
  const idx=primitive.indices===undefined?null:accessors[primitive.indices]
  check(primitive.indices===undefined || (integer(primitive.indices,accessors.length-1) &&
    [5121,5123,5125].includes(idx?.componentType) && idx.type==='SCALAR' && !idx.sparse &&
    integer(idx.count,16777216,3) && idx.count%3===0 && !idx.normalized),at,'Invalid Draco index declaration.')
  const d=await runtime('draco'),decoder=new d.Decoder(),mesh=new d.Mesh()
  function extract(size,fn) {
    const ptr=d._malloc(size)
    check(ptr,at,'Insufficient space for Draco geometry.','codecs.limit')
    try {
      check(fn(ptr),at,'Draco stream extraction failed.')
      return d.HEAPU8.slice(ptr,ptr+size)
    } finally {d._free(ptr)}
  }
  try {
    const status=decoder.DecodeArrayToMesh(input,input.byteLength,mesh)
    check(status.ok() && mesh.ptr && mesh.num_faces()>0,at,'Invalid or truncated Draco mesh.')
    const vertices=mesh.num_points(),count=mesh.num_faces()*3
    check(!idx || count===idx.count,at,'Draco index count does not match the accessor.')
    const streams=[]
    for(const {index,id,width,count,bytes,format} of declarations) {
      const attr=decoder.GetAttributeByUniqueId(mesh,id)
      check(attr?.ptr && vertices===count && attr.num_components()===width,at,
        'Draco attribute '+id+' is missing or has the wrong dimensions.')
      const data=extract(bytes,p=>decoder.GetAttributeDataArrayForAllPoints(mesh,attr,d[format],bytes,p))
      if(format==='DT_FLOAT32') check(new Float32Array(data.buffer).every(Number.isFinite),at,'Non-finite attribute.')
      streams.push({index,data})
    }
    reserve(4*count,at)
    const indices=new Uint32Array(extract(4*count,p=>decoder.GetTrianglesUInt32Array(mesh,count*4,p)).buffer)
    const ArrayType=idx?.componentType===5121?Uint8Array:idx?.componentType===5123?Uint16Array:Uint32Array
    const max=2**(8*ArrayType.BYTES_PER_ELEMENT)-1
    check(indices.every(i=>i<vertices && i<max),at,'An index exceeds the declared type or vertex count.')
    const data=ArrayType===Uint32Array?indices:new ArrayType(indices)
    if(!idx) primitive.indices=accessors.push({count,type:'SCALAR',componentType:5125})-1
    streams.push({index:primitive.indices,data:new Uint8Array(data.buffer)})
    return streams
  } finally {d.destroy(mesh);d.destroy(decoder)}
}
