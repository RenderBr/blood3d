import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual as same } from 'node:util'
import { chromium } from 'playwright'
import { poses as knownPoses } from '../web/world.js'
import { runAssertions } from './assertions.mjs'
import { digest, positionEdit, requireRepair as check, sourceFile } from './repair-source.mjs'
import { openScene } from './render.mjs'
import { nativeReport } from './runner.mjs'

const root = fileURLToPath(new URL('../out/repairs/', import.meta.url))
const unique = list => [...new Set(list)]
const diagnostic = (code, object, hint) => ({code, object, hint})

function settings(options) {
  const {apply=false, revision, proposal, visible=[], protect=[], poses=['front','quarter'],
    width=640, height=480, assertions} = structuredClone(options)
  check(Object.keys(options).every(k=>['apply','revision','proposal','visible','protect','poses','width','height','assertions'].includes(k)),
    'Send repair settings only. The server derives and validates the patch.')
  check(typeof apply === 'boolean', 'Use a boolean apply flag.')
  for (const value of [revision, proposal]) if (value !== undefined)
    check(typeof value === 'string' && /^[0-9a-f]{64}$/.test(value), 'Use a SHA-256 revision or proposal from a dry run.')
  check(!apply || (revision && proposal), 'Apply needs the inspected source revision and reviewed proposal.')
  check([width,height].every(n=>Number.isInteger(n) && n>0 && n<=4096), 'Use dimensions from 1 to 4096.')
  check(Array.isArray(poses) && poses.length && poses.every(p=>typeof p==='string' && Object.hasOwn(knownPoses,p)),
    'Choose home, front, quarter or side.')
  for (const list of [visible,protect]) check(Array.isArray(list) && list.every(id=>typeof id==='string' && id.trim()),
    'Use nonempty IDs for visibility and protection.')
  check(assertions === undefined || (assertions && typeof assertions==='object'), 'Supply an assertion document.')
  return {apply, revision, proposal, rules:{visible:unique(visible), protect:unique(protect), poses:unique(poses), width, height, assertions}}
}

function diagnose(report, assertions) {
  const findings = []
  for (const d of report.diagnostics) {
    const contact = d.code === 'support.height_mismatch'
    findings.push({rule:d.code, object:d.object, related_ids:d.support ? [d.support] : d.related_ids ?? [],
      evidence:contact ? 'violation' : 'insufficient', error:contact ? d.gap_m : null,
      units:contact ? 'm' : null, cause:contact ? (d.gap_m>0 ? 'Object floats above its support.' :
        'Object penetrates its support.') : d.hint})
  }
  for (const row of assertions.filter(r=>!r.ok)) {
    const {kind, object, reference, observed, expected, units, time, pose, size} = row
    const error = observed === null ? null : observed - (observed < expected.min ? expected.min : expected.max)
    const cause = observed === null ? 'No measurement for this ID or view.' :
      kind === 'containment' ? 'Object bounds extend past the container.' :
      reference ? (observed<0 ? 'World bounds intersect.' : 'World gap violates the requested spacing.') :
      'Pixel fraction falls outside the requested range.'
    findings.push({rule:'assertion.'+kind, object, related_ids:reference ? [reference] : [],
      evidence:error === null ? 'insufficient' : 'violation', error, units, cause, time, pose, size})
  }
  return findings
}

// Read the exact ID pass for every requested view. Include failed pixel
// assertions even when they use a different viewport or camera.
async function inspect(folder, rules, browser) {
  const report = nativeReport(folder)
  const result = rules.assertions ? await runAssertions(folder, rules.assertions) : {}
  const assertions = result.assertions ?? []
  const findings = diagnose(report, assertions)
  const diagnostics = result.diagnostics ?? report.diagnostics
  const views = [], frames = [], measurements = report.measurements ?? []
  const state = { report, findings, diagnostics:[...diagnostics], frames, summary:{measurements, assertions, views} }
  if (!report.camera) return state
  const meshes = new Set(report.objects.filter(o=>o.shape!=='group').map(o=>o.id))
  const samples = new Map()
  function add(pose,width,height,time,ids,required) {
    const key = [pose,width,height,time].join('/')
    const sample = samples.get(key) ?? {pose,width,height,time,targets:[],required}
    sample.targets = unique([...sample.targets,...ids.filter(id=>meshes.has(id))])
    samples.set(key,sample)
  }
  for (const pose of rules.poses) add(pose,rules.width,rules.height,0,rules.visible,true)
  for (const row of assertions) if (row.method==='pixels') {
    const [w,h] = row.size.split('x').map(Number)
    add(row.pose,w,h,row.time,[row.object],false)
  }
  const session = await openScene(await browser(),folder,false,true)
  try {
    for (const sample of samples.values()) {
      const {pose,width,height,time,required} = sample
      const {map,metadata} = await session.page.evaluate(opts=>window.captureFrame(opts),{...sample,passes:[]})
      if (metadata.capture_errors) throw Error(metadata.capture_errors[0].hint)
      frames.push({camera:metadata.camera,map})
      const targets = metadata.visibilities.map(v=>({id:v.id,visible_pixels:v.visible_pixels,
        projected_pixels:v.projected_pixels,blockers:v.blockers}))
      const size = width+'x'+height
      views.push({pose,size,time,targets})
      for (const finding of findings) if (finding.pose===pose && finding.size===size && finding.time===time) {
        const v = targets.find(t=>t.id===finding.object)
        if (v?.blockers.length) {
          finding.related_ids = v.blockers.map(b=>b.id)
          finding.cause = 'Foreground geometry covers part of the subject.'
        }
      }
      if (!required) continue
      for (const object of rules.visible) {
        const v = targets.find(t=>t.id===object)
        if (v?.visible_pixels) continue
        const proven = Boolean(v?.projected_pixels && v.blockers.length)
        const cause = proven ? 'Foreground geometry hides the entire subject.' :
          v ? 'No isolated samples. Check clipping, size and framing.' : 'Choose an existing mesh ID.'
        findings.push({rule:'visibility.hidden', object, related_ids:v?.blockers.map(b=>b.id) ?? [],
          evidence:proven ? 'violation' : 'insufficient', error:proven ? -1 : null,
          units:'pixels', cause, pose, size, time})
        state.diagnostics.push(diagnostic('visibility.hidden',object,pose+' '+size+' — '+cause))
      }
    }
  } finally { await session.close() }
  return state
}

// Limit search to one scalar on one mesh. The native solver and pixel passes
// decide whether a candidate is valid, never the translation heuristic alone.
function motions({report,findings}) {
  const contact = findings.find(f=>f.rule==='support.height_mismatch')
  if (contact) return [{id:contact.object,axis:1,delta:-contact.error}]
  const overlap = findings.find(f=>['assertion.contact','assertion.no_intersection','assertion.separation'].includes(f.rule))
  const hidden = findings.find(f=>['visibility.hidden','assertion.visibility','assertion.coverage'].includes(f.rule) && f.related_ids.length)
  const issue = overlap ?? hidden
  if (!issue) return []
  const [id,ref] = overlap ? [issue.object,issue.related_ids[0]] : [issue.related_ids[0],issue.object]
  const bounds = name=>report.objects.find(o=>o.id===name)?.bounds
  const a = bounds(id), b = bounds(ref)
  if (!a || !b) return []
  const axes = overlap ? [0,1,2] : [issue.pose==='side' ? 2 : 0]
  const gap = overlap ? 0 : .01
  const steps = []
  for (const axis of axes) {
    const positive = b.max[axis]-a.min[axis]
    const negative = b.min[axis]-a.max[axis]
    const spacing = overlap?.rule==='assertion.separation' ? Math.max(0,-Math.max(positive,-negative)-issue.error) : gap
    steps.push({id,axis,delta:positive+spacing},{id,axis,delta:negative-spacing})
  }
  return steps.sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta))
}

function conflicts(first, next, patch) {
  const problems = [...next.diagnostics]
  const reject = (id,hint)=>problems.push(diagnostic('repair.conflict',id,hint))
  const {camera,lighting,objects} = first.report
  if (!same(camera,next.report.camera)) reject('camera','Repair would change the protected camera.')
  if (!same(lighting,next.report.lighting)) reject('','Lighting must stay unchanged.')
  if (objects.length!==next.report.objects.length) reject('','Object count changed.')
  for (const [i,node] of objects.entries()) {
    const other = next.report.objects[i]
    if (node.id!==patch.id) {
      if (!same(node,other)) reject(node.id,'Repair would also modify this object.')
      continue
    }
    const index = 12+'xyz'.indexOf(patch.axis)
    const world = node.world.slice()
    world[index] = other?.world[index]
    if (Math.fround(world[index])!==Math.fround(Number(patch.to)) ||
        !same({...node,world,bounds:other?.bounds,frustum:other?.frustum},other))
      reject(node.id,'Placement constraints override the proposed translation.')
  }
  for (const [i,frame] of first.frames.entries()) {
    const candidate = next.frames[i]
    if (!same(frame.camera,candidate?.camera)) reject('camera','Requested view changed in '+first.summary.views[i].pose+'.')
    const counts = new Map(candidate?.map.map(o=>[o.id,o.pixels]))
    for (const o of frame.map) if (o.pixels && !counts.get(o.id))
      reject(o.id,'A previously visible mesh would disappear in '+first.summary.views[i].pose+'.')
    for (const target of first.summary.views[i].targets) {
      if (target.id!==patch.id && counts.get(target.id)<target.visible_pixels)
        reject(target.id,'Subject visibility would decrease in '+first.summary.views[i].pose+'.')
    }
  }
  return problems
}

export async function repair(folder, options={}) {
  const {apply,revision,proposal,rules} = settings(options)
  const file = sourceFile(folder)
  const hash = digest(file.text)
  check(!revision || revision===hash, 'Scene changed. Inspect the latest revision.', 'repair.stale')
  mkdirSync(root,{recursive:true})
  const trial = mkdtempSync(join(root,'trial-'))
  const path = join(trial,'scene.blood')
  let chrome
  const browser = async()=>chrome ??= await chromium.launch()
  try {
    writeFileSync(path,file.text,{flag:'wx'})
    const first = await inspect(trial,rules,browser)
    const result = {schema_version:1,ok:false,status:'blocked',revision:hash,
      patch:[],affected:[],before:first.summary,after:null,findings:first.findings,diagnostics:first.diagnostics}
    for (const id of rules.protect) check(id==='camera' || first.report.objects.some(o=>o.id===id),'Unknown protected ID '+id)
    if (!first.diagnostics.length) {
      file.verify()
      return {...result,ok:true,status:'clean'}
    }
    if (first.findings.some(f=>f.evidence==='insufficient')) return {...result,status:'insufficient'}
    const candidates = motions(first)
    if (!candidates.length) return result
    const id = candidates[0].id
    const node = first.report.objects.find(o=>o.id===id)
    if (rules.protect.includes(id)) {
      result.diagnostics.push(diagnostic('repair.protected',id,'This fix would move a protected object.'))
      return result
    }
    let rejected
    for (const {axis,delta} of candidates) {
      const edit = positionEdit(file.text,node,axis,delta)
      if (!edit) continue
      const {patch,text} = edit
      writeFileSync(path,text)
      const next = await inspect(trial,rules,browser)
      const problems = conflicts(first,next,patch)
      if (problems.length) { rejected ??= problems; continue }
      const proof = digest(JSON.stringify({hash,rules,patch}))
      check(!proposal || proposal===proof, 'The reviewed check set or proposal changed. Run a new dry run.', 'repair.stale')
      if (apply) file.publish(text)
      else file.verify()
      return {...result,ok:true,status:apply?'applied':'proposed',proposal:proof,result_revision:digest(text),
        patch:[patch],affected:[id],after:next.summary,diagnostics:[]}
    }
    if (rejected) {
      result.diagnostics.push(diagnostic('repair.conflict',id,'No tested single-coordinate repair passes every check.'),...rejected)
    } else {
      result.status = 'insufficient'
      result.diagnostics.push(diagnostic('repair.unsupported',id,'Use an explicit decimal root position on a static mesh.'))
    }
    return result
  } finally {
    try { await chrome?.close() }
    finally { unlinkSync(path); rmdirSync(trial) }
  }
}

export async function runRepair([folder,...args]) {
  const opts = {}, json = args.includes('--json')
  let result
  try {
    check(folder && !folder.startsWith('-'),'Expected a trusted scene folder.')
    for (let i=0;i<args.length;i++) {
      const flag = args[i]
      if (flag==='--json') continue
      if (flag==='--apply') { opts.apply=true; continue }
      const value = args[++i]
      check(value && !value.startsWith('--'),'Missing argument for '+flag)
      switch (flag) {
        case '--protect': (opts.protect ??= []).push(value); break
        case '--require-visible': (opts.visible ??= []).push(value); break
        case '--pose': (opts.poses ??= []).push(value); break
        case '--size':
          check(/^\d+x\d+$/.test(value),'Use WIDTHxHEIGHT.')
          ;[opts.width,opts.height]=value.split('x').map(Number)
          break
        case '--assert': opts.assertions=JSON.parse(readFileSync(value,'utf8')); break
        case '--proposal': opts.proposal=value; break
        case '--revision': opts.revision=value; break
        default: check(false,'Unknown repair option '+flag)
      }
    }
    result = await repair(folder,opts)
    process.exitCode = result.ok ? 0 : 1
  } catch (error) {
    const code = /^(repair\.|cli\.assertions)/.test(error.code) ? error.code : 'cli.runner'
    result = {schema_version:1,ok:false,diagnostics:[diagnostic(code,'',error.message)]}
    process.exitCode = 2
  }
  console.log(JSON.stringify(result,null,json?0:2))
}
