// Pure data operations for offline scene reports and the live editor.
const rowFields = ['id','parent','category','shape','material','color','dimensions','local','world','bounds','pixels','visibility']
const hierarchyFields = ['depth','children','descendants']
const fields = new Set([...rowFields,...hierarchyFields,'position','distance'])
const compareID = (a,b)=>a.id<b.id?-1:a.id>b.id?1:0
const version = 1
const kind = 'blood3d.snapshot'

function check(valid, message) {
  if (!valid) throw Object.assign(Error(message),{code:'cli.query'})
}

function index(objects) {
  const byId = new Map()
  for (const o of objects) {
    check(typeof o.id==='string' && o.id.trim() && !byId.has(o.id),'Missing or duplicate ID '+o.id)
    byId.set(o.id,o)
  }
  return byId
}

// No recursive walk. Even a deep chain has linear traversal cost.
function hierarchy(objects) {
  const stats = new Map(objects.map(o=>[o.id,{depth:0,children:0,descendants:0}]))
  const children = new Map()
  for (const o of objects) {
    if (!children.has(o.parent)) children.set(o.parent,[])
    children.get(o.parent).push(o.id)
  }
  const queue = children.get('') ?? []
  for (const id of queue) {
    const row = stats.get(id)
    const ids = children.get(id) ?? []
    row.children = ids.length
    for (const child of ids) {
      stats.get(child).depth = row.depth+1
      queue.push(child)
    }
  }
  check(queue.length===objects.length,'Snapshot contains a missing parent or cycle.')
  for (const id of queue.reverse()) {
    const row = stats.get(id)
    for (const child of children.get(id) ?? []) row.descendants += 1+stats.get(child).descendants
  }
  return stats
}

function vector(v,n=3) {
  return Array.isArray(v) && v.length===n && v.every(Number.isFinite)
}

export function snapshot(report,{time=0,view=null,pixels=null}={}) {
  check(Number.isFinite(time) && time>=0,'Invalid sample time.')
  check(Array.isArray(report?.objects),'Expected a resolved scene report.')
  check((pixels===null)===(view===null),'Supply a view and pixel counts together.')
  const counts = new Map()
  if (pixels) {
    const {pose,width,height,camera} = view
    check(typeof pose==='string' && pose && [width,height].every(x=>Number.isSafeInteger(x)&&x>0) &&
      camera && camera.eye?.length===3 && camera.view?.length===16 && camera.projection?.length===16,
      'Invalid observation camera or viewport.')
    view = {pose,width,height,camera:{eye:[...camera.eye],view:[...camera.view],projection:[...camera.projection]}}
    for (const entry of pixels) {
      check(Number.isSafeInteger(entry.pixels) && entry.pixels>=0 && entry.pixels<=width*height &&
        !counts.has(entry.id),'Invalid pixel count for '+entry.id)
      counts.set(entry.id,entry.pixels)
    }
  }
  const objects = report.objects.map(o=>{
    const samples = counts.get(o.id) ?? null
    check((samples!==null)===(pixels!==null && o.shape!=='group'),'Unexpected or missing pixel row for '+o.id)
    counts.delete(o.id)
    return {
      id:o.id,parent:o.parent,category:o.category || o.shape,shape:o.shape,
      material:o.material,color:o.color,dimensions:[...o.dimensions],
      local:[...(o.local??o.world)],world:[...o.world],
      bounds:o.bounds ? {min:[...o.bounds.min],max:[...o.bounds.max]} : null,
      pixels:samples,visibility:samples===null?'unknown':samples?'visible':'hidden'
    }
  })
  check(!counts.size,'Pixel map contains objects outside this report.')
  index(objects)
  return {kind,schema_version:version,time,view,objects:objects.sort(compareID)}
}

function records(data) {
  check(data?.schema_version===version && data.kind===kind && Array.isArray(data.objects),
    'Expected a version 1 Blood3D snapshot.')
  return index(data.objects)
}

function page(rows,{offset=0,limit=50}) {
  check(Number.isSafeInteger(offset) && offset>=0 && Number.isSafeInteger(limit) && limit>=1 && limit<=1000,
    'Use a nonnegative offset and a limit from 1 through 1000.')
  const total=rows.length, slice=rows.slice(offset,offset+limit), count=slice.length
  return {rows:slice,page:{offset,limit,count,total,truncated:count<total,
    next_offset:offset+count<total?offset+count:null}}
}

export function query(data,options={}) {
  const byId = records(data)
  const {id,prefix,parent,category,visibility,near,radius} = options
  for (const s of [id,prefix,parent,category]) check(s===undefined || typeof s==='string','Expected a string filter.')
  check(visibility===undefined || ['visible','hidden','unknown'].includes(visibility),'Unknown visibility.')
  const selected = options.fields ?? ['id','parent','category','shape','position']
  check(Array.isArray(selected) && selected.length && selected.every(k=>fields.has(k)),
    'Select fields from '+[...fields].join(', ')+'.')
  const keys = new Set(['id',...selected])
  if (options.hierarchy) for (const key of hierarchyFields) keys.add(key)
  if (visibility || keys.has('pixels') || keys.has('visibility')) {
    check(data.view || visibility==='unknown','Pixel queries require a snapshot captured with --pixels.')
  }
  if (near!==undefined || radius!==undefined || keys.has('distance')) {
    check(vector(near) && (radius===undefined || Number.isFinite(radius) && radius>=0),
      'Use --near x,y,z and an optional nonnegative --radius in meters.')
  }
  const tree = hierarchyFields.some(k=>keys.has(k)) ? hierarchy(data.objects) : null
  const matches = []
  for (const o of id===undefined ? data.objects : byId.has(id) ? [byId.get(id)] : []) {
    if (prefix!==undefined && !o.id.startsWith(prefix) || parent!==undefined && o.parent!==parent ||
        category!==undefined && o.category!==category || visibility!==undefined && o.visibility!==visibility) continue
    const distance = near && Math.hypot(o.world[12]-near[0],o.world[13]-near[1],o.world[14]-near[2])
    if (radius!==undefined && distance>radius) continue
    matches.push({id:o.id,o,distance})
  }
  const result = page(matches.sort(compareID),options)
  result.rows = result.rows.map(({id,o,distance})=>{
    const values = {...o,...tree?.get(id),position:o.world.slice(12,15),distance}
    return Object.fromEntries([...keys].map(k=>[k,values[k]]))
  })
  return {time:data.time,view:data.view,...result}
}

const same = (a,b)=>a===b || (Array.isArray(a) && a.length===b.length && a.every((v,i)=>v===b[i]))

function changed(a,b,before,after) {
  const edited = [], derived = [], changes = {}
  function record(field,labels,label) {
    if (same(a[field],b[field])) return
    changes[field] = {before:a[field],after:b[field]}
    if (!labels.includes(label)) labels.push(label)
  }
  record('parent',edited,'parent')
  record('category',edited,'category')
  record('local',edited,'transform')
  record('shape',edited,'geometry')
  record('dimensions',edited,'geometry')
  record('color',edited,'material')
  record('material',edited,'material')
  if (!same(a.world,b.world)) {
    const oldParent = before.get(a.parent), newParent = after.get(b.parent)
    const inherited = oldParent && newParent && !same(oldParent.world,newParent.world)
    if (!changes.local && !changes.parent) record('world',derived,inherited?'inherited':'resolved')
    else if (inherited && !changes.parent) record('world',derived,'inherited')
  }
  if (a.bounds!==b.bounds && (!a.bounds || !b.bounds ||
      !same(a.bounds.min,b.bounds.min) || !same(a.bounds.max,b.bounds.max))) {
    derived.push('bounds')
  }
  record('pixels',derived,'visibility')
  if (edited.length || derived.length) return {id:b.id,kind:changes.parent?'reparented':'modified',edited,derived,changes}
}

export function diff(before,after,options={}) {
  const prior = records(before), next = records(after)
  const protect = options.protect ?? []
  check(Array.isArray(protect) && protect.every(id=>typeof id==='string' && (prior.has(id)||next.has(id))),
    'Choose protected IDs present in at least one snapshot.')
  const protectedIds = new Set(protect)
  const rows = []
  const counts = {added:0,removed:0,reparented:0,modified:0}
  for (const [id,a] of prior) {
    const b = next.get(id)
    const row = b ? changed(a,b,prior,next) : {id,kind:'removed'}
    if (row) rows.push(row)
  }
  for (const id of next.keys()) if (!prior.has(id)) rows.push({id,kind:'added'})
  rows.sort(compareID)
  for (const row of rows) counts[row.kind]++
  return {before:{time:before.time,view:before.view},after:{time:after.time,view:after.view},counts,
    protected_changed:rows.filter(r=>protectedIds.has(r.id)).map(r=>r.id),...page(rows,options)}
}

// Validate relationships on disk even when the caller requests a single field.
export function validateSnapshot(data) {
  const objects = records(data)
  for (const o of objects.values()) {
    check(!o.parent || objects.get(o.parent)?.shape==='group','Invalid parent of '+o.id)
    const expected = !data.view || o.shape==='group' ? 'unknown' : o.pixels?'visible':'hidden'
    check(o.visibility===expected && (o.pixels===null)===(expected==='unknown') &&
      (o.pixels===null || o.pixels<=data.view.width*data.view.height),'Inconsistent visibility for '+o.id)
  }
  hierarchy(data.objects)
  return data
}
