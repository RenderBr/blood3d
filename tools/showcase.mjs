// The preview and downloadable demo share an allowlist. Serve generated examples
// and public comparison assets, never a whole compiler store or test directory.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { writeLodReport } from './lod-report.mjs'
import { buildRunner } from './runner.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const local = file => resolve(root, file)
const modified = file => statSync(local(file), { throwIfNoEntry:false })?.mtimeMs ?? 0
const newest = dir => Math.max(...readdirSync(local(dir), {recursive:true})
  .filter(f => /\.(blood|glb)$/.test(f)).map(f => modified(dir+'/'+f)))

function generate(script, outputs, source) {
  const file = (script.startsWith('test-') ? 'tests/' : 'tools/')+script+'.mjs'
  const since = Math.max(modified(file), source)
  if (outputs.every(output => modified('out/'+output) >= since)) return
  execFileSync(process.execPath, [file], {cwd:root, stdio:['ignore',2,2], windowsHide:true})
}

export function showcaseFiles() {
  const files = new Map()
  const add = (key,path) => files.set('showcase/'+key, local(path))
  for (const name of readdirSync(local('web/media'))) {
    if (/^[a-z-]+\.jpg$/.test(name)) files.set('media/'+name, local('web/media/'+name))
  }

  const library = newest('src')
  const examples = ['textures','gltf','passes','controls','drawing','procedural','text','assets','lighting','materials','product','shaders','post']
  const exported = examples.map(name => 'example-tests/'+name+'.html')
  const hosted = ['hosted.html','assets/ring.json']
  generate('test-examples', [...exported,...hosted.map(f=>'example-tests/gallery/'+f)],
    Math.max(library,...examples.map(name => newest('examples/browser/'+name))))
  examples.forEach((name,i) => add(name+'.html','out/'+exported[i]))
  for (const file of hosted) add(file,'out/example-tests/gallery/'+file)

  const animation = 'animation-test/gallery/scene.html'
  generate('test-animation',[animation],Math.max(library,newest('examples/browser/animation'),newest('examples/browser/interactive')))
  add('animation.html','out/'+animation)
  for (const [name,dir] of [
    ['rigs','rigs-test'],['instances','instance-tests'],['backends','backend-tests'],
    ['nodes','nodes-test'],['island','island-test'],['xr','xr-test'],['audio','audio-test'],['layers','layers-test']
  ]) {
    const file=dir+'/gallery/scene.html'
    generate('test-'+name,[file],Math.max(library,newest('examples/browser/'+name),
      name==='instances'?Math.max(modified('tests/instance-example.mjs'),modified('examples/browser/gltf/assets/camera.glb')):0))
    add(name+'.html','out/'+file)
  }
  const starter = 'browser-test/gallery/scene.html'
  generate('test-browser', [starter], Math.max(library, modified('examples/browser/main.blood')))
  add('starter.html','out/'+starter)
  generate('test-interactive', ['interactive-test/motion.html','interactive-test/geometry.html'],
    Math.max(library, newest('examples/browser/interactive'), newest('examples/browser/custom-geometry')))
  add('interactive.html','out/interactive-test/motion.html')
  add('custom-geometry.html','out/interactive-test/geometry.html')
  for (const name of ['nested','framed','pedestal','pedestal-fixed','shelf']) {
    add(name+'.wasm',buildRunner(local('examples/'+name),'report'))
  }

  for (const [dir,script] of [['product','product'],['gltf','gltf'],['texture','mapping'],['procedural','procedural']]) {
    const folder = dir+'-comparison/'
    const entry = folder+'index.html'
    generate('test-'+script,[entry,folder+'results.json'], Math.max(library,modified('tools/'+script+'-page.mjs')))
    add(entry,'out/'+entry)
    const html = readFileSync(local('out/'+entry),'utf8')
    for (const [,file] of html.matchAll(/src="([a-zA-Z0-9_.-]+\.png)"/g)) add(folder+file,'out/'+folder+file)
    add(folder+'results.json','out/'+folder+'results.json')
    if (dir==='gltf') add(folder+'gallery/camera.glb.html','out/'+folder+'gallery/camera.glb.html')
  }
  const graph = ['results.json']
  for (const pose of ['occluded','revealed']) for (const pass of ['shaded','ids']) {
    for (const engine of ['blood','three','error']) graph.push(pose+'-'+pass+'-'+engine+'.png')
  }
  generate('test-conformance',graph.map(f=>'conformance/'+f),library)
  for (const file of graph) add('graph/'+file,'out/conformance/'+file)
  generate('parity',['parity.html'],Math.max(modified('docs/parity/r188.tsv'),modified('tools/parity.html')))
  add('parity.html','out/parity.html')
  const lod = 'out/street/lod/comparison.html'
  if (existsSync(local(lod))) add('lod.html',lod)
  else {
    writeLodReport(local('out'),JSON.parse(readFileSync(local('web/recorded.json'))).lod,local('web/media'))
    add('lod.html','out/comparison.html')
  }
  return files
}

export function showcaseRoutes() {
  return new Map(Array.from(showcaseFiles(),([key,path])=>[key,pathToFileURL(path)]))
}
