# Import models and point clouds

Blood can export a standalone page for an OBJ, STL or PLY triangle mesh. The browser decodes the mesh through the [asset manager](assets.md). With embedded sources the page works offline. The [complete Blood example](../tests/fixtures/loaders/main.blood) also embeds a material library.

```blood
let mesh = blood3d.Asset {
    id: "panel", url: "panel.stl", delivery: .Embed,
    data: std.sys.Fs.read("panel.stl")?
}
let page = blood3d.package_model([move mesh], "panel", "stl", camera, lighting, 0.001)?
std.sys.write_text("panel.html", page.html)?
```

Use a byte asset for the selected ID. The last argument specifies meters per file unit and defaults to 1. The example assumes millimeters. Axes, winding and origin stay as authored. Set the camera in meters. Supply MTL dependencies at their logical paths relative to the OBJ. For example, `mtllib paints/panel.mtl` inside `models/panel.obj` needs a manifest entry for `models/paints/panel.mtl`.

Blood checks the plan, reader name, asset ID and units. File errors appear when the page loads. Inspect `window.blood3dFailure` on error or `window.blood3dModel` on success. The page owns its manager and disposes it on permanent unload.

## Experimental formats

| Reader | Accepted input | Limits and conversions |
| --- | --- | --- |
| `obj` | Positions, two-component UVs, normals, signed indices, object and group names, named materials, one library per `mtllib` | Triangles and convex planar quads. Flat normals when omitted. Supply UVs at every corner or none. Only disabled smoothing. Object and group labels survive as ordered runs without a nested scene graph. |
| `mtl` | Named materials and diffuse RGB `Kd` | Diffuse tint rounds to RGB24, default white. `Ka`, `Ks`, `Ke`, `Ns`, `Ni`, `d`, `Tr` and `illum` are metadata only. Texture maps and other properties fail. |
| `ply` | PLY 1.0 ASCII and binary in either byte order, header comments, positions, optional normals, uchar RGB and UVs, uchar-count integer index lists | Triangles and convex planar quads. With no faces returns points with optional RGB only. Unknown properties fail. |
| `stl` | Single named ASCII solid or little-endian binary facets | Nonzero normals required. Binary attributes, colors and multiple solids fail. The binary header is ignored. |
| `xyz` | Whitespace-separated XYZ rows with optional integer RGB in 0–255 | One layout throughout. Returns points only. |

Mesh results have `geometry` for the [geometry renderer](../web/geometry.js), `triangles`, ordered `parts` with object, group, material index and vertex ranges, and `materials` with name and RGB24 color. Quads split across the first and third corners. Corners expand to unindexed float32 streams. Normals are normalized and RGB components are divided by 255 without color management.

Point results have `points.position` and `points.color` as float32 arrays, with an empty color array when absent. Use the browser API below to consume point sets or standalone MTL libraries. The Blood page expects triangles. Both mesh and point results include `format`, `metersPerUnit` and axis-aligned `bounds` with `min` and `max` in meters. PLY also includes `comments`.

The readers limit individual inputs to 32 MiB after download, 250,000 vertex records and 250,000 output triangles. PLY headers must fit in 64 KiB. Meshes support up to 16,384 runs and OBJ files may refer to 16 libraries with up to 4,096 materials each. Parsing runs on the calling thread.

## Register a browser reader

Import the browser modules from a source checkout. A reader can be synchronous or asynchronous. A custom reader runs as trusted application code. This example converts a text file listing one companion JSON file into a pair of assets.

```js
import { makeAssetManager } from './web/assets.js'
import { assetReaders } from './web/loaders.js'

async function pair({ bytes, dependency, signal, url }) {
  const path = new TextDecoder('utf-8', {fatal:true}).decode(bytes).trim()
  const metadata = await dependency(path, 'json')
  signal.throwIfAborted()
  if (!metadata.name) throw Error('Add a name to the companion JSON file.')
  return { url, metadata }
}

const assets = makeAssetManager({
  readers: { ...assetReaders, pair },
  entries: [
    { id:'scan', url:'data/scan.xyz' },
    { id:'index', url:'data/index.txt' },
    { id:'info', url:'data/info.json', kind:'json' }
  ]
})
try {
  const points = await assets.read('scan', 'xyz', {metersPerUnit:0.01})
  const index = await assets.read('index', 'pair')
  console.log(index.metadata.name, points.bounds)
} finally {
  assets.dispose()
}
```

- A reader receives `id`, logical `url`, `format`, `metersPerUnit`, borrowed `bytes` as a Uint8Array, a shared `signal`, `dependency` and `own`. Treat cached values as read-only. Reader registrations are copied when the manager is created.
- `dependency(path, kind = 'bytes')` accepts bytes, JSON or image kinds. It resolves the path against the logical URL, requires a matching manifest entry, then uses the manager’s normal URL resolver, byte cache and progress hooks. Declare all dependencies explicitly. Reader code should use this method for secondary files.
- `read(id, format, {signal, metersPerUnit})` shares work for the same ID, format and scale. Cancelling one caller leaves others running. When the final caller cancels, the reader signal aborts. Observe it between asynchronous operations. Failed reads leave the parsed cache so callers can retry. Previously downloaded bytes stay cached.
- Register derivatives with `own(value)` for objects with a `dispose()` method or `own(value, x => x.close())` for custom synchronous cleanup. The function returns the value. Cleanup runs in reverse order on failure, cancellation or manager disposal, including late allocations. Leave borrowed bytes and images to the manager.
- Throw an Error with a repair hint for malformed data. The manager reports `AssetError` with `asset.parse`, the requesting ID, logical URL, hint and cause. Unknown readers, invalid scale and undeclared paths use `asset.reader`, `asset.units` and `asset.dependency`. Existing asset errors retain their codes.

## Implementation tasks

Each link opens a concrete task with its r188 exports and required fixtures. The five experimental readers above still have follow-up work. All other entries here describe planned imports.

- **Priority models and fonts** · [OBJ](loader-tasks.md#obj), [MTL](loader-tasks.md#mtl), [FBX](loader-tasks.md#fbx), [PLY](loader-tasks.md#ply), [STL](loader-tasks.md#stl), [SVG](loader-tasks.md#svg), [USD](loader-tasks.md#usd), [USDZ](loader-tasks.md#usdz), [Collada](loader-tasks.md#collada), [Font](loader-tasks.md#font), [TTF](loader-tasks.md#ttf)
- **Scans and splats** · [XYZ](loader-tasks.md#xyz), [PCD](loader-tasks.md#pcd), [GaussianSplatPLY](loader-tasks.md#gaussiansplatply), [SPLAT](loader-tasks.md#splat), [KSPLAT](loader-tasks.md#ksplat), [SPZ](loader-tasks.md#spz)
- **Design and legacy models** · [3DM](loader-tasks.md#3dm), [3MF](loader-tasks.md#3mf), [AMF](loader-tasks.md#amf), [GCode](loader-tasks.md#gcode), [LDraw](loader-tasks.md#ldraw), [KMZ](loader-tasks.md#kmz), [LWO](loader-tasks.md#lwo), [TDS](loader-tasks.md#tds), [VRML](loader-tasks.md#vrml)
- **Scientific data and voxels** · [NRRD](loader-tasks.md#nrrd), [PDB](loader-tasks.md#pdb), [VTK](loader-tasks.md#vtk), [VOX](loader-tasks.md#vox)
- **Animation** · [BVH](loader-tasks.md#bvh), [MD2](loader-tasks.md#md2), [MDD](loader-tasks.md#mdd)
- **Scene JSON and materials** · [BufferGeometry](loader-tasks.md#buffergeometry), [Material](loader-tasks.md#material), [Object](loader-tasks.md#object), [MaterialX](loader-tasks.md#materialx)
- **Textures and specialized images** · [Texture](loader-tasks.md#texture), [CubeTexture](loader-tasks.md#cubetexture), [DataTexture](loader-tasks.md#datatexture), [CompressedTexture](loader-tasks.md#compressedtexture), [TGA](loader-tasks.md#tga), [TIFF](loader-tasks.md#tiff), [JXL](loader-tasks.md#jxl)
- **Lighting and color** · [IES](loader-tasks.md#ies), [LUT3dl](loader-tasks.md#lut3dl), [LUTCube](loader-tasks.md#lutcube), [LUTImage](loader-tasks.md#lutimage)

Run `node tests/test-loaders.mjs` after [developer setup](guide.md#setup). The [tests](../tests/test-loaders.mjs) compare the [original fixtures](../tests/fixtures/loaders/) with Three.js, generate binary and malformed cases, exercise custom reader lifetimes and verify three exported pages in offline Chromium. The fixtures and generated variants use the project’s [MIT license](../LICENSE).
