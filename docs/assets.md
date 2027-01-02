# Package scene assets

The [Blood example](../examples/browser/assets/main.blood) exports the same torus in two ways. One HTML file carries all its own bytes. The other reads the mesh from a separate file so that a site can share it between pages.

From a development checkout with Blood 0.0.30, run the [example builder](../examples/browser/build-example.ps1) in PowerShell. Fetch the pinned math dependency first if it is missing from your local cache.

```powershell
blood pkg fetch --frozen
./examples/browser/build-example.ps1 assets
```

Open `out/assets/gallery/scene.html` directly to use the offline copy. To try the hosted copy, serve `out/assets/gallery/` over HTTP(S) and visit `hosted.html`. Keep `assets/ring.json` at the same relative path. Opening the hosted page via `file://` produces an error explaining how to serve the separate resource.

## Choose delivery per asset

Give each [Asset](../src/assets.blood) a unique `id`, a logical `url`, a `kind` and an explicit `delivery`. The library has no filesystem access. Your application supplies any bytes and decides where to save outputs.

| Delivery | What to provide | What the package contains |
| --- | --- | --- |
| `.Embed` | `data` containing bytes | Base64 in the HTML, including support for empty files |
| `.File` | `data` and a portable output path such as `assets/ring.json` | A relative URL and a separate `AssetFile` with the path and original bytes |
| `.Reference` | A relative or absolute URL and no data | Only a reference to an existing hosted resource |

The three kinds are `.Bytes` (default), `.Json` for UTF-8 JSON and `.Image` for browser-decodable image bytes. File paths must use a single lowercase filename under `assets/`. Create that directory before writing the files. A reference can share a URL with another reference. Use distinct URLs for embedded assets and generated files.

Call `blood3d.package_scene(move scene, move assets)?` to get `html` and `files`. The [exporter](../src/browser_package.blood) preloads every listed entry before drawing. An optional third argument selects the ID of a JSON [Geometry](mesh.md) to render with the scene's camera and lighting. In that case, pass an empty node list. For a separate host, use `blood3d.plan_assets(move assets)?` to get serializable `entries` and separate `files` without generating HTML.

The exported page exposes its cache through `window.blood3dAssets` and disposes it when the page unloads. For example, the browser console expression `new TextDecoder().decode(await window.blood3dAssets.load('info'))` reads the example's embedded note. No JavaScript edits are required to build either example.

## Use the browser manager directly

The [browser module](../web/assets.js) accepts serialized Blood entries or JavaScript objects. Each entry has an ID, a URL and a kind of `bytes`, `json` or `image`. Supplying a `base64` field embeds the source. A missing or null field selects a hosted source.

```js
import { makeAssetManager } from './web/assets.js'

const assets = makeAssetManager({
  entries: [
    { id: 'model', url: 'models/car/model.json', kind: 'json' },
    { id: 'paint', url: 'models/shared/paint.png', kind: 'image' }
  ],
  resolveURL(url) {
    // This application accepts only same-origin downloads.
    if (new URL(url).origin !== location.origin) throw Error('Unexpected origin')
    return url
  },
  onProgress({ id, loaded, total }) {
    console.log(id, loaded, total ?? 'unknown')
  }
})

const controller = new AbortController()
const options = { signal: controller.signal }
try {
  const model = await assets.load('model', options)
  // If model.paint is "../shared/paint.png", both calls share one decode.
  const image = await assets.dependency('model', model.paint, { ...options, kind: 'image' })
  const paint = await assets.load('paint', options)
  console.log(image === paint, image.width, image.height)
} finally {
  assets.dispose()
}
```

- `load(id, options)` returns a promise for a `Uint8Array`, a parsed JSON value or an `ImageBitmap`. Override `kind` per request when a consumer needs the same bytes in another form. Treat cached values as read-only and let the manager close images.
- `dependency(parentID, path, options)` resolves a relative path against the parent's logical URL. A matching manifest entry supplies its default kind and embedded bytes, if any. Unlisted dependencies default to hosted bytes. The application chooses which paths in a model to load. The manager does not parse model formats or follow nested links automatically.
- `preload({ signal })` loads all listed entries concurrently and returns a `Map` keyed by ID. One failure rejects the aggregate promise. Use a shared signal to cancel remaining work if needed.
- The optional `baseURL` defaults to the document URL. The synchronous `resolveURL(absoluteURL, { id, kind, parentID })` hook can return a replacement URL or throw to reject a request. Embedded entries skip this hook. Fetches use HTTP(S) and browser CORS rules. Restrict destinations when processing model references from untrusted sources.
- `onProgress({ id, url, loaded, total, done })` runs per byte transfer. `total` may be null until completion. A final event with `done: true` means the bytes arrived. The load promise also waits for decoding. Cache hits do not trigger another transfer.
- Concurrent requests share one transfer per resolved URL and one decode per kind. Calling `controller.abort()` cancels only subscribers using its signal. The last cancellation aborts the underlying download. Call `load` again after a failure to retry. Avoid mutating URLs between requests if they should share a cache entry.
- `dispose()` is idempotent. It cancels pending work, closes images including late decodes and clears the cache. Create a new manager for subsequent loads.

For OBJ, MTL, PLY, STL, XYZ and custom formats, see [model readers and ownership](loaders.md).

## Diagnose a failure

`AssetError` provides `code`, `id`, `url`, `status` and a repair `hint`. Status is zero when no HTTP failure code is available. Manifest errors are synchronous. Load failures reject the returned promise.

| Code | Check |
| --- | --- |
| `asset.id`, `asset.duplicate_id`, `asset.conflict`, `asset.manifest`, `asset.kind` | Manifest structure, IDs, types and source aliases |
| `asset.unknown`, `asset.url`, `asset.resolve`, `asset.file` | Requested ID, path, URL rewriting and delivery mode |
| `asset.http`, `asset.network`, `asset.decode` | HTTP status, connectivity, CORS and encoded contents |
| `asset.cancelled`, `asset.disposed` | Signal and manager lifetime |

Run `node tests/test-assets.mjs` after [developer setup](guide.md#setup). The [browser tests](../tests/test-assets.mjs) use a network-disabled page and a loopback server. They cover shared model dependencies, image lifetimes, missing files, interrupted connections, retries and disposal.
