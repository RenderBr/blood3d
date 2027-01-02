import { renderReport,streetResult } from './report.mjs'
import { copyFileSync, readdirSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { showcaseFiles } from './showcase.mjs'
import { dirname, join } from 'node:path'
import { buildRunner } from './runner.mjs'

const [, , dest, bloodRoot] = process.argv
if (!dest || !bloodRoot) throw Error('Expected an empty staging directory and the Blood installation root')
const { version, devDependencies } = JSON.parse(readFileSync('package.json'))
const copy = (from, to = from) => copyFileSync(from, join(dest,to))
mkdirSync(dest)
for (const dir of ['web','web/street','web/beach','tools','licenses','licenses/blood']) mkdirSync(join(dest,dir))
copy('LICENSE')
copy('tools/server.mjs')
copy('web/gallery.html','web/index.html')
copy('web/stage.html','web/viewer.html')
const showcase=showcaseFiles()
for (const [key,path] of showcase) {
  mkdirSync(dirname(join(dest,'web',key)),{recursive:true})
  copy(path,'web/'+key)
}
writeFileSync(join(dest,'web/routes.json'),JSON.stringify([...showcase.keys()]))
copy('web/index.html','web/depth.html')
for (const file of ['gallery.js','gallery.css','results.js','results.css','stage.css','style.css','engines.css','stage.js','diagnostics.js','targets.js','world.js','batches.js','fast.js','resources.js','pcf.js','visibility.js','vertex-packing.js','demo.js','renderer.js',
  'site.js','site.css','compare.js','timing.js','optimizer.js','engines.js','three-view.js','scene.wasm']) copy('web/' + file)
copy(buildRunner('examples/still-life', 'report'), 'web/world.wasm')
for (const name of readdirSync('web/street')) {
  if (/\.(js|html|css)$/.test(name)) copy('web/street/' + name)
}
for (const name of readdirSync('web/beach')) {
  if (/\.(js|html|png)$/.test(name)) copy('web/beach/'+name)
}
copy(buildRunner('bench/beach','report'),'web/beach/world.wasm')
copy(buildRunner('bench/street', 'report'), 'web/street/world.wasm')
writeFileSync(join(dest,'web/street/lod-run.json'),streetResult(true))
writeFileSync(join(dest,'web/street/last-run.json'),streetResult(false))
writeFileSync(join(dest, 'web/report.html'), renderReport())
for (const name of ['three.module.js','three.core.js']) copy('node_modules/three/build/' + name,'web/' + name)
copy('node_modules/three/LICENSE','licenses/three-LICENSE')
for (const name of ['LICENSE','THIRD-PARTY-NOTICES.md','UNICODE-LICENSE.txt']) {
  copy(join(bloodRoot,name),'licenses/blood/' + name)
}
writeFileSync(join(dest,'start.mjs'), `import { serveDemo } from './tools/server.mjs'
const { url } = await serveDemo(Number(process.env.PORT ?? 0))
console.log('blood-web3d ${version}  ' + url)
console.log('Trade Winds  ' + url + 'beach')
console.log('Golden Hour  ' + url + 'street')
console.log('Depth demo   ' + url + 'depth')
console.log('Benchmarks   ' + url + 'benchmarks')
`)
writeFileSync(join(dest,'README.txt'), `blood-web3d ${version}

Extract this folder and run "node start.mjs" with Node.js 20 or later.
Open the printed URL in a WebGL2 browser. Stop the server with Ctrl+C.
No package install, Blood compiler or internet connection is needed.
Browse the interactive gallery or open Benchmarks and Comparisons. Trade Winds runs a 90-second tide cycle with a built-in benchmark. Golden Hour plays a 96-second animation. Run a
comparison there and open the charts to see your results in this tab.

Drag to orbit, scroll to zoom and use the renderer buttons to compare
blood-web3d with Three.js. The scene viewer can also save an object-ID PNG.
The depth demo shows how draw order and depth testing affect visibility.

Project license in LICENSE. Third-party notices in licenses/ cover
Three.js ${devDependencies.three} and Blood 0.0.30.
`)
