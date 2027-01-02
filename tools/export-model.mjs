// Convert a resolved primitive snapshot to the same indexed representation as
// a Blood GltfModel. Dimensions belong to the mesh, never to child transforms.
export function requireData(condition, where, message) {
  if (!condition) throw new Error('export.invalid ' + where + ' — ' + message)
}

const cross = ([a,b,c],[x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x]
const unit = v => v.map(x => x/Math.hypot(...v))
export function multiply(a,b) {
  return b.map((_,i)=>{
    const x=i%4, y=i-x
    return a[x]*b[y]+a[x+4]*b[y+1]+a[x+8]*b[y+2]+a[x+12]*b[y+3]
  })
}

// Child local matrices in Report precede placement constraints. Recover the
// final local pose from the resolved world matrices, including scaled parents.
function relative(p,w) {
  const x=p.slice(0,3), y=p.slice(4,7), z=p.slice(8,11)
  const rows=[cross(y,z),cross(z,x),cross(x,y)]
  const det=x.reduce((sum,val,i)=>sum+val*rows[0][i],0)
  requireData(det,'parent','Singular transform')
  return w.map((value,k)=>{
    const r=k%4,c=k-r
    if (r===3) return value
    return rows[r].reduce((s,v,i)=>s+v*(w[c+i]-(c===12?p[12+i]:0)),0)/det
  })
}

function lightBasis(toward) {
  const z = unit(toward)
  const x = unit(cross(Math.abs(z[1]) < .99 ? [0,1,0] : [1,0,0],z))
  return [...x,0,...cross(z,x),0,...z,0,0,0,0,1]
}

function geometry(mesh, dimensions) {
  const positions = [], normals = []
  const {vertices,indices} = mesh
  requireData(vertices?.length && !(vertices.length % 6) && indices?.length,mesh.shape,'Missing mesh data')
  for (let i=0; i<vertices.length; i+=6) {
    for (let k=0; k<3; k++) positions.push(vertices[i+k]*dimensions[k])
    normals.push(...unit(dimensions.map((d,k)=>vertices[i+k+3]/d)))
  }
  return {buffers:[{data:positions},{data:normals}],indices,
    attributes:[{name:'position',buffer:0,size:3},{name:'normal',buffer:1,size:3}]}
}

// The primitive renderer writes RGB24 to the display. glTF expects linear factors.
function linear(value) {
  const c = (value & 255)/255
  return c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4
}

export function snapshotModel({report,meshes}) {
  const {objects,camera,lighting} = report
  requireData(objects?.length && camera && lighting,'report','Missing objects, camera or lighting')
  const ids = new Map(objects.map((o,i)=>[o.id,i]))
  const root = {nodes:[],extras:JSON.stringify({blood3d:{ambient:lighting.ambient,background:lighting.background}})}
  const model = {scene:0,scenes:[root],nodes:[],materials:[],meshes:[],textures:[],images:[],samplers:[],
    skins:[],accessors:[],animations:[],cameras:[]}
  const materialIndex = new Map(), meshIndex = new Map(), geometries = new Map()
  for (const o of objects) {
    const parent=objects[ids.get(o.parent)]
    requireData(!o.parent || parent,o.id,'Missing parent')
    const node = {id:o.id,name:o.id,children:[],local:parent ? relative(parent.world,o.world) : o.world,
      extras:JSON.stringify({blood3dId:o.id,category:o.category})}
    model.nodes.push(node)
    if (o.shape === 'group') continue
    const materialKey = o.color + '/' + o.material
    if (!materialIndex.has(materialKey)) {
      requireData(['unlit','diffuse'].includes(o.material),o.id,'Unsupported material')
      materialIndex.set(materialKey,model.materials.length)
      model.materials.push({name:materialKey,unlit:o.material==='unlit',metallic:0,roughness:1,
        base_color:[linear(o.color>>16),linear(o.color>>8),linear(o.color),1]})
    }
    const material = materialIndex.get(materialKey)
    const key = o.shape + '/' + o.dimensions.join(',')
    if (!geometries.has(key)) {
      const source = meshes.find(m=>m.shape===o.shape)
      requireData(source,o.id,'Missing ' + o.shape + ' mesh')
      requireData(o.dimensions.length===3 && o.dimensions.every(x=>x>0),o.id,'Invalid dimensions')
      geometries.set(key,geometry(source,o.dimensions))
    }
    const meshKey = key + '/' + material
    if (!meshIndex.has(meshKey)) {
      meshIndex.set(meshKey,model.meshes.length)
      model.meshes.push({name:o.shape,primitives:[{geometry:geometries.get(key),material}]})
    }
    node.mesh = meshIndex.get(meshKey)
  }
  objects.forEach(({parent},i)=>{
    const group = parent ? model.nodes[ids.get(parent)].children : root.nodes
    group.push(i)
  })
  const {fov_y:yfov,near:znear,far:zfar,aspect:aspectRatio,eye,view:v} = camera
  const pose = [v[0],v[4],v[8],0,v[1],v[5],v[9],0,v[2],v[6],v[10],0,...eye,1]
  model.cameras.push({json:JSON.stringify({type:'perspective',perspective:{yfov,znear,zfar,aspectRatio}})})
  root.nodes.push(model.nodes.length,model.nodes.length+1)
  model.nodes.push({name:'Camera',camera:0,local:pose,children:[]},
    {name:'Sun',local:lightBasis(lighting.toward_light),children:[],
      extensions:JSON.stringify({KHR_lights_punctual:{light:0}})})
  model.extensions = JSON.stringify({KHR_lights_punctual:{lights:[{type:'directional',intensity:lighting.directional}]}})
  return model
}

export function checkGraph(m) {
  requireData(m.scenes?.[m.scene],'scene','Unknown default scene')
  const parents = new Set(), ids = new Set(), nodes = m.nodes
  for (const n of nodes) {
    const key = n.id ?? n.name
    if (n.id !== undefined) {
      requireData(n.id && !ids.has(n.id),key,'Expected a unique node ID')
      ids.add(n.id)
    }
    requireData(n.local?.length===16 && n.local.every(Number.isFinite),key,'Missing local transform')
    for (const child of n.children) {
      requireData(nodes[child] && !parents.has(child),key,'Unknown or multiply parented child')
      parents.add(child)
    }
    for (const [kind,list] of [['camera',m.cameras],['mesh',m.meshes],['skin',m.skins]]) {
      requireData(n[kind]==null || list[n[kind]],key,'Missing '+kind)
    }
  }
  const stack = nodes.map((_,i)=>i).filter(i=>!parents.has(i))
  let visited=0
  while (stack.length) {
    const node = nodes[stack.pop()]
    for (const child of node.children) stack.push(child)
    visited++
  }
  requireData(visited===nodes.length,'nodes','Hierarchy cycle')
  for (const scene of m.scenes) {
    requireData(new Set(scene.nodes).size===scene.nodes.length &&
      scene.nodes.every(i=>nodes[i] && !parents.has(i)),'scenes','Invalid scene roots')
  }
}
