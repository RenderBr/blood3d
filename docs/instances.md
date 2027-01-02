# Instancing and level of detail

Use an [InstancePlan](../src/browser_instances.blood) to draw many copies of one or more assets. Each copy has a stable nonzero RGB24 code, a column-major transform, linear RGB tint and visibility. The same code identifies every part of the copy at every level of detail.

Try the [camera carousel](../examples/browser/instances/main.blood) with `./examples/browser/build-example.ps1 instances`. Open `out/instances/gallery/scene.html` offline. Click a camera to see its ID and current level, drag to orbit, and toggle **Adaptive LOD**. The smaller cameras lose their dials and illuminated rims beyond 15 meters. The default exact mode keeps every part.

## Import an asset in Blood

This application uses the [sample camera](../examples/browser/gltf/assets/camera.glb) and the [development checkout](guide.md#setup). Save the GLB beside the application and run `blood run --frozen`. The generated HTML includes the geometry, textures, camera controls and renderer.

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let model = blood3d.import_gltf("camera.glb",std.sys.Fs.read("camera.glb")?)?
    let (plan,assets) = blood3d.gltf_instances(move model,[
        blood3d.MeshInstance { code: 21 },
        blood3d.MeshInstance { code: 22, color: [0.58,0.79,1.0] }
    ])?
    plan.instances[0].model[12] = -1.7
    plan.instances[1].model[12] = 1.7
    let camera = blood3d.Camera {}
    camera.eye.z = 8.0
    camera.target.y = 0.0
    let page = blood3d.instance_package(plan,camera,blood3d.Lighting {},move assets)?
    std.sys.write_text("scene.html",page.html)?
}
```

- **Geometry.** For procedural or custom assets, populate `InstancePlan.geometry` directly with validated [Geometry](mesh.md) records. Each `MeshInstance.family` indexes an `InstanceFamily`. A family has one or more `InstanceLevel` records. Each level contains [PassDraw](passes.md) parts with geometry references, local models and draw state. The renderer multiplies the copy transform by each local model. A part still needs a valid pass code, but the ID pass uses the copy's code.
- **Detail.** Start the first level at `distance: 0.0`, then use strictly increasing distances in meters from eye to instance origin. With `adaptive: true`, a level with threshold 20 and `hysteresis: 0.1` activates at 20 and stays active until distance falls below 18. Valid hysteresis is in [0, 1). Disabling adaptive mode resets the level to zero. A nonzero `orbit_speed` starts the standalone page orbiting in radians per second.
- **Culling.** The default `cull: true` tests world-space bounds of each selected part against all six camera planes. Bounds include a rounding margin and support nonuniform scales, reflections and interleaved, normalized positions. Set `cull: false` and `adaptive: false` for the full-detail oracle. Explicitly hidden copies stay hidden.
- **Batching.** One prototype part shares its draw state across copies. Opaque parts follow authored order within a draw order. Blended parts sort back to front by transformed bounds center, with stable instance and part order for ties. Only adjacent copies of the same part with compatible winding can share a draw. Interleaved transparent materials split a batch. As with any center sort, intersecting transparent triangles can need a different technique.
- **Limits.** This path supports the static glTF base-color preview, alpha modes, vertex colors, directional lighting, color and normal maps. It excludes nested instancing, stencil, custom shaders, shadow passes, physical materials and skin or morph playback. Use the dedicated renderers for those features. The implementation keeps separate GPU buffers for each part and level, including a repeated mesh with different local transforms. It does not merge unrelated meshes into one index pool.

## Edit a running scene

In a standalone instance page, `window.blood3dInstances.get(code)` returns a copy of the current record, or `null` for an unknown code. The record includes the level selected on the last visible draw. Submit edits with `update`, which also schedules a redraw.

```js
const scene = window.blood3dInstances
const {model} = scene.get(22)
model[13] += 0.25
scene.update(22, {model, color:[0.9,0.8,0.55]})
scene.update(21, {visible:false})
```

The [WebGL2 module](../web/instances.js) also exposes `makeInstanceRenderer(canvas, plan, {lighting, loaded})` for a host that owns a canvas. Supply the same plan data and a loaded asset map for image-backed Blood texture descriptors. Call `draw({view,projection}, ids)` after edits. The camera matrices are column-major. `pick(camera,x,y)` renders IDs and reads one drawing-buffer pixel from the top left. Redraw color afterward. Toggle `renderer.cull` or `renderer.adaptive` before the next draw. Call `dispose()` when done.

Only changed or relocated records upload. One record is 88 bytes per part. A pass uploads one contiguous span per changed part, including any unchanged records between its first and last edits. `stats.uploadBytes` reports that transfer. `visible` and `culled` count parts, `reduced` counts visible-flagged instances assigned a lower-detail level before clipping. `bytes` covers allocated GPU vertex, index and instance buffers across levels. Textures, framebuffers, driver overhead and JavaScript storage are excluded.

## Verification and measurements

Run `npm run test:instances` for the package export, picking, compacted-slot edits, state separation, transparent sorting, hysteresis and resource disposal. All 84 color and ID checks matched the unculled full-detail oracle byte for byte in Chromium. The fixture crosses each frustum plane with a tilted, mirrored mesh.

Run `npm run benchmark:instances` with installed Chrome for the [matched benchmark](../bench/benchmark-instances.mjs). It writes samples to `out/instance-tests/benchmark.json`. The [recorded samples](../web/instances-recorded.json) include the comparisons and frame timings. Each workload compares the same matrices, RGB values, lights and camera sequence against Three.js r188 `InstancedMesh` with equivalent diffuse shading. The imported workload repeats the camera GLB's seven draw parts without textures. The street is a separate traffic fixture with 128 moving two-part vehicles, buildings and road markings. The Three.js path uses group bounding spheres on static batches and streams the dynamic batches spanning the road. Blood3D also culls individual parts. At frames 0, 45 and 89, both color and ID images matched exactly across engines and against Blood3D without culling.

One local run used a Ryzen 7 7840HS, Radeon 780M, Windows, Chrome 159.0.8154.113 and ANGLE D3D11. The two engines alternated submission order over 24 warmups and 90 measured frames at 640 × 480. CPU includes applying edits and submitting the frame. Synchronized time includes a one-pixel readback and excludes screen presentation. GPU timing uses WebGL timer queries. A missing extension, disjoint event or incomplete query set yields `null`, displayed as unavailable. Draws and triangles refer to the final frame. All times are milliseconds.

| Workload | Engine | Draws | Triangles | Buffer bytes | CPU median | GPU median | Sync median | Sync p95 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 192 imported cameras | Blood3D | 7 | 298,016 | 300,576 | 0.5 | 0.478 | 2.9 | 4.7 |
| | Three.js | 7 | 414,720 | 184,416 | 0.2 | 0.738 | 2.4 | 4.4 |
| 4,096 boxes | Blood3D | 1 | 33,408 | 361,096 | 1.0 | 0.279 | 3.4 | 6.4 |
| | Three.js | 1 | 49,152 | 361,096 | 0.1 | 0.154 | 1.7 | 4.2 |
| Moving street | Blood3D | 3 | 3,024 | 40,400 | 0.6 | 0.197 | 2.7 | 4.5 |
| | Three.js | 3 | 5,244 | 40,400 | 0.3 | 0.081 | 1.8 | 4.4 |

Blood3D saved GPU time on the imported geometry. Per-part visibility and stream compaction cost more than they saved on the smaller meshes. Three.js had lower CPU and synchronized medians in all three workloads. Other integration checks were running on the CPU. Repeat on an idle machine before drawing conclusions about small differences.

**Adaptive quality** was timed separately. Dropping the camera's three smaller parts at 26 m with 10% hysteresis gave 11 draws, 245,024 triangles, 300,576 buffer bytes, 0.6 ms CPU, 0.435 ms GPU, 2.5 ms synchronized median and 4.4 ms synchronized p95. Across three comparison poses, mean absolute RGB error against exact rendering ranged from 0.35 to 0.74 on a 0–255 scale. Between 0.59% and 1.24% of pixels changed by over 10 in a channel. Level history affects these results.
