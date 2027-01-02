import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Ajv from 'ajv'
import { repair } from '../tools/repairs.mjs'
import { digest, sourceFile } from '../tools/repair-source.mjs'

const validate = new Ajv().compile(JSON.parse(readFileSync('docs/schemas/report-v1.json')))
const root = 'out/repairs'
mkdirSync(root,{recursive:true})
const folder = mkdtempSync(root+'/test-')
const path = join(folder,'scene.blood')
const read = () => readFileSync(path,'utf8')
const write = source => writeFileSync(path,source)
const pedestal = readFileSync('examples/pedestal/scene.blood','utf8')
const hidden = readFileSync('tests/fixtures/hidden/scene.blood','utf8')
function schema(report) {
  assert.ok(validate(report),JSON.stringify(validate.errors))
  return report
}
function cli(status,...args) {
  const child = spawnSync(process.execPath,['tools/cli.mjs','repair',folder,...args,'--json'],{encoding:'utf8'})
  assert.equal(child.status,status,child.stderr+child.stdout)
  return schema(JSON.parse(child.stdout))
}
const check = async options=>schema(await repair(folder,options))
const apply = ({revision,proposal})=>({apply:true,revision,proposal})

write(pedestal)
const flags = ['--protect','pedestal','--protect','camera','--require-visible','ball']
const dry = cli(0,...flags)
assert.equal(read(),pedestal)
assert.equal(dry.status,'proposed')
assert.equal(dry.revision,digest(pedestal))
assert.deepEqual(dry.affected,['ball'])
assert.deepEqual(dry.findings,[{rule:'support.height_mismatch',object:'ball',related_ids:['pedestal'],
  units:'m',error:-.1,evidence:'violation',cause:'Object penetrates its support.'}])
assert.equal(dry.after.measurements[0].gap_m,0)
assert.deepEqual(dry.after.views.map(v=>v.pose),['front','quarter'])
assert(dry.after.views.every(v=>v.targets[0].visible_pixels>0))
assert.equal(cli(2,'--apply').diagnostics[0].code,'repair.invalid')
assert.equal(cli(1,'--protect','ball').status,'blocked')
await assert.rejects(repair(folder,{...apply(dry),patch:dry.patch}),{code:'repair.invalid'})
await assert.rejects(repair(folder,{...apply(dry),protect:['camera']}),{code:'repair.stale'})
assert.equal(read(),pedestal)

// An independent assertion that conflicts with the authored support must
// survive the trial intact. Neither the candidate nor a partial fix may leak.
const conflict = {schema_version:1,checks:[{kind:'separation',object:'ball',reference:'pedestal',min:.2}]}
const blocked = await check({assertions:conflict})
assert.equal(blocked.status,'blocked')
assert.deepEqual(blocked.patch,[])
assert(blocked.diagnostics.some(d=>d.code==='repair.conflict'))
assert(blocked.diagnostics.some(d=>d.code==='assertion.separation'))
assert.equal(read(),pedestal)
const old = sourceFile(folder)
write(pedestal+'\n// unrelated edit\n')
await assert.rejects(repair(folder,apply(dry)),{code:'repair.stale'})
assert.throws(()=>old.publish(pedestal),{code:'repair.stale'})
assert(read().includes('unrelated edit'))
write(pedestal)
const applied = cli(0,...flags,'--apply','--revision',dry.revision,'--proposal',dry.proposal)
assert.deepEqual(applied,{...dry,status:'applied'})
assert.equal(digest(read()),dry.result_revision)
assert.equal(read(),pedestal.replace('1.4','1.5'))
const clean = cli(0,...flags)
assert.equal(clean.status,'clean')
assert.deepEqual(clean.patch,[])
const [{offset,from,to}] = applied.patch
assert.equal(read().slice(0,offset)+from+read().slice(offset+to.length),pedestal)

// Preserve the broken reference fixture and exercise both signs of the
// support error on copies. A numeric edit must leave commented literals alone.
write(pedestal.replace('1.4','1.7')+'\n// Node {id:"ball",position:math.Vec3.new(0.0, 1.7, 0.0)}\n')
const floating = await check()
assert.equal(floating.findings[0].error,.2)
assert.equal(floating.after.measurements[0].gap_m,0)
assert.equal(floating.patch[0].to,'1.5')
write(pedestal.replace(/^\s*supports:.*$/m,''))
const intersection = await check({assertions:{schema_version:1,checks:[
  {kind:'no_intersection',object:'ball',reference:'pedestal'}
]}})
assert.equal(intersection.status,'proposed')
assert(intersection.before.assertions[0].observed<0)
assert(intersection.after.assertions[0].ok)
assert.equal(intersection.patch[0].axis,'y')

// Even a one-number patch can change a fitted camera and a dependent node.
const dependent = pedestal.replace('nodes: [','nodes: [Node { id: "follower", shape: .Box },')
  .replace('supports:', 'framing: .Some(frame("ball", 0.1))\n        placements: [relative_to("follower", "ball", .Above, 0.1)]\n        supports:')
write(dependent)
const cascading = await check({protect:['camera','follower']})
assert.equal(cascading.status,'blocked')
for (const id of ['camera','follower']) assert(cascading.diagnostics.some(d=>d.object===id && d.code==='repair.conflict'))
assert.equal(read(),dependent)

write(hidden)
const views = {visible:['target'],protect:['camera','target'],poses:['front','quarter'],width:320,height:240}
const occluded = await check(views)
assert.equal(occluded.status,'proposed')
assert.deepEqual(occluded.affected,['screen'])
assert.equal(occluded.before.views[0].targets[0].visible_pixels,0)
assert.deepEqual(occluded.findings[0].related_ids,['screen'])
assert(occluded.after.views.every(v=>v.targets[0].visible_pixels>0))
assert(occluded.after.views[1].targets[0].visible_pixels>=occluded.before.views[1].targets[0].visible_pixels)
assert.equal((await check({...views,protect:['screen','camera']})).status,'blocked')
assert.equal(read(),hidden)
assert.equal((await check({...views,...apply(occluded)})).status,'applied')
assert.equal((await check(views)).status,'clean')
write(hidden.replace('0.0, 1.0, 0.0','50.0, 1.0, 0.0'))
const insufficient = await check(views)
assert.equal(insufficient.status,'insufficient')
assert(insufficient.findings.every(f=>f.evidence==='insufficient' && f.error===null))
assert.deepEqual(insufficient.patch,[])
console.log('Repair checks passed for support, intersection, occlusion, protected views, stale source, conflicts and idempotence')
