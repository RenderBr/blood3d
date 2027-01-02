import { join } from 'node:path'
import { mkdirSync,writeFileSync } from 'node:fs'
import { fixture,source,view } from './fixtures.mjs'
import { grade } from './grade.mjs'
import { observe } from './observe.mjs'
import { submitPacket } from '../agents/agent.mjs'

export const limits = {model:'gpt-6.3-astra',reasoning:'low',seconds:240,input:60000,output:15000,
  submissions:{'one-shot':1,iterative:3},tools:'No agent tools. Iterative mode includes render and inspection feedback.'}

function briefing({task,variant,engine},previous) {
  const {start,prompt} = fixture(task,variant)
  return [
    'Edit this '+(engine==='blood'?'Blood3D':'Three.js')+' scene fragment. '+prompt,
    'Return only the comma-separated rows for the WHOLE scene in source. No tools or other code. Follow the exact field order and syntax of the starter. One row per object. IDs must be unique. Use decimals, 0xRRGGBB colors and meters. The only allowed expression is X motion like -2.0 + t * 2.0 with seconds t. Fixed Y-up camera '+JSON.stringify(view),
    'Example box and sphere syntax (omit these objects)',
    source(engine,[{id:'box',shape:'box',size:[1,2,1],position:[0,1,0],color:0x667788},
      {id:'ball',shape:'sphere',size:[0.4],position:[0,1,0],color:0xff8855}]),
    task==='match'?'First image is the target.':'',
    'Original scene',source(engine,start),
    previous?'Your previous submission and tool observations follow. Revise your answer or repeat it if correct.\n'+JSON.stringify(previous):''
  ].filter(Boolean).join('\n\n')
}

export async function trial(browser,root,item,reference,submit=submitPacket,render=observe) {
  const row = {...item,status:'failed',firstBuild:false,firstRenderMs:null,repairs:0,
    inputTokens:0,outputTokens:0,unintendedCount:null,steps:[]}
  const {engine,task,variant,mode} = row
  const begin = performance.now()
  const elapsed = ()=>Math.round(performance.now()-begin)
  const deadline = limits.seconds*1000
  const images = reference ? [['reference',reference]] : []
  let previous
  for(let i=0;i<limits.submissions[mode];i++) {
    const dir = join(root,row.id,String(i+1))
    mkdirSync(dir,{recursive:true})
    const remaining = deadline-elapsed()
    if(remaining<=0) {row.status='timeout';break}
    row.repairs=i
    const step = {submission:i+1}
    row.steps.push(step)
    let answer
    try {
      answer = await submit(dir,briefing(item,previous),images,{...limits,seconds:remaining/1000})
    } catch(error) { step.error=error.message; row.status='runner-error'; break }
    const {source:text,...meta} = answer
    Object.assign(step,meta)
    if(typeof text==='string') writeFileSync(join(dir,'response.txt'),text)
    const usage = answer.usage
    if(Number.isSafeInteger(usage?.input_tokens) && Number.isSafeInteger(usage?.output_tokens)) {
      row.inputTokens+=usage.input_tokens
      row.outputTokens+=usage.output_tokens
    } else row.inputTokens=row.outputTokens=null
    if(answer.error==='timeout' || elapsed()>=deadline) {row.status='timeout';break}
    if(answer.error || row.inputTokens===null || answer.calls.length) {row.status='invalid-response';break}
    if(row.inputTokens>limits.input || row.outputTokens>limits.output) {row.status='token-limit';break}
    try {
      const frames = await render(browser,dir,engine,task,text)
      if(elapsed()>=deadline) {row.status='timeout';break}
      if(i===0) row.firstBuild=true
      row.firstRenderMs??=elapsed()
      const verdict = grade(task,variant,frames)
      step.grade=verdict
      row.unintendedCount=verdict.unintended.length
      row.render=i+1
      row.status=verdict.pass?'pass':'failed'
      if(verdict.pass) break
      // The oracle and hidden answers never enter the model's feedback packet.
      previous={source:text,frames}
      images.splice(reference?1:0,Infinity,...frames.map(f=>['time-'+f.t,join(dir,f.t+'.png')]))
    } catch(error) {
      step.error=error.message.slice(-1000)
      row.status=elapsed()>=deadline?'timeout':'build-error'
      previous={source:text,error:step.error}
      images.splice(reference?1:0)
      row.render=null
      row.unintendedCount=null
    }
  }
  row.elapsedMs=elapsed()
  return row
}
