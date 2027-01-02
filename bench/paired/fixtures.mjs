// Private targets stay in the evaluator. Each engine sees the same task and starter geometry.
export const times = [0, 0.5, 1, 2]
export const view = { width:384, height:288, eye:[3,4,8], target:[0,1,0], fov:42, background:0x151728 }
export const tasks = ['room','animation','match','edit','optimize']
const box = (id,color,position,size) => ({id,color,position,size,shape:'box',speed:0})
const ball = (id,color,position,r,speed=0) => ({id,color,position,size:[r],shape:'sphere',speed})
const hex = n => '0x'+n.toString(16).padStart(6,'0')

// Two evaluation variants per task. Variant 0 is reserved for development.
export function fixture(task, variant) {
  const sign = variant===2 ? -1 : 1
  const [wood,blue,red] = [[0xbc8051,0x478dff,0xfe6451],[0xd89967,0x42b7b3,0xf44d68],
    [0xe8b78e,0x8764ec,0xf3a321]][variant]
  const floor = box('floor',0x52576a,[0,-0.1,0],[6,0.2,4])
  const wall = box('wall',0x383648,[0,1.5,-2],[6,3,0.1])
  switch(task) {
    case 'room': {
      const pieces = [
        box('bench',wood,[-sign,0.35,0],[2,0.7,1]),
        box('back',blue,[-sign,1,-0.4],[2,0.6,0.2]),
        box('table',wood,[1.5*sign,0.5,0.5],[1,1,1]),
        ball('lamp',red,[1.5*sign,1.3,0.5],0.3)]
      return {start:[floor,wall], target:[floor,wall,...pieces],
        prompt:'Furnish the room. Preserve floor and wall. Add these pieces using centers in meters, box sizes or sphere radius. '+
          pieces.map(p=>[p.id,p.shape,hex(p.color),'center',p.position,'size',p.size].join(' ')).join('. ')}
    }
    case 'animation': {
      const rail = box('track',wood,[0,0.25,0],[5,0.5,0.75])
      const bead = ball('bead',blue,[-2*sign,1,0],0.5,-sign)
      return {start:[floor,rail,bead],target:[floor,rail,{...bead,speed:2*sign}],
        prompt:'Repair bead motion along X. Travel linearly from '+(-2*sign)+' at t=0 to '+(2*sign)+' at t=2. Preserve all other properties.'}
    }
    case 'match': {
      const shapes = [box('tower',wood,[-1.5*sign,1,0],[1,2,1]),
        box('step',blue,[1.5*sign,0.5,0],[1,1,1]),ball('orb',red,[1.5*sign,1.5,0],0.5)]
      return {start:[floor,...shapes.map((p,i)=>({...p,position:[i-1,0.5,1]}))],target:[floor,...shapes],
        prompt:'Match the reference PNG. Move tower, step and orb on the 0.5 m grid. Keep floor, all sizes and colors unchanged. Tower and step stand on the floor. The orb rests on the step.'}
    }
    case 'edit': {
      const start = [floor,...Array.from({length:7},(_,i)=>ball('cap_'+(i+10),blue,[(i-3)*0.8,0.35,0],0.35))]
      const id = variant===2 ? 'cap_15' : 'cap_11'
      return {start,target:start.map(p=>p.id===id ? {...p,color:red} : p),
        prompt:'Repaint only '+id+' to '+hex(red)+'. Keep every other property unchanged.'}
    }
    case 'optimize': {
      const start = Array.from({length:48},(_,i)=>{
        const pos = [((i%8)-3.5)*0.65,0.25, (Math.floor(i/8)-2.5)*0.65]
        return (i+variant)%2 ? ball('tile_'+i,blue,pos,0.25) : box('tile_'+i,wood,pos,[0.5,0.5,0.5])
      })
      return {start,target:[...start].sort((a,b)=>a.shape.localeCompare(b.shape)),
        prompt:'Reduce the 48 draws to at most 2 by reordering only. Both hosts instance consecutive runs of identical primitive type. Preserve every ID and property.'}
    }
    default: throw Error('Unknown fixture')
  }
}

const num = x => Number.isInteger(x) ? x+'.0' : String(+x.toFixed(6))
export function source(engine, rows) {
  return rows.map(({id,shape,color,position:[x,y,z],speed,size})=>{
    const dims = size.map(num).join(', ')
    const pos = [num(x)+(speed ? ' + t * '+num(speed) : ''),num(y),num(z)].join(', ')
    const kind = shape==='box' ? 'Box' : 'Sphere'
    if (engine==='three') return 'mesh("'+id+'", new THREE.'+kind+'Geometry('+dims+'), '+hex(color)+', '+pos+')'
    const extent = shape==='box' ? 'size: math.Vec3.new('+dims+')' : 'radius: '+dims
    return 'Node { id: "'+id+'", shape: .'+kind+', '+extent+', color: '+hex(color)+', material: .Unlit, position: math.Vec3.new('+pos+') }'
  }).join(',\n')
}

// Treat both response dialects as data. Never evaluate arbitrary JS or pass
// unchecked text to the compiler. Only canonicalized literals reach either host.
const number = '-?\\d{1,3}(?:\\.\\d{1,6})?'
const dims = '('+number+'(?:,'+number+'){0,2})'
const xyz = '('+number+')(?:\\+t\\*('+number+'))?,('+number+'),('+number+')'
const name = '"([A-Za-z][A-Za-z_0-9]{0,39})"'
const patterns = {
  three:new RegExp('^mesh\\('+name+',newTHREE\\.(Box|Sphere)Geometry\\('+dims+'\\),(0x[0-9a-fA-F]{6}),'+xyz+'\\)$'),
  blood:new RegExp('^Node\\{id:'+name+',shape:\\.(Box|Sphere),(?:size:math\\.Vec3\\.new\\(|radius:)'+dims+'\\)?,color:(0x[0-9a-fA-F]{6}),material:\\.Unlit,position:math\\.Vec3\\.new\\('+xyz+'\\)\\}$')
}
export function parse(engine, text) {
  if(typeof text!=='string' || text.length>30000) throw Error('Expected a scene fragment under 30 KB')
  const ids = new Set()
  const lines = text.replace(/\s/g,'').replace(/,$/,'').split(/,(?=Node\{|mesh\()/)
  if(lines.length>64) throw Error('Maximum of 64 objects')
  return lines.map((line,i)=>{
    const match = patterns[engine].exec(line)
    if(!match) throw Error('Invalid row '+(i+1)+'. Use the exact field order and syntax in the examples.')
    const [,id,kind,dims,color,x,speed,y,z] = match
    const size = dims.split(',').map(Number)
    const isBox = kind==='Box'
    if(ids.has(id) || size.length!==(isBox ? 3 : 1) || size.some(n=>n<=0) ||
       (engine==='blood' && (!line.includes(isBox ? 'size:' : 'radius:') || line.includes('),color:')!==isBox)))
      throw Error('Invalid extent or duplicate ID at row '+(i+1))
    ids.add(id)
    return {id,shape:kind.toLowerCase(),size,color:Number(color),position:[+x,+y,+z],speed:Number(speed??0)}
  })
}
export function program(rows) {
  return 'namespace blood3d\n\npub fn scene_at(t: f32) -> Scene {\n    Scene { nodes: [\n'+
    source('blood',rows)+'\n    ] }\n}\n\npub fn scene() -> Scene { scene_at(0.0) }\n'
}
