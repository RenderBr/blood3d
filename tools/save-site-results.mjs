// Explicitly select reproducible summaries. Never ship local logs, agent
// prompts, machine paths or arbitrary files from the output directory.
import {readFileSync,writeFileSync,copyFileSync} from 'node:fs'
const read=file=>JSON.parse(readFileSync('out/'+file+'.json','utf8'))
const agentRun=process.argv[2]
if (!agentRun || !/^[\dTZ-]+$/.test(agentRun)) throw Error('Pass the reviewed agent run folder name')
const agents=read('agents/'+agentRun+'/summary')
if (!agents.complete) throw Error('Expected a complete agent run')
const results={
  agents:{date:agentRun.slice(0,10),preview:agents.preview,full:agents.full},
  math:read('benchmark'),graph:read('conformance/timing'),
  grid:read('render-benchmark-chrome'),software:read('render-benchmark'),
  street:read('street/benchmark'),lod:read('street/lod/benchmark')
}
function summary(key,value) {
  if (['frameStats','raw_ms','userAgent','compileRuns'].includes(key)) return undefined
  if (key==='samples' && Array.isArray(value)) return undefined
  if (key==='results' && this.rounds) return undefined
  return value
}
// Keep the comparison's lossless captures paired with these timings.
for(const name of ['blood','bloodFull']) copyFileSync('out/street/lod/'+name+'.png','web/media/'+name+'.png')
writeFileSync('web/recorded.json',JSON.stringify(results,summary)+'\n')
