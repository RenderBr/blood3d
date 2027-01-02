import {multiply,requireData} from './export-model.mjs'

// Flatten the active scene in world space. Never silently emit bind-pose
// geometry for deformed content. Preserve winding under reflections.
function triangles(m) {
  const points=[],faces=[],stack=m.scenes[m.scene].nodes.map(i=>[i,null])
  while (stack.length) {
    const [i,parent]=stack.pop(), n=m.nodes[i]
    const a=parent ? multiply(parent,n.local) : n.local
    for (const c of n.children) stack.push([c,a])
    if (n.mesh==null) continue
    const determinant=a[0]*(a[5]*a[10]-a[6]*a[9])-a[4]*(a[1]*a[10]-a[2]*a[9])+a[8]*(a[1]*a[6]-a[2]*a[5])
    for (const p of m.meshes[n.mesh].primitives) {
      requireData(n.skin==null && !JSON.parse(p.targets??'null')?.length,n.id,'Bake skin and morph targets first')
      const g=p.geometry, position=g.attributes.find(a=>a.name==='position')
      const v=g.buffers[position.buffer].data
      const base=points.length
      for (let k=0;k<v.length;k+=3) {
        points.push([0,1,2].map(j=>v[k]*a[j]+v[k+1]*a[j+4]+v[k+2]*a[j+8]+a[j+12]))
      }
      const index=j=>base+(g.indices?.length ? g.indices[j] : j)
      for (let k=0;k<(g.indices?.length || v.length/3);k+=3) {
        faces.push(determinant<0 ? [index(k),index(k+2),index(k+1)] : [index(k),index(k+1),index(k+2)])
      }
    }
  }
  requireData(faces.length,'meshes','No triangles in the active scene')
  return {points,faces}
}

function stl(points,faces) {
  const bytes=Buffer.alloc(84+50*faces.length)
  bytes.write('blood3d')
  bytes.writeUInt32LE(faces.length,80)
  faces.forEach(([i,j,k],t)=>{
    const a=points[i],b=points[j],c=points[k]
    const [x,y,z]=b.map((v,n)=>v-a[n]), [u,v,w]=c.map((v,n)=>v-a[n])
    const n=[y*w-z*v,z*u-x*w,x*v-y*u], len=Math.hypot(...n)||1
    const triangle=[...n.map(x=>x/len),...a,...b,...c]
    triangle.forEach((value,offset)=>bytes.writeFloatLE(value,84+50*t+4*offset))
  })
  return bytes
}

// A single uncompressed USDA layer. Align the first byte of the file to 64
// bytes with a ZIP extra field. The central directory stores the same CRC32.
function usdz(points,faces) {
  const source=[
    '#usda 1.0','(','    defaultPrim = "Scene"','    metersPerUnit = 1','    upAxis = "Y"',')',
    'def Xform "Scene"','{','    def Mesh "Triangles"','    {',
    '        int[] faceVertexCounts = ['+faces.map(()=>3).join(', ')+']',
    '        int[] faceVertexIndices = ['+faces.flat().join(', ')+']',
    '        point3f[] points = ['+points.map(v=>'('+v.join(', ')+')').join(', ')+']',
    '        uniform token subdivisionScheme = "none"','    }','}',''
  ].join('\n')
  const data=Buffer.from(source),name='scene.usda'
  let crc=-1
  for (const x of data) {
    crc^=x
    for (let k=0;k<8;k++) crc=(crc>>>1)^((crc&1)*0xedb88320)
  }
  const local=Buffer.alloc(64),central=Buffer.alloc(46+name.length),end=Buffer.alloc(22)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(20,4)
  local.writeUInt16LE(33,12)
  local.writeUInt32LE(~crc>>>0,14)
  local.writeUInt32LE(data.length,18)
  local.writeUInt32LE(data.length,22)
  local.writeUInt16LE(name.length,26)
  const pad=34-name.length
  local.writeUInt16LE(pad,28)
  local.write(name,30)
  local.writeUInt16LE(0x1986,30+name.length)
  local.writeUInt16LE(pad-4,32+name.length)
  central.writeUInt32LE(0x02014b50)
  central.writeUInt16LE(20,4)
  local.copy(central,6,4,28)
  central.write(name,46)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1,8)
  end.writeUInt16LE(1,10)
  end.writeUInt32LE(central.length,12)
  end.writeUInt32LE(64+data.length,16)
  return Buffer.concat([local,data,central,end])
}

export function meshFile(model,format) {
  const {points,faces}=triangles(model)
  if (format==='stl') return stl(points,faces)
  if (format==='usdz') return usdz(points,faces)
  const rows=format==='obj' ? [
    ...points.map(v=>'v '+v.join(' ')),
    ...faces.map(v=>'f '+v.map(x=>x+1).join(' '))
  ] : [
    'ply','format ascii 1.0','element vertex '+points.length,
    'property float x','property float y','property float z','element face '+faces.length,
    'property list uchar uint vertex_indices','end_header',
    ...points.map(v=>v.join(' ')), ...faces.map(v=>'3 '+v.join(' '))
  ]
  return Buffer.from(rows.join('\n')+'\n')
}
