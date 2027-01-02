import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync,mkdtempSync,readFileSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Ajv from 'ajv'
import { controls } from '../bench/queries.mjs'
import { query,diff,snapshot } from '../tools/queries.mjs'

const read = path=>JSON.parse(readFileSync(path,'utf8'))
const validate = new Ajv().compile(read('docs/schemas/report-v1.json'))
const validSnapshot = new Ajv().compile(read('docs/schemas/snapshot-v1.json'))
mkdirSync('out/queries',{recursive:true})
const work = mkdtempSync('out/queries/test-')
function cli(status,...args) {
  const child = spawnSync(process.execPath,['tools/cli.mjs',...args,'--json'],{encoding:'utf8',windowsHide:true})
  assert.equal(child.status,status,child.stderr+child.stdout)
  const response = JSON.parse(child.stdout)
  assert(validate(response),JSON.stringify(validate.errors))
  assert.equal(response.ok,status===0)
  return response
}

// Every CLI path goes through the public Blood entry point.
const nested = 'examples/nested'
const opts = ['--hierarchy','--fields','id','--limit','2']
const tree = cli(0,'query',nested,...opts).query
assert.deepEqual(tree.rows,[
  {id:'box',depth:2,children:0,descendants:0},
  {id:'pivot',depth:1,children:1,descendants:1}
])
assert.deepEqual(tree.page,{offset:0,limit:2,count:2,total:3,truncated:true,next_offset:2})
const next = cli(0,'query',nested,...opts,'--offset','2').query
assert.deepEqual(next.rows,[{id:'root',depth:0,children:1,descendants:2}])
assert.equal(next.page.next_offset,null)
assert.deepEqual(cli(0,'query',nested,'--parent','pivot','--category','box','--prefix','bo','--fields','id').query.rows,[{id:'box'}])
assert.deepEqual(cli(0,'query',nested,'--roots','--fields','id').query.rows,[{id:'root'}])
assert.deepEqual(cli(0,'query',nested,'--id','missing').query.rows,[])
for (const bad of [['--limit','0'],['--limit','1001'],['--offset','-1'],['--near','1,2'],['--radius','-1'],
  ['--fields','bogus'],['--id','x','--id','y'],['--pose','home'],['--visibility','occluded'],['--time','-1']])
  assert.equal(cli(2,'query',nested,...bad).diagnostics[0].code,'cli.query')

// Move a real group and ensure inherited world motion stays distinct from local edits.
const before = join(work,'before.json'), after = join(work,'after.json')
cli(0,'snapshot',nested,'--out',before)
const original = read(before)
assert(validSnapshot(original))
const text = readFileSync(nested+'/scene.blood','utf8')
writeFileSync(join(work,'scene.blood'),text.replace('1.0, 0.0, -1.0','2.0, 0.0, -1.0'))
cli(0,'snapshot',work,'--out',after)
const delta = cli(1,'diff',before,after,'--protect','box','--protect','root','--limit','1').diff
assert.deepEqual(delta.protected_changed,['box','root'])
assert.equal(delta.page.total,3)
assert.equal(delta.rows[0].id,'box')
assert.deepEqual(delta.rows[0].edited,[])
assert(delta.rows[0].derived.includes('inherited'))
assert.deepEqual(cli(0,'diff',before,after,'--offset','2').diff.rows[0].edited,['transform'])
assert.equal(cli(0,'diff',before,before).diff.page.total,0)

const revised = structuredClone(original)
const [child] = revised.objects
child.parent='root'
child.dimensions[0]=2
child.material='unlit'
revised.objects[1].id='new'
revised.objects.reverse()
assert.deepEqual(query(revised,{fields:['id']}).rows,[{id:'box'},{id:'new'},{id:'root'}])
const mixed = diff(original,revised)
assert.deepEqual(mixed.counts,{added:1,removed:1,reparented:1,modified:0})
assert.deepEqual(mixed.rows[0].edited,['parent','geometry','material'])
assert.deepEqual(mixed.rows[0].changes.parent,{before:'pivot',after:'root'})
assert.throws(()=>diff(original,revised,{protect:['unknown']}))
assert.throws(()=>snapshot({objects:[child,child]}))
for (const bad of [{...original,schema_version:2},{...original,objects:[child,child]},
    {...original,objects:[child]},{...original,objects:[{...original.objects[2],parent:'root'}]}]) {
  const path = join(work,'invalid.json')
  writeFileSync(path,JSON.stringify(bad))
  assert.equal(cli(2,'query',path).diagnostics[0].code,'cli.query')
}

const timeline = 'tests/fixtures/timeline'
const hidden = cli(0,'query',timeline,'--time','0','--visibility','hidden','--size','320x240','--fields','pixels').query
assert.deepEqual(hidden.rows,[{id:'far',pixels:0},{id:'panel',pixels:0}])
assert.equal(hidden.view.width,320)
assert.equal(hidden.view.pose,'home')
assert.equal(hidden.view.camera.view.length,16)
const shot = join(work,'pixels.json')
cli(0,'snapshot',timeline,'--time','0.6','--pose','front','--size','320x240','--pixels','--out',shot)
const shown = cli(0,'query',shot,'--id','panel','--visibility','visible','--fields','pixels').query
const full = cli(0,'inspect',timeline,'--id','panel','--visibility','--pose','front','--time','0.6','--size','320x240')
assert.equal(shown.rows[0].pixels,full.visibility.visible_pixels)
assert.deepEqual(shown.view.camera.projection,full.camera.projection)
assert.equal(shown.time,0.6)
assert.equal(shown.view.pose,'front')
cli(2,'query',shot,'--time','1')
cli(2,'query',before,'--visibility','visible')

const {files}=controls()
console.log('Compact queries, ID visibility, snapshot diffs and 10,000-object inspection passed',files)
