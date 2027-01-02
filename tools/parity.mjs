import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { header, inventory, validate } from './parity-inventory.mjs'

const read = path => readFileSync(path,'utf8')
const scripts = JSON.parse(read('package.json')).scripts
const proofs = new Map()
// Only allow real checks wired into the integration suite. Never execute
// arbitrary commands from the inventory (especially in CI for pull requests).
if (scripts.test.includes('blood test --frozen') && existsSync('src/mesh_tests.blood'))
  proofs.set('blood','blood test --frozen')
for (const key of ['scene','render','browser','math','resources','conformance','geometry','interactive','procedural','drawing','assets','examples','textures','mapping','controls','raycast','gltf','targets','passes','lighting','materials','shaders','product','post','animation','rigs','instances','backends','nodes','xr','audio','codecs','loaders','exports','layers','inspector']) {
  const command = 'npm run test:'+key
  const steps = scripts['test:'+key]?.split(' && ') ?? []
  if (scripts.test.split(' && ').includes(command) &&
      steps.includes('node tests/test-'+key+'.mjs') &&
      steps.every(step=>step.startsWith('node ') && existsSync(step.slice(5)))) proofs.set(key,command)
}
const entries = await inventory()
const rows = validate(read('docs/parity/r188.tsv'),entries,proofs)
const gaps = rows.filter(r=>r.status!=='vendor' && r.status!=='shipped')
const counts = {}
for (const r of rows) counts[r.status]=(counts[r.status]??0)+1
console.log('Three.js r188',counts,'·',gaps.length,'open entries')
mkdirSync('out',{recursive:true})
writeFileSync('out/uncovered.tsv',[header.join('\t'),...gaps.map(r=>Object.values(r).join('\t'))].join('\n')+'\n')
const data = JSON.stringify({rows,proofs:Object.fromEntries(proofs)}).replaceAll('<','\\u003c')
writeFileSync('out/parity.html',read('tools/parity.html').replace('__INVENTORY__',()=>data))
console.log('Open out/parity.html to explore. See out/uncovered.tsv for outstanding items.')
