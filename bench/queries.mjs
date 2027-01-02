import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Compare complete CLI responses, including the standard envelope and trailing LF.
// No model calls. Only the optional measurement step requires a Python tokenizer.
export function controls() {
  mkdirSync('out/queries',{recursive:true})
  const dir = mkdtempSync('out/queries/run-')
  const fixture = resolve('tests/fixtures/queries')
  const files = {}
  function cli(name,...args) {
    const bytes = execFileSync(process.execPath,[resolve('tools/cli.mjs'),...args,'--json'],{
      cwd:dir,windowsHide:true,maxBuffer:32*1024*1024
    })
    if (name) {
      files[name] = {bytes:bytes.length}
      writeFileSync(join(dir,name+'.json'),bytes)
    }
    return JSON.parse(bytes)
  }
  // Keep random workspace names out of the receipts being tokenized.
  const before = 'before.json', after = 'after.json'
  cli('save0','snapshot',fixture,'--time','0','--out',before)
  cli('save1','snapshot',fixture,'--time','1','--out',after)
  const a = cli('inspect0','inspect',fixture,'--time','0').objects
  const b = cli('inspect1','inspect',fixture,'--time','1').objects
  assert.equal(a.length,10000)
  assert.equal(b.length,10000)

  // Independently project the full inspection to the same requested answer.
  const expected = b.filter(o=>o.category==='vehicle' &&
    Math.hypot(o.world[12],o.world[13]-.25,o.world[14])<=1).map(({id,color})=>({id,color}))
  assert.equal(expected.length,5)
  const flags = ['--category','vehicle','--near','0,0.25,0','--radius','1','--fields','id,color']
  const live = cli('query','query',fixture,'--time','1',...flags).query
  assert.deepEqual(live.rows,expected)
  assert.deepEqual(cli(null,'query',after,...flags).query,live)

  const changed = b.filter((o,i)=>JSON.stringify(a[i])!==JSON.stringify(o))
  assert.deepEqual(changed.map(o=>o.id),['car_5050'])
  const result = cli('diff','diff',before,after,'--protect','car_123').diff
  assert.deepEqual(result.rows,[{id:'car_5050',kind:'modified',edited:['material'],derived:[],
    changes:{color:{before:0x336699,after:0xff7744}}}])
  assert.deepEqual(result.protected_changed,[])
  assert(files.query.bytes<files.inspect1.bytes && files.diff.bytes<files.inspect1.bytes)
  return {dir,files}
}

if (import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {dir,files} = controls()
  const names = Object.keys(files)
  const py = [
    'import sys,json,tiktoken,pathlib',
    'enc=tiktoken.get_encoding("o200k_base")',
    'counts=[len(enc.encode_ordinary(pathlib.Path(f).read_text(encoding="utf-8"))) for f in sys.argv[1:]]',
    'print(json.dumps(dict(tokens=counts,tokenizer="tiktoken "+tiktoken.__version__+" o200k_base")))'
  ].join('\n')
  const {tokens,tokenizer}=JSON.parse(execFileSync(process.env.PYTHON || 'python',
    ['-c',py,...names.map(n=>join(dir,n+'.json'))],{windowsHide:true}))
  names.forEach((name,i)=>{ files[name].tokens=tokens[i] })
  const summary = join(dir,'summary.json')
  writeFileSync(summary,JSON.stringify({tokenizer,objects:10000,files},null,2)+'\n')
  console.table(files)
  console.log(tokenizer,summary)
}
