import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/depth', ['index.html', 'text/html']],
  ['/site.js', ['site.js', 'text/javascript']],
  ['/site.css', ['site.css', 'text/css']],
  ['/batches.js', ['batches.js', 'text/javascript']],
  ['/fast.js', ['fast.js', 'text/javascript']],
  ['/world.js', ['world.js', 'text/javascript']],
  ['/stage.js', ['stage.js', 'text/javascript']],
  ['/stage.css', ['stage.css', 'text/css']],
  ['/style.css', ['style.css', 'text/css']],
  ['/demo.js', ['demo.js', 'text/javascript']],
  ['/renderer.js', ['renderer.js', 'text/javascript']],
  ['/engines.js', ['engines.js', 'text/javascript']],
  ['/engines.css', ['engines.css', 'text/css']],
  ['/three-view.js', ['three-view.js', 'text/javascript']],
  ['/three.module.js', ['../node_modules/three/build/three.module.js', 'text/javascript']],
  ['/three.core.js', ['../node_modules/three/build/three.core.js', 'text/javascript']],
  ['/scene.wasm', ['scene.wasm', 'application/wasm']]
])

export async function serve(port = 0, modulePath, benchmark = false, site) {
  const assets = new Map(files)
  if (modulePath) {
    assets.set('/', ['stage.html', 'text/html'])
    assets.set('/world.wasm', [modulePath, 'application/wasm'])
  }
  if (site) {
    addStreet(assets, site.street)
    assets.set('/benchmarks', [site.report, 'text/html'])
  }
  if (benchmark) {
    assets.set('/compare.js', ['compare.js', 'text/javascript'])
  }
  return serveAssets(port, assets)
}

// The downloadable demo ships the prebuilt modules and the two Three.js files under web/.
export function serveDemo(port = 0) {
  const assets = new Map(files)
  addStreet(assets, new URL('../web/street/world.wasm', import.meta.url))
  assets.set('/benchmarks', ['report.html', 'text/html'])
  assets.set('/street/lod-run.json', ['street/lod-run.json', 'application/json'])
  assets.set('/street/last-run.json', ['street/last-run.json', 'application/json'])
  assets.set('/depth', ['depth.html', 'text/html'])
  assets.set('/world.wasm', [new URL('../web/world.wasm', import.meta.url), 'application/wasm'])
  for (const name of ['three.module.js', 'three.core.js']) {
    assets.set('/' + name, [name, 'text/javascript'])
  }
  return serveAssets(port, assets)
}

export function serveStreet(port, modulePath) {
  const assets = new Map(files)
  assets.set('/', ['street/index.html','text/html'])
  addStreet(assets, modulePath)
  return serveAssets(port, assets)
}

function addStreet(assets, modulePath) {
  assets.set('/street', ['street/index.html','text/html'])
  assets.set('/street/world.wasm', [modulePath,'application/wasm'])
  assets.set('/compare.js', ['compare.js','text/javascript'])
  assets.set('/street/lod-run.json', ['../out/street/lod/benchmark.json','application/json'])
  assets.set('/street/last-run.json', ['../out/street/benchmark.json','application/json'])
  for (const name of ['lod','mesh','city','cars','surface','film','main','ui','motion','life','animation']) {
    assets.set('/street/' + name + '.js', ['street/' + name + '.js','text/javascript'])
  }
  assets.set('/street/style.css', ['street/style.css','text/css'])
}

async function serveAssets(port, assets) {
  const server = createServer(async (req, res) => {
    const key = req.url.split('?')[0]
    const entry = assets.get(key)
    if (entry && req.method === 'GET') {
      const [name, type] = entry
      try {
        const data = typeof name === 'function' ? name() :
          await readFile(key.endsWith('/world.wasm') ? name : new URL('../web/' + name, import.meta.url))
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store',
          'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }).end(data)
        return
      } catch (error) {
        if ((key === '/street/last-run.json' || key === '/street/lod-run.json') && error.code === 'ENOENT') {
          res.writeHead(204).end()
          return
        }
        if (error.code !== 'ENOENT') console.error(error)
      }
    }
    res.writeHead(404).end()
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return { server, url: 'http://127.0.0.1:' + server.address().port + '/' }
}
