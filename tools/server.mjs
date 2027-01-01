import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/depth', ['index.html', 'text/html']],
  ['/benchmarks', ['../out/render-report.html', 'text/html']],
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

export async function serve(port = 0, modulePath, benchmark = false) {
  const assets = new Map(files)
  if (modulePath) {
    assets.set('/', ['stage.html', 'text/html'])
    assets.set('/world.wasm', [modulePath, 'application/wasm'])
  }
  if (benchmark) {
    assets.set('/compare.js', ['compare.js', 'text/javascript'])
  }
  return serveAssets(port, assets)
}

// The downloadable demo ships the prebuilt modules and the two Three.js files under web/.
export function serveDemo(port = 0) {
  const assets = new Map(files)
  assets.delete('/benchmarks')
  assets.set('/depth', ['depth.html', 'text/html'])
  assets.set('/world.wasm', [new URL('../web/world.wasm', import.meta.url), 'application/wasm'])
  for (const name of ['three.module.js', 'three.core.js']) {
    assets.set('/' + name, [name, 'text/javascript'])
  }
  return serveAssets(port, assets)
}

async function serveAssets(port, assets) {
  const server = createServer(async (req, res) => {
    const key = req.url.split('?')[0]
    const entry = assets.get(key)
    if (entry && req.method === 'GET') {
      const [name, type] = entry
      try {
        const data = await readFile(key === '/world.wasm' ? name : new URL('../web/' + name, import.meta.url))
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store',
          'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }).end(data)
        return
      } catch (error) {
        if (error.code !== 'ENOENT') console.error(error)
      }
    }
    res.writeHead(404).end()
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return { server, url: 'http://127.0.0.1:' + server.address().port + '/' }
}
