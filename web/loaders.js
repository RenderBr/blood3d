// Optional readers return CPU data. They have no DOM, device or network
// dependencies and obtain secondary files only through the asset manager.
const modelLimit=250000

function modelAssert(condition,hint) {
  if(!condition) throw Error(hint)
}
function modelText(bytes) {
  modelAssert(bytes.byteLength>0&&bytes.byteLength<=32*1024*1024,'Use a nonempty file up to 32 MiB.')
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes)
}
function modelScalar(token) {
  modelAssert(typeof token==='string'&&token.length<=64&&
    /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(token)&&Number.isFinite(Math.fround(Number(token))),
  'Expected a finite decimal number.')
  return Number(token)
}
function modelTuple(fields,width) {
  modelAssert(fields.length===width,'Expected '+width+' numbers.')
  return fields.map(modelScalar)
}
function* modelLines(text) {
  let offset=0,line=0
  while(offset<text.length) {
    line++
    let end=text.indexOf('\n',offset)
    if(end<0) end=text.length
    modelAssert(end-offset<=16384,'Line '+line+' exceeds 16 KiB.')
    const trimmed=text.slice(offset,end).split('#',1)[0].trim()
    offset=end+1
    if(trimmed) yield [line,trimmed.split(/\s+/)]
  }
}
function modelView(bytes) {
  modelAssert(bytes.byteLength>0&&bytes.byteLength<=32*1024*1024,'Use a nonempty file up to 32 MiB.')
  return new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
}
function modelPosition(xyz,scale) {
  const pos=xyz.map(v=>Math.fround(v*scale))
  modelAssert(pos.every(Number.isFinite),'Position exceeds float32 after conversion to meters.')
  return pos
}
function modelUnit(xyz) {
  const length=Math.hypot(...xyz)
  modelAssert(Number.isFinite(length)&&length>0,'Expected a finite nonzero normal or a nondegenerate face.')
  return xyz.map(v=>v/length)
}
function modelCross(a,b,c) {
  const [x,y,z]=b.map((v,i)=>v-a[i]),[u,v,w]=c.map((p,i)=>p-a[i])
  return modelUnit([y*w-z*v,z*u-x*w,x*v-y*u])
}
function modelBounds(positions) {
  modelAssert(positions.length>0,'No positions to display.')
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<positions.length;i++) {
    const axis=i%3
    min[axis]=Math.min(min[axis],positions[i])
    max[axis]=Math.max(max[axis],positions[i])
  }
  return {min,max}
}
function modelPoints(ctx,vertices) {
  const position=[],color=[]
  for(const vertex of vertices) {
    position.push(...vertex.p)
    if(vertex.rgb)color.push(...vertex.rgb)
  }
  modelAssert(!color.length||color.length===position.length,'Give all points the same RGB layout.')
  return {format:ctx.format,metersPerUnit:ctx.metersPerUnit,bounds:modelBounds(position),
    points:{position:new Float32Array(position),color:new Float32Array(color)}}
}

// Deindex into draw order so corners can reference independent UVs and
// normals. A contiguous object/group/material run is retained as one part.
function modelBuilder(ctx) {
  const position=[],normal=[],uv=[],color=[],parts=[],materials=[],slots=new Map()
  let triangles=0
  function face(vertices,object='',group='',paint={name:'',color:0xffffff}) {
    const n=vertices.length
    modelAssert(n===3||n===4,'Triangulate faces with more than four corners.')
    modelAssert(triangles+n-2<=modelLimit,'Too many triangles.')
    if(!slots.has(paint.name)) {
      slots.set(paint.name,materials.length)
      materials.push(paint)
    }
    const material=slots.get(paint.name)
    let part=parts.at(-1)
    if(!part||part.object!==object||part.group!==group||part.material!==material) {
      modelAssert(parts.length<16384,'Too many object or material runs.')
      part={object,group,material,start:position.length/3,count:0}
      parts.push(part)
    }
    if(n===4) {
      const [a,b,c,d]=vertices.map(v=>v.p)
      const axis=modelCross(a,b,c)
      for(const other of [modelCross(b,c,d),modelCross(c,d,a),modelCross(d,a,b)]) {
        modelAssert(axis.reduce((s,v,i)=>s+v*other[i],0)>.99999,'Triangulate concave or nonplanar quads.')
      }
    }
    for(let i=2;i<n;i++) {
      const tri=[vertices[0],vertices[i-1],vertices[i]]
      const flat=modelCross(...tri.map(v=>v.p))
      for(const vertex of tri) {
        position.push(...vertex.p)
        normal.push(...(vertex.n??flat))
        if(vertex.uv) uv.push(...vertex.uv)
        if(vertex.rgb) color.push(...vertex.rgb)
      }
      part.count+=3
      triangles++
    }
  }
  function finish() {
    modelAssert(triangles>0,'Expected at least one triangle.')
    const buffers=[],attributes=[]
    for(const [name,size,data] of [['position',3,position],['normal',3,normal],['uv',2,uv],['color',3,color]]) {
      if(!data.length) continue
      modelAssert(data.length/size===position.length/3,'Mixed '+name+' layout. Supply it at every corner.')
      attributes.push({name,size,buffer:buffers.length})
      buffers.push({type:'f32',data:new Float32Array(data)})
    }
    const geometry={buffers,attributes,materials:materials.map(m=>m.color),
      groups:parts.map(({material,start,count})=>({material,start,count}))}
    return {format:ctx.format,metersPerUnit:ctx.metersPerUnit,bounds:modelBounds(position),triangles,parts,materials,geometry}
  }
  return {face,finish}
}

function modelMTL({bytes}) {
  const paints=new Map()
  let current,seen
  for(const [line,[op,...values]] of modelLines(modelText(bytes))) {
    if(op==='newmtl') {
      const name=values.join(' ')
      modelAssert(name&&name.length<=256&&!paints.has(name)&&paints.size<4096,'Check unique material names at line '+line)
      seen=new Set()
      current={name,color:0xffffff}
      paints.set(name,current)
      continue
    }
    modelAssert(current&&!seen.has(op),'Expected newmtl or a unique material property at line '+line)
    seen.add(op)
    if(op==='Kd') {
      const channels=modelTuple(values,3)
      modelAssert(channels.every(v=>v>=0&&v<=1),'Use RGB in 0–1 at line '+line)
      current.color=channels.reduce((rgb,v)=>rgb*256+Math.round(v*255),0)
    } else if(['Ka','Ks','Ke','Ns','Ni','d','Tr','illum'].includes(op)) {
      // These remain inspectable metadata. The geometry path only uses Kd.
      const tint=['Ka','Ks','Ke'].includes(op)
      const value=modelTuple(values,tint?3:1)
      if(op==='d'||op==='Tr')modelAssert(value[0]>=0&&value[0]<=1,'Expected opacity in 0–1 at line '+line)
      if(op==='illum')modelAssert(Number.isInteger(value[0]),'Expected integer illum at line '+line)
      current.parameters??={}
      current.parameters[op]=tint?value:value[0]
    } else throw Error('Unsupported MTL property at line '+line+'. Bake textures first.')
  }
  modelAssert(paints.size,'Empty material library.')
  return {format:'mtl',materials:[...paints.values()]}
}

async function modelOBJ(ctx) {
  const positions=[],normals=[],uvs=[],paints=new Map(),model=modelBuilder(ctx)
  let object='',group='',paint,libraryCount=0
  function lookup(list,token,line) {
    modelAssert(/^[+-]?\d+$/.test(token),'Invalid OBJ index at line '+line)
    const i=Number(token)
    const value=list[i<0?list.length+i:i-1]
    modelAssert(value,'OBJ index outside the defined stream at line '+line)
    return value
  }
  for(const [line,[op,...values]] of modelLines(modelText(ctx.bytes))) {
    if(['v','vn','vt'].includes(op)) {
      const stream=op==='v'?positions:op==='vn'?normals:uvs
      modelAssert(stream.length<modelLimit,'Too many OBJ records.')
      const v=modelTuple(values,op==='vt'?2:3)
      stream.push(op==='v'?modelPosition(v,ctx.metersPerUnit):op==='vn'?modelUnit(v):v)
    } else if(op==='f') {
      const vertices=values.map(field=>{
        const [p,t,n,...rest]=field.split('/')
        modelAssert(!rest.length&&(t!==''||!!n),'Malformed face corner at line '+line)
        modelAssert(n!=='','Missing normal at line '+line)
        return {p:lookup(positions,p,line),uv:t?lookup(uvs,t,line):null,n:n?lookup(normals,n,line):null}
      })
      model.face(vertices,object,group,paint)
    } else if(op==='o'||op==='g') {
      const name=values.join(' ')
      modelAssert(name.length<=256,'Shorten object or group name at line '+line)
      if(op==='o') {object=name;group=''} else group=name
    } else if(op==='mtllib') {
      modelAssert(values.length===1&&++libraryCount<=16,'Use up to 16 individual mtllib records.')
      const lib=modelMTL({bytes:await ctx.dependency(values[0])})
      for(const m of lib.materials) {
        modelAssert(!paints.has(m.name),'Duplicate material '+m.name)
        paints.set(m.name,m)
      }
    } else if(op==='usemtl') {
      paint=paints.get(values.join(' '))
      modelAssert(paint,'Unknown material at line '+line+'. Supply mtllib before usemtl.')
    } else if(op!=='s'||values.length!==1||!['off','0'].includes(values[0])) {
      throw Error('Unsupported OBJ record at line '+line+'. Use triangle or quad faces and explicit normals.')
    }
  }
  return model.finish()
}

function modelSTL(ctx) {
  const {bytes,metersPerUnit}=ctx,view=modelView(bytes),model=modelBuilder(ctx)
  const count=bytes.length>=84?view.getUint32(80,true):0
  if(bytes.length===84+50*count) {
    modelAssert(count<=modelLimit,'Too many STL faces.')
    function triple(offset) {return [0,4,8].map(i=>view.getFloat32(offset+i,true))}
    for(let i=0;i<count;i++) {
      const offset=84+i*50,n=modelUnit(triple(offset))
      modelAssert(view.getUint16(offset+48,true)===0,'Unsupported STL color or attributes.')
      model.face([12,24,36].map(o=>({p:modelPosition(triple(offset+o),metersPerUnit),n})))
    }
  } else {
    const lines=modelLines(modelText(bytes))
    function expect(word,width) {
      const next=lines.next().value
      modelAssert(next&&next[1][0]===word&&(width===undefined||next[1].length===width),'Expected '+word+' in ASCII STL.')
      return next[1].slice(1)
    }
    const object=expect('solid').join(' ')
    for(;;) {
      const next=lines.next().value
      modelAssert(next,'Missing endsolid.')
      const [,words]=next
      if(words[0]==='endsolid') {
        modelAssert(words.length===1||words.slice(1).join(' ')===object,'STL solid names differ.')
        break
      }
      modelAssert(words[0]==='facet'&&words[1]==='normal','Expected facet normal.')
      const n=modelUnit(modelTuple(words.slice(2),3))
      modelAssert(expect('outer',2)[0]==='loop','Expected outer loop.')
      model.face([0,1,2].map(()=>({p:modelPosition(modelTuple(expect('vertex',4),3),metersPerUnit),n})),object)
      expect('endloop',1)
      expect('endfacet',1)
    }
    modelAssert(lines.next().done,'Use a single STL solid.')
  }
  return model.finish()
}

function modelRGB(values) {
  modelAssert(values.every(v=>Number.isInteger(v)&&v>=0&&v<=255),'Use integer RGB channels in 0–255.')
  return values.map(x=>x/255)
}
function modelXYZ(ctx) {
  const vertices=[]
  for(const [line,fields] of modelLines(modelText(ctx.bytes))) {
    modelAssert(vertices.length<modelLimit&&(fields.length===3||fields.length===6),'Expected XYZ or XYZRGB at line '+line)
    const p=modelPosition(modelTuple(fields.slice(0,3),3),ctx.metersPerUnit)
    const rgb=fields.length===6?modelRGB(modelTuple(fields.slice(3),3)):null
    vertices.push({p,rgb})
  }
  return modelPoints(ctx,vertices)
}

function modelPLY(ctx) {
  const bytes=ctx.bytes,view=modelView(bytes)
  // One code unit per byte keeps binary offsets exact. Decode the actual
  // header as UTF-8 only after locating its ASCII terminator.
  const head=new TextDecoder('ascii').decode(bytes.subarray(0,65536))
  const end=/^end_header[ \t]*\r?\n/m.exec(head)
  modelAssert(end,'Missing PLY end_header in first 64 KiB.')
  const lines=modelText(bytes.subarray(0,end.index)).trim().split(/\r?\n/).map(s=>s.trim())
  modelAssert(lines.shift()==='ply','Missing PLY signature.')
  const fmt=/^format (ascii|binary_little_endian|binary_big_endian) 1\.0$/.exec(lines.shift())
  modelAssert(fmt,'Expected a PLY 1.0 format.')
  const ascii=fmt[1]==='ascii',little=fmt[1]==='binary_little_endian'
  const scalars=new Map([
    ['uchar',[1,'getUint8',255]],['uint8',[1,'getUint8',255]],
    ['ushort',[2,'getUint16',65535]],['uint16',[2,'getUint16',65535]],
    ['int',[4,'getInt32',2147483647]],['int32',[4,'getInt32',2147483647]],
    ['uint',[4,'getUint32',4294967295]],['uint32',[4,'getUint32',4294967295]],
    ['float',[4,'getFloat32']],['float32',[4,'getFloat32']],['double',[8,'getFloat64']],['float64',[8,'getFloat64']]
  ])
  const fields=new Map(),comments=[]
  let vertexCount,faceCount,indexType
  for(const line of lines) {
    const words=line.split(/\s+/)
    if(words[0]==='comment') {comments.push(line.slice(7).trim());continue}
    if(words[0]==='element') {
      const count=Number(words[2])
      modelAssert(words.length===3&&/^\d+$/.test(words[2])&&count<=modelLimit,'Invalid PLY element count.')
      if(words[1]==='vertex'&&vertexCount===undefined&&count) vertexCount=count
      else if(words[1]==='face'&&vertexCount&&faceCount===undefined) faceCount=count
      else throw Error('Expected PLY vertices followed by optional faces.')
    } else if(words[0]==='property'&&vertexCount) {
      if(faceCount===undefined) {
        const [,type,key]=words
        modelAssert(words.length===3&&!fields.has(key)&&scalars.has(type)&&
          ['x','y','z','nx','ny','nz','s','t','u','v','red','green','blue'].includes(key),
          'Unsupported or duplicate PLY vertex property '+key)
        if(['red','green','blue'].includes(key))modelAssert(scalars.get(type)[2]===255,'Use uchar PLY colors.')
        fields.set(key,scalars.get(type))
      } else {
        modelAssert(!indexType&&words.length===5&&words[1]==='list'&&scalars.get(words[2])?.[2]===255&&
          scalars.get(words[3])?.[2]&&['vertex_indices','vertex_index'].includes(words[4]),'Expected one uchar-count list of vertex indices.')
        indexType=scalars.get(words[3])
      }
    } else throw Error('Unexpected PLY header record.')
  }
  const complete=(...names)=>names.every(k=>fields.has(k))
  const normals=complete('nx','ny','nz'),rgb=complete('red','green','blue'),st=complete('s','t'),uv=complete('u','v')
  modelAssert(vertexCount&&complete('x','y','z')&&(!faceCount||indexType)&&!(st&&uv)&&
    fields.size===3+3*Number(normals)+3*Number(rgb)+2*Number(st||uv),'Incomplete PLY layout.')
  let offset=end.index+end[0].length
  const body=ascii?modelLines(modelText(bytes.subarray(offset))):null
  let row,field
  function begin() {
    if(!ascii)return
    row=body.next().value?.[1]
    field=0
    modelAssert(row,'Truncated ASCII PLY.')
  }
  function read([width,get,max]) {
    let value
    if(ascii) {
      value=modelScalar(row[field++])
      if(max)modelAssert(Number.isInteger(value)&&value<=max&&value>=(get==='getInt32'?-2147483648:0),'Integer PLY property out of range.')
    } else {
      modelAssert(offset+width<=bytes.length,'Truncated binary PLY.')
      value=view[get](offset,little)
      offset+=width
      modelAssert(Number.isFinite(Math.fround(value)),'Nonfinite PLY property.')
    }
    return value
  }
  const vertices=[]
  for(let i=0;i<vertexCount;i++) {
    begin()
    const v={}
    for(const [name,type] of fields) v[name]=read(type)
    modelAssert(!ascii||field===row.length,'Unexpected PLY vertex data.')
    vertices.push({p:modelPosition([v.x,v.y,v.z],ctx.metersPerUnit),n:normals?modelUnit([v.nx,v.ny,v.nz]):null,
      rgb:rgb?modelRGB([v.red,v.green,v.blue]):null,uv:st?[v.s,v.t]:uv?[v.u,v.v]:null})
  }
  const model=modelBuilder(ctx)
  for(let i=0;i<faceCount;i++) {
    begin()
    const n=read(scalars.get('uchar'))
    modelAssert(n===3||n===4,'Triangulate PLY faces.')
    const corners=[]
    for(let j=0;j<n;j++) {
      const v=vertices[read(indexType)]
      modelAssert(v,'PLY face references a missing vertex.')
      corners.push(v)
    }
    modelAssert(!ascii||field===row.length,'Unexpected PLY face data.')
    model.face(corners)
  }
  modelAssert(ascii?body.next().done:offset===bytes.length,'Unexpected trailing PLY records.')
  if(!faceCount)modelAssert(!normals&&!st&&!uv,'Point clouds accept positions and optional RGB only.')
  return {...(faceCount?model.finish():modelPoints(ctx,vertices)),comments}
}

export const assetReaders=Object.freeze({obj:modelOBJ,mtl:modelMTL,stl:modelSTL,ply:modelPLY,xyz:modelXYZ})
