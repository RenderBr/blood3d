// Build the project's static GitHub Pages tree from the same assets as the
// downloadable demo. Use a new destination so no unrelated files get shipped.
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const [, , dest, bloodRoot] = process.argv
if (!dest || !bloodRoot) throw Error('Usage: node tools/build-pages.mjs <new output directory> <Blood installation root>')
const site = resolve(dest)
mkdirSync('out', { recursive:true })
const bundle = join(mkdtempSync('out/pages-build-'), 'demo')
execFileSync(process.execPath, ['tools/bundle-demo.mjs', bundle, bloodRoot], { stdio:'inherit' })

mkdirSync(site)
copyFileSync(join(bundle, 'LICENSE'), join(site, 'LICENSE'))
cpSync(join(bundle, 'licenses'), join(site, 'licenses'), { recursive:true })
writeFileSync(join(site, '.nojekyll'), '')
const root = '/blood3d/'
const pages = new Map([['depth.html','depth/index.html'], ['report.html','benchmarks/index.html']])
const web = join(bundle,'web')
const urls = new Map([['/',root], ['/street',root + 'street/'], ['/depth',root + 'depth/'],
  ['/benchmarks',root + 'benchmarks/'], ['/benchmarks#street',root + 'benchmarks/#street']])
for (const file of ['site.css','site.js','engines.css','world.wasm','street/style.css',
  'street/ui.js','street/world.wasm','street/lod-run.json','street/last-run.json']) urls.set('/' + file, root + file)
for (const file of readdirSync(web, { recursive:true, withFileTypes:true })) {
  if (!file.isFile()) continue
  const source = join(file.parentPath, file.name)
  const path = relative(web, source)
  const output = join(site, pages.get(path) || path)
  mkdirSync(dirname(output), { recursive:true })
  if (/\.(wasm|json)$/.test(file.name) || file.name.startsWith('three.')) {
    copyFileSync(source, output)
    continue
  }
  // Convert local origin-relative paths to project URLs. Keep module-relative
  // imports and report hash links unchanged. Directory routes need final slashes.
  let content = readFileSync(source, 'utf8')
  for (const [from, to] of urls) {
    content = content.replaceAll('"' + from + '"', '"' + to + '"').replaceAll("'" + from + "'", "'" + to + "'")
  }
  // The depth test fetches scene.wasm relative to the document.
  if (path === 'depth.html') content = content.replace('<head>', '<head>\n  <base href="../">')
  writeFileSync(output, content)
}
if (!readdirSync(join(site, 'street')).includes('last-run.json')) {
  writeFileSync(join(site, 'street/last-run.json'), 'null\n')
}
console.log('Static demo ready at ' + site)
