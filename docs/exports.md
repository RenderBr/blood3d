# Save a scene or export a model

From a checkout with [Blood 0.0.30 and Node 20 or newer](guide.md#setup), choose a new directory for each output. These commands compile a small scene, save its resolved state, then create a portable GLB from that snapshot.

```powershell
node tools/exports.mjs tests/fixtures/exports out/rack archive
node tools/exports.mjs out/rack/scene.json out/rack-glb glb
node tools/exports.mjs out/rack/scene.json out/rack-files external
node tools/exports.mjs out/rack/scene.json out/rack-print stl --geometry-only
```

Each command returns a JSON object with `format`, `files` and `warnings`. A scene directory must contain a trusted `scene.blood` with a `scene()` entry point. The command runs that code locally. Archive input needs only Node. The tool uses built-in Node modules and writes fixed filenames. It refuses existing output directories. The parent directory must exist.

| Format | Output | What travels |
| --- | --- | --- |
| `archive` | `scene.json` | Versioned Blood data for reimport |
| `glb` | `scene.glb` | Binary glTF 2.0 in one file |
| `gltf` | `scene.gltf` | JSON with a base64 data URI |
| `external` | `scene.gltf` and `scene.bin` | JSON and a separate binary buffer, including image bytes |
| `obj`, `ply`, `stl`, `usdz` | `scene.<format>` | World-space triangles with `--geometry-only` |

## Use the native Blood API

The host-free library serializes both resolved scenes and [imported models](gltf.md). A model archive keeps geometry, image bytes, texture bindings, animation streams and indexed references. You can edit the model and reuse it after reopening. The application supplies storage.

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let model = blood3d.import_gltf("camera.glb",std.sys.Fs.read("camera.glb")?)?
    model.nodes[0].local[12] += 0.25
    let archive = blood3d.archive_model(move model)?
    let text = std.json.encode(archive)
    std.sys.write_text("camera.json",text)?
    let copy = blood3d.read_archive(text)?
    if copy.model is .Some(restored) {
        let html = blood3d.gltf_html(restored.clone(),blood3d.Camera {},blood3d.Lighting {})?
        std.sys.write_text("camera.html",html)?
    }
}
```

Pass `camera.json` to the command above to export the edited model. For an authored scene use `blood3d.archive_scene(scene())?` instead of `archive_model`. To capture a particular point in a procedural timeline, call `archive_scene(scene_at(1.5))?` in your application.

The JSON envelope uses `format = "blood3d.scene"` and `schema_version = 1`. It contains either a `report` plus shared primitive `meshes`, or a `model`. Read the corresponding field on `SceneArchive` after `read_archive`. A report retains the resolved camera, light, object IDs, parents, bounds and transforms. Source code, placement rules and live timelines stay in the source project. Imported models retain their original indexed arrays, including shared resources and clips. Reading checks versions and references and refreshes model world matrices. The native archive is intended for trusted project data. It can be large because decoded attribute streams and encoded image bytes are represented as JSON arrays.

## Format coverage and losses

| Three.js r188 exporter | Blood3D coverage |
| --- | --- |
| GLTFExporter | GLB, embedded and external glTF. Indexed and unindexed triangles, normals, UV sets, vertex colors, tangents, shared meshes and materials, PNG/JPEG, samplers, PBR, unlit, texture transforms, cameras, punctual lights, morphs, skins and imported clips. |
| OBJExporter | ASCII vertices and triangle faces. No MTL, line or point output. |
| PLYExporter | ASCII positions and face indices. No binary or custom fields. |
| STLExporter | Binary facets with recomputed normals. Coordinates remain in meters. STL carries no unit tag. |
| USDZExporter | Single uncompressed, aligned USDA layer containing a triangle mesh. No material network or AR metadata. |
| DRACOExporter | Pending geometry compression and decoder round-trip checks. |
| EXRExporter | Pending HDR pixels, compression modes and independent image reads. |
| KTX2Exporter | Pending texture levels, color metadata and decoder round trips. |

For primitive scenes the exporter uses Blood's own unit meshes. Dimensions are baked into vertices. Identical material parameters share a material. Colors convert from display RGB to linear glTF factors. Diffuse shading uses a rough, nonmetallic material. Ambient intensity and background survive as scene extras. The sun uses `KHR_lights_punctual`. Node names and `extras.blood3dId` preserve primitive IDs. Importing glTF assigns standard indexed IDs such as `node-0`.

For imported assets the exporter rebuilds primitives from current geometry and repacks the accessors needed by animation, skins and morphs. It uses the authored rest TRS for animated transform channels and local matrices elsewhere. Preserve the rest pose when editing animated nodes. Unsupported extensions on model, node, primitive, texture or material records fail export. The importer determines what survives from the original file. Arbitrary source metadata, original byte layout, source URIs and extension-specific payloads have no round-trip guarantee. Bake instancing, grouped draws and partial draw ranges before exporting.

The four geometry-only formats flatten the active scene and omit hierarchy, cameras, lights, clips, materials, textures and original vertex attributes. Bake skinned meshes and morph targets first. Use glTF to keep deformation and animation.

## Verify interoperability

`npm run test:exports` runs frozen Blood applications and checks nine glTF outputs with the Khronos validator. It reads the files independently with Three.js r188 and compares bounds, transforms, material parameters, texture bindings and clip tracks. Additional checks cover the four geometry readers, omitted resources, unsupported features and overwrite protection. Append `-- --chrome` to use installed Chrome. Production export code has no dependency on Three.js.
