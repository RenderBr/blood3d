import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {inspectFrame} from '../web/inspector.js'

const names=['camera','grid','bounds','normals','lights','skeleton','textures','shadows']
function parse(args) {
  const flags=new Map()
  for(let i=0;i<args.length;i++) {
    const key=args[i]
    if(flags.has(key)||!['--out','--id','--pass','--size','--time','--samples','--helpers','--chrome','--patch'].includes(key))
      throw Error('Unknown or repeated option '+key)
    const value=key==='--chrome'?true:args[++i]
    if(!value||String(value).startsWith('--')) throw Error('Supply a value for '+key)
    flags.set(key,value)
  }
  const out=flags.get('--out'),size=flags.get('--size')??'640x480'
  const [width,height]=size.split('x').map(Number)
  const pass=flags.has('--pass')?Number(flags.get('--pass')):null
  if(pass!==null&&(!Number.isSafeInteger(pass)||pass<0)) throw Error('Use a zero-based pass index.')
  const time=Number(flags.get('--time')??0), samples=Number(flags.get('--samples')??5)
  const list=flags.get('--helpers')??'all'
  const helpers=list==='all'?names:list==='none'?[]:list.split(',')
  if(!out||existsSync(out)) throw Error('Supply --out with a new directory.')
  if(!/^\d+x\d+$/.test(size)||[width,height].some(n=>n<64||n>4096)) throw Error('Use dimensions from 64 to 4096.')
  if(!Number.isFinite(time)||time<0||time>86400||!Number.isInteger(samples)||samples<1||samples>120)
    throw Error('Use a time from 0 to 86400 seconds and 1 to 120 samples.')
  if(helpers.some(name=>!names.includes(name))) throw Error('Choose all, none or a subset of '+names.join(','))
  let patch=null
  if(flags.has('--patch')) {
    patch=JSON.parse(readFileSync(flags.get('--patch'),'utf8').replace(/^\uFEFF/,''))
    const unit=x=>Number.isFinite(x)&&x>=0&&x<=1
    if(!patch||typeof patch.id!=='string'||!patch.id||Object.keys(patch).length<2||
      Object.keys(patch).some(k=>!['id','base_color','opacity'].includes(k))||
      ('opacity' in patch&&!unit(patch.opacity))||('base_color' in patch&&
        (!Array.isArray(patch.base_color)||patch.base_color.length!==3||!patch.base_color.every(unit))))
      throw Error('Patch a single id using linear base_color [r,g,b] or opacity with components in [0,1].')
  }
  return {out,chrome:flags.has('--chrome'),options:{width,height,time,samples,helpers,pass,id:flags.get('--id')??null,patch}}
}

export async function inspectCommand(file,args) {
  const {out,chrome,options}=parse(args)
  if(!file||!file.endsWith('.html')||!readFileSync(file,'utf8').includes('window.blood3dFrame ='))
    throw Error('Rebuild a trusted offline Blood pass page with the current package.')
  const browser=await chromium.launch({channel:chrome?'chrome':undefined})
  try {
    const page=await browser.newPage({serviceWorkers:'block',offline:true})
    await page.route(/^https?:/,route=>route.abort())
    let error
    page.on('pageerror',e=>{error=e.message})
    await page.goto(pathToFileURL(resolve(file)).href+'?inspect')
    await page.waitForFunction(()=>document.body.dataset.frame,undefined,{timeout:15000}).catch(()=>{})
    const state=await page.evaluate(()=>({ready:!!window.blood3dFrame,failure:window.blood3dFailure}))
    let result
    if(state.ready) result=await page.evaluate(inspectFrame,options)
    else {
      const f=state.failure,asset=f?.code?.startsWith('asset.')
      const hint=asset?'Check embedded asset bytes and manifest IDs. ':'Regenerate a pass page and check WebGL2. '
      result={diagnostics:[{code:asset?'runtime.asset':'runtime.start',object:f?.object||file,hint:hint+(f?.message||error||'Unsupported page.')}]}
    }
    const {runtime,diagnostics,images={}}=result
    const files=Object.keys(images)
    if(files.some(name=>!/^((color|id|isolated|helpers)|(texture|shadow)-\d+)\.png$/.test(name)))
      throw Error('Unexpected capture name.')
    mkdirSync(out)
    for(const name of files) writeFileSync(resolve(out,name),Buffer.from(images[name].split(',')[1],'base64'))
    if(runtime) runtime.files=files
    const report={schema_version:1,ok:!diagnostics.length,runtime,diagnostics}
    writeFileSync(resolve(out,'report.json'),JSON.stringify(report,null,2)+'\n')
    return report
  } finally { await browser.close() }
}
