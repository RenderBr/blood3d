# Import glTF 2.0 and GLB models

Use `blood3d.import_gltf` in a Blood project built from this checkout. The caller supplies bytes. The package uses no filesystem, network or host callbacks. Try the [camera example](../examples/browser/gltf/main.blood) in PowerShell with Blood 0.0.30 and the locked dependency cached.

```powershell
./examples/browser/build-example.ps1 gltf
```

Open `out/gltf/gallery/scene.html` offline. The [original MIT fixture](../examples/browser/gltf/assets/README.md) includes the same camera as a binary GLB and a separate JSON document, buffer and PNG.

## Read, edit and preview a model

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let model = blood3d.import_gltf("camera.glb",std.sys.Fs.read("camera.glb")?)?
    // Move the root along local X. Refresh propagates the edit to the lens and dials.
    model.nodes[0].local[12] += 0.25
    model.refresh()?
    let camera = blood3d.Camera {}
    camera.target.y = 0.0
    let page = blood3d.gltf_html(move model,camera,blood3d.Lighting {})?
    std.sys.write_text("scene.html",page)?
}
```

For a multi-file model, pass one `AssetFile` per external URI. The `path` in each record matches the URI in the document exactly. Your application decides how to resolve relative paths, URLs and percent-encoded names. The first argument to `import_gltf` labels diagnostics.

```blood
let model = blood3d.import_gltf("camera.gltf",std.sys.Fs.read("camera.gltf")?,[
    blood3d.AssetFile { path: "camera.bin", data: std.sys.Fs.read("camera.bin")? },
    blood3d.AssetFile { path: "atlas.png", data: std.sys.Fs.read("atlas.png")? }
])?
```

The importer accepts GLB 2.0 JSON and BIN chunks, UTF-8 JSON, external files and base64 data URIs. Image bytes stay encoded until the browser decodes them. A malformed file returns a `Diagnostic` with a code, the asset and location in `object` (for example `camera.gltf#/accessors/3`), and an explanation in `hint`. Required unsupported extensions return `gltf.extension`. Missing external files return `gltf.resource`. These structural checks do not replace a full glTF schema validator.

## Work with the result

The [GltfModel records](../src/gltf.blood) preserve the original zero-based indexes, including inactive nodes. IDs such as `node-3` derive from the source index even when names repeat. Change fields in place to keep references valid. If you reorder arrays, remap the referring indexes yourself.

- **Hierarchy.** `model.scenes[model.scene].nodes` holds active roots. Each node has `children`, a column-major local matrix, a derived world matrix and an `active` flag. Inputs may specify a matrix or translation, quaternion and scale. After changing a local matrix, the hierarchy or the scene index, call `model.refresh()?`. Cycles, multiple parents and invalid roots produce diagnostics. The HTML exporter refreshes automatically.
- **Meshes.** A node's optional `mesh` refers to a shared mesh. Editing that mesh affects every referencing node. Each primitive pairs a [Geometry](mesh.md) with an optional material index. Triangle strips and fans expand to triangle lists. Point and line primitives report `gltf.topology`. UV sets use `uv`, `uv1`, `uv2` and so on.
- **Accessors.** The importer decodes tightly packed, interleaved and sparse data. It handles signed and unsigned 8- and 16-bit integers, unsigned 32-bit integers, float32, normalization and padded matrix columns. The import limit is 16,777,216 decoded scalar components across the accessor table, with a separate limit of the same size for copied primitive streams and source indices. Primitive buffers are editable copies. Editing original accessor data later does not rebuild those copies.
- **Materials.** `GltfMaterial` contains linear base color, metallic, roughness and emissive factors, five optional texture bindings, normal scale, occlusion strength, alpha mode and cutoff, double-sided and unlit flags. `model.color_map(material_index)?` converts a bound base color map to a [TextureMap](mapping.md) referencing the encoded image by ID. Use the corresponding image's `data` in a matching image asset. Missing maps produce an error.
- **Metadata.** Scene, node, mesh, primitive, material, texture and image extras are JSON strings. Camera, skin and animation records retain their original JSON objects as `json` strings. Their indexes still refer to the model's nodes and decoded accessors. Morph target references and weights are retained too. Parse the string with `std.json.Value.parse` for downstream use.

## Preview and playback boundaries

`gltf_html` renders a static preview of active primitives with base color factors and textures, sampler settings, double-sided state, alpha modes and unlit materials. It uses the camera and lighting passed to the exporter. For skinned meshes, morph targets and mixed animation playback, [bind a rig and sample a pose](rigs.md). The animated exporter uses the product material path, a supplied camera and a light rig.

## Extension checklist

The direct Blood importer accepts `KHR_texture_transform` and `KHR_materials_unlit` in `extensionsRequired`. Use the [optional offline preparation tool](codecs.md) before import for required Draco, Meshopt and Basis Universal data. Other required extensions, including unknown names, stop import. Optional extensions rely on usable core fallback data. “JSON” below means the containing record preserves the extension as JSON for later processing. It does not enable rendering or playback of the feature.

| Extension | Import behavior |
| --- | --- |
| KHR_binary_glTF | The loader uses this legacy key for the GLB container. Blood reads GLB 2.0 JSON and BIN chunks directly. |
| KHR_texture_transform | Supported. Offset, scale, rotation and UV set override on each binding. The color map uses the glTF transform order. |
| KHR_materials_unlit | Supported. Typed material flag and unlit preview. |
| KHR_materials_clearcoat | Material JSON |
| KHR_materials_diffuse_roughness | Material JSON |
| KHR_materials_dispersion | Material JSON |
| KHR_materials_emissive_strength | Material JSON |
| KHR_materials_ior | Material JSON |
| KHR_materials_iridescence | Material JSON |
| KHR_materials_sheen | Material JSON |
| KHR_materials_specular | Material JSON |
| KHR_materials_transmission | Material JSON |
| KHR_materials_volume | Material JSON |
| KHR_materials_anisotropy | Material JSON |
| KHR_materials_pbrSpecularGlossiness | Material JSON |
| KHR_materials_variants | Root and primitive JSON |
| EXT_materials_bump | Material JSON |
| KHR_lights_punctual | Root and node JSON |
| KHR_animation_pointer | Animation JSON |
| EXT_mesh_gpu_instancing | Node JSON |
| KHR_texture_basisu | Prepare with `--basis` to embed a PNG. Direct import needs a core source image. |
| EXT_texture_webp | Texture JSON. Requires a core source image. |
| EXT_texture_avif | Texture JSON. Requires a core source image. |
| KHR_mesh_quantization | Only core attribute formats accepted |
| KHR_draco_mesh_compression | Prepare triangle geometry with `--draco`. Direct import needs ordinary attribute and index streams. |
| KHR_meshopt_compression | Prepare with `--meshopt`. Direct import needs uncompressed buffers. |
| EXT_meshopt_compression | Prepare with `--meshopt`. Direct import needs uncompressed buffers. |

## Verify an import

Run `blood test --frozen` for native validation cases and `npm run test:gltf` for the [GLTFLoader comparison](../tests/test-gltf.mjs). The reference suite checks binary, multi-file and inline models against Three.js r188, including hierarchy, world transforms, geometry, UVs, bounds, texture and material bindings. A two-joint rig exercises normalized weights and inverse bind matrices. Five negative cases check malformed files, missing resources and required extensions. Open `out/gltf-comparison/index.html` for paired previews and maximum differences, or `out/gltf-comparison/results.json` for per-file measurements. This comparison evaluates model data independently of shader output and playback.
