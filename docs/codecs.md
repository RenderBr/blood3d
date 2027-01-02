# Prepare compressed assets for Blood

The [asset preparation tool](../tools/codecs.mjs) is an optional, local build step in the development checkout. It decodes Draco and Meshopt geometry and Basis Universal images into a self-contained GLB. Use the result in an ordinary [Blood glTF application](gltf.md). The package, exported page and end user need no decoder installation. Only the preparation machine needs Node.js and the pinned npm dependencies.

## Try the sample

Run `npm ci --ignore-scripts` once in a checkout. Preparation works offline after installation. Run these commands from the project root with a fresh destination name.

```sh
node tools/codecs.mjs tests/fixtures/codecs/quad.gltf quad.glb --draco --basis --resource quad.drc tests/fixtures/codecs/quad.drc --resource quads.ktx2 tests/fixtures/codecs/quads.ktx2
node tools/codecs.mjs tests/fixtures/codecs/quads.ktx2 quad.json --target astc --target bc7
```

The first command prepares [a textured quad](../tests/fixtures/codecs/quad.gltf). Use the generated `quad.glb` in a Blood workspace with the filesystem capability, as in the [offline example](../tests/fixtures/codecs/main.blood).

```blood
let model = blood3d.import_gltf("quad.glb",std.sys.Fs.read("quad.glb")?)?
let page = blood3d.gltf_html(move model,blood3d.Camera {},blood3d.Lighting {})?
std.sys.write_text("scene.html",page)?
```

For an embedded model use `node tools/codecs.mjs input.glb result.glb --meshopt --draco --basis`. Only enabled codecs encountered in the source instantiate. External files must be supplied as `--resource exact-uri local-path`. The document cannot trigger filesystem reads or network requests. A missing resource reports `gltf.resource`. An unknown required extension, disabled required decoder or missing core fallback reports `gltf.extension`. Optional codec extensions use available core data when disabled. Supply the full source resource set even when using a fallback. A damaged enabled stream fails conversion.

## Geometry and images

- Draco triangle primitives use their declared attribute IDs, component types, widths and counts. The exporter writes ordinary accessor streams. Point clouds, sparse Draco attributes and non-triangle modes are outside this path.
- Meshopt supports KHR and EXT buffer views, including attribute, triangle and index streams. Validate transformed assets with the Blood importer. Its [attribute and required extension restrictions](gltf.md#extension-checklist) still apply.
- For GLB textures, KTX2 must contain one 2D ETC1S or UASTC LDR image. The worker decodes the mip chain and embeds the highest-resolution level as a lossless PNG. The viewer regenerates filtered mipmaps when required. The source mip chain and block-compressed formats are available separately through texture bundles.
- The standalone texture path also accepts Radiance RGBE with `-Y +X` orientation and flat or channel RLE scanlines, and single-part OpenEXR v2 with uncompressed RGB or RGBA scanlines, HALF or FLOAT components and full-resolution channels. Both yield linear RGBA32F. ZIP/PIZ EXR, tiles, deep data, cubemaps, arrays and HDR Basis streams remain unsupported.

## GPU texture bundles

The second sample command builds a JSON texture bundle. The [WebGL2 module](../web/codecs.js) accepts this file via `unpackTexture`. Pass in the text from a local file picker or your own asset system. To embed it offline, package the text alongside the module and `web/resources.js`.

```js
import { unpackTexture, createPreparedTexture } from './web/codecs.js'

const image = unpackTexture(await file.text())
const handle = createPreparedTexture(gl, image)
const maps = { color: { texture: handle.descriptor } }
// Pass maps to makeGeometryRenderer on this same WebGL2 context.
// Dispose that renderer before releasing its borrowed texture.
handle.dispose()
```

The host chooses a prepared ASTC or BC7 chain supported by the current context, otherwise it uses the RGBA8 software decode. Override `srgb` for linear data such as normal maps. An additional `--target bc3` or `--target etc2` prepares a more lossy variant. Pass `{allowLossy:true}` to enable either at runtime. `textureTargets(gl,{srgb:true})` reports compatible hardware targets. The source is read-only, uses clamp wrapping, and restores from its retained mip data on context recovery. HDR images use float textures and nearest sampling when float linear filtering is absent.

## Resource limits and packaging

Each `prepareGltf(bytes,{codecs,resources})` or `prepareTexture(bytes,{targets})` call starts one worker. Resources are a Map of exact URI strings to byte arrays. Pass an AbortSignal as `signal` or set `timeout` from 1 to 60,000 ms. The default is 30 seconds. All completion, error, cancellation and timeout paths terminate the worker. `packTexture` encodes the result as JSON with base64 little-endian byte arrays.

Combined input is capped at 32 MiB with up to 256 supplied files. JSON metadata is limited to 8 MiB. Packed BIN and decoded stream budgets are each 64 MiB. An image may have up to 4,194,304 pixels with each dimension at most 4,096. Texture bundles are limited to 96 MiB of JSON. Each worker has a 128 MiB old-generation heap limit. The in-memory Draco and Basis modules have their Wasm memory ceilings reduced to 128 MiB each. These are separate limits. Temporary copies, native buffers, decompressor scratch space and GPU storage add overhead. Use trusted codec distributions and validate assets in an isolated build environment.

The dependency lock pins the standalone decoder distributions shipped in `three@0.188.0/examples/jsm/libs`. No Three.js scene loader or renderer runs in this path. The glTF build of [Draco](https://github.com/mrdoob/three.js/tree/r188/examples/jsm/libs/draco) and the [Basis Universal transcoder](https://github.com/mrdoob/three.js/tree/r188/examples/jsm/libs/basis) use Apache-2.0. The [Meshoptimizer 1.3 decoder](https://github.com/mrdoob/three.js/blob/r188/examples/jsm/libs/meshopt_decoder.module.js) uses MIT. When repackaging the tools, retain their license texts and applicable notices, identify changes to distributed Apache-licensed code and keep the MIT copyright and permission notice. Generated GLBs and texture bundles contain the user's asset data and no decoder code.

## Verification

Run `npm run test:codecs` and `npm run test:codecs -- --chrome`. The [test](../tests/test-codecs.mjs) compares decoded attributes, indices, UV transforms, five mip dimensions, color values, fallback selection and offline page pixels. It exercises invalid sizes, malformed streams, missing resources, unknown extensions, abort and timeout. See `out/codecs/` for the rendered previews.

On the fixture, both browsers rendered the Draco and Meshopt models exactly like the uncompressed reference. Chrome selected BC7 and Chromium selected ASTC. Both paths stayed within one channel level of RGBA8 across all five mips. Explicit BC3 and ETC2 choices showed peak errors of 44 and 70 respectively at the 2 × 2 level. Their average absolute errors stayed below three levels. The software RGBA and RGBE/EXR reference readbacks matched exactly. Results vary with source content and adapter.

The test assets are original MIT-licensed fixtures. The position and UV arrays in the test form a two-triangle quad encoded with `draco3dgltf@1.5.7` using sequential faces. `meshoptimizer@1.3.0` encoded the position stream. The 16 × 16 four-color pattern was encoded with Basis Universal 1.16.3 from `@gpu-tex-enc/basis@1.16.4`, using `-ktx2 -mipmap` with and without `-uastc`. The [HDR and EXR fixtures](../tests/fixtures/codecs/images.mjs) are generated locally. No encoder is needed to replay the tests.
