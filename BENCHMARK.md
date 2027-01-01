# blood-web3d and Three.js

## Fast path

Milestone 8 adds a [fast color path](web/fast.js) for static scenes of boxes, planes and spheres. It is on by default. Compared with Three.js drawing the same batched scene, it passes the 10× target for both CPU submission and GPU time at 4,096 objects. Smaller scenes gain less.

Two runs of `npm run benchmark:chrome` on a Radeon 780M, Chrome 159.0.8154.113, Three.js r188, ANGLE Direct3D 11. Each median pools 360 frames per path. Cells show run 1 / run 2 in milliseconds. The browser clock moves in steps of 0.005 ms, so ratios of the shortest CPU times are approximate.

| Scene | Objects | CPU blood-web3d | CPU Three.js | Ratio | GPU blood-web3d | GPU Three.js | Ratio |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Still life | 13 | 0.025 / 0.025 | 0.050 / 0.055 | 2.0× / 2.2× | 0.024 / 0.024 | 0.036 / 0.036 | 1.5× / 1.5× |
| 8×8 | 64 | 0.020 / 0.025 | 0.060 / 0.090 | 3.0× / 3.6× | 0.026 / 0.027 | 0.065 / 0.068 | 2.5× / 2.5× |
| 16×16 | 256 | 0.020 / 0.025 | 0.160 / 0.210 | 8.0× / 8.4× | 0.042 / 0.044 | 0.167 / 0.170 | 4.0× / 3.8× |
| 64×64 | 4,096 | 0.035 / 0.040 | 2.320 / 3.330 | 66× / 83× | 0.148 / 0.153 | 1.685 / 2.535 | 11× / 17× |

**The choice of Three.js setup matters.** The table above uses the project's matched reference, which keeps source order and double-sided materials. The next one uses run 2 and adds one mesh per object, and a tuned version that sorts objects by shape into two or three instanced meshes with single-sided solids. An application has to do that sorting itself.

| Scene | CPU vs unbatched | CPU vs tuned | GPU vs unbatched | GPU vs tuned | Synchronized vs tuned |
| --- | ---: | ---: | ---: | ---: | ---: |
| Still life | 3.2× | 1.8× | 1.5× | 1.2× | 1.03× |
| 8×8 | 8.2× | 2.0× | 2.4× | 2.0× | 1.09× |
| 16×16 | 22× | 2.2× | 3.8× | 2.3× | 1.15× |
| 64×64 | 225× | 1.9× | 52× | 5.9× | 2.0× |

### Where 10× is out of reach

- **Small scenes on the GPU.** Filling the 640×480 canvas with one flat triangle took 0.021–0.027 ms on this GPU. Still life takes 0.024 ms, so there is almost nothing left to remove.
- **Synchronized time.** It includes a one-pixel readback. That round trip costs about 0.5 ms before any drawing, for both engines.
- **Golden Hour.** Both engines run the same shaders on the same triangles, so their GPU times match. See below.
- **Time to first pixel.** In a separate probe with four fresh pages per path, the 4,096-object grid took 68 ms, compared with 78 ms for the matched reference, 60 ms unbatched and 23 ms tuned. The fast path spends this time merging geometry once at load.

### How it works

- Boxes and planes are lit once on the CPU and merged in world space. Faces are sorted by direction and position, so a frame draws only the ones facing the camera, nearest first, in a few draw calls.
- Each sphere is an instanced cap that faces the camera. Its tessellation follows its radius in pixels, and the fragment shader computes the exact normal. On the 64×64 grid this draws 38,144 triangles instead of 1,173,504. This is a level-of-detail change, so the triangle counts no longer match the reference.
- The renderer uses the exact path for object IDs, custom surfaces, singular transforms, unusual projections, and any frame where a solid might cross the near plane. To use it everywhere, pass `{...plan, fast:false}` to `makeRenderer`, or call `draw(camera, false, true)` for one frame.
- The scene viewer uses the fast path while orbiting. Settled frames, saved PNGs and CLI captures use the exact path.

### Image differences

Every benchmark comparison passed the existing limits of 0.1% of pixels over two levels and a mean error of 0.1. `npm run test:fast` also compares the fast and exact paths over 56 views of rotated, sheared, mirrored, stretched and overlapping objects. Flat faces matched apart from rounding by one level. Sphere outlines move by a fraction of a pixel, affecting at most 0.17% of pixels in software rendering and 0.4% on the Radeon. Coplanar faces of different objects z-fight in both paths, and the pattern can change when the viewer settles.

### Flat varyings on Direct3D

WebGL takes `flat` values from the last vertex of a triangle and Direct3D from the first. ANGLE bridges the gap with a geometry shader, which slowed every shader here that uses `flat`. The shared context now asks for the first vertex through WEBGL_provoking_vertex. All flat values in this project are constant across each triangle, so images stay the same to within one level. The fix applies to **both** engines, because the slow shader was ours.

On Golden Hour the full-detail GPU median fell from 8.204 to 6.381 ms for blood-web3d and from 8.279 to 6.274 ms for Three.js. Adaptive detail fell from 4.847 to 4.264 ms and from 4.760 to 4.246 ms. These compare separate runs, so clock changes contribute. In one page with the setting switched between passes, full detail fell 29% for both engines.

## Shared renderer before the fast path

Milestone 7 changes the [WebGL2 host](web/world.js) used by ordinary compiled scenes. It draws singleton runs with uniforms, retains instancing for repeated meshes and skips back faces for opaque built-in solids when the entire batch clears the near plane. The ID pass, open meshes, mirrored transforms, clipped solids and custom surfaces retain double-sided drawing. To disable back-face culling, supply `{...plan, cullFaces:false}` to `makeRenderer`. Golden Hour uses its own animated surface, so these gains do not apply to it.

Two repetitions of `npm run benchmark:chrome` used the existing still life and grids, the same camera, identical triangle counts, and the unchanged Three.js r188 double-sided instanced reference. Each repetition includes three page loads with 40 warmups and 120 measured frames per path per load. Chrome 159.0.8154.113 ran on the Radeon 780M via ANGLE D3D11. The table reports median GPU milliseconds from timer queries. Other GPU activity affected absolute timings.

| Scene | Blood 1 | Three.js 1 | Ratio 1 | Blood 2 | Three.js 2 | Ratio 2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Still life | 0.02356 | 0.03172 | 1.35× | 0.02072 | 0.02816 | 1.36× |
| 8×8 | 0.02844 | 0.05104 | 1.79× | 0.02716 | 0.04844 | 1.78× |
| 16×16 | 0.08184 | 0.16892 | 2.06× | 0.07636 | 0.15668 | 2.05× |

On the second 16×16 run, GPU p95 was 0.10436 vs 0.20544 ms. CPU submission medians were 0.145 vs 0.365 ms and synchronized medians were 1.935 vs 2.035 ms. The 10× GPU target would require 0.01567 ms on that run. These results compare the two renderer configurations in this project. Three.js applications can also choose single-sided materials.

### Engine control

A separate run interleaved the previous renderer, the new renderer, the new renderer with `cullFaces:false` and Three.js on the same frames. The double-sided mode matched the reference pixel for pixel at the three standard check angles per scene. It isolates the savings from using direct draws for singleton runs. All values below are median milliseconds.

| Scene | GPU M6 | GPU M7 double-sided | GPU M7 | GPU Three.js | CPU submission M6 → M7 | Synchronized M6 → M7 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Still life | 0.03088 | 0.02384 | 0.02256 | 0.03056 | 0.025 → 0.050 | 1.015 → 1.180 |
| 8×8 | 0.04864 | 0.03632 | 0.02700 | 0.04868 | 0.035 → 0.060 | 1.270 → 1.205 |
| 16×16 | 0.15072 | 0.09532 | 0.07292 | 0.15092 | 0.075 → 0.115 | 1.580 → 1.635 |

The extra program changes and uniform uploads cost CPU time. The GPU savings did not consistently translate into lower synchronized times. These tests measure direct WebGL2 drawing plus one-pixel readback, so they cannot predict display frame rates.

A separate comparison across every camera position in all three tracks found identical ID images in 360 views. At worst 9 of 307,200 color pixels exceeded two channel levels, with maximum channel error 126/255 and worst frame mean maximum-channel error 0.00224/255. Back-face rejection can change the face that wins a depth tie near an edge. The existing tolerance is unchanged.

## Adaptive detail and visibility

Run `npm run benchmark:lod` with Chrome and hardware acceleration. This milestone 6 test saves the four render paths, images, GPU queries, CPU and synchronized timings, per-frame triangle and draw counts, and image differences under `out/street/lod/`. The offline report and `/benchmarks#lod` open the comparison under **Golden Hour → Adaptive detail**. Select **Both** to compare equally optimized scenes, **Neither** to compare both full-detail scenes, or **Blood only** for adaptive blood-web3d against full-detail Three.js. The viewer's **Run benchmark** uses only the two renderers at the selected setting. Choose the saved Chrome run for four paths.

### GPU results on Radeon 780M

Chrome 159.0.8154.113, Three.js r188, ANGLE Direct3D 11. All four paths draw the same camera track at 768 × 1024 with antialiasing, animated actors, shadows, lighting and film effects. Units are milliseconds per frame. The table shows the second of two runs. Each run pooled 120 measured frames per path over three rounds with 10 warmup frames per path per round. The order rotates across frames. The GPU column uses disjoint timer queries, with no estimate substituted if unavailable.

| Golden Hour | Median GPU | GPU p95 | Median CPU submission | Median synchronized |
| --- | ---: | ---: | ---: | ---: |
| blood-web3d adaptive | 4.847 | 5.482 | 0.260 | 6.695 |
| Three.js adaptive | 4.760 | 5.386 | 0.650 | 6.845 |
| blood-web3d full | 8.204 | 8.941 | 0.085 | 10.125 |
| Three.js full | 8.279 | 8.842 | 0.220 | 10.260 |

**The 10× GPU target was missed.** Adaptive blood-web3d took 41.5% less GPU time than full-detail Three.js (1.71×). The images differ. At matching adaptive quality Three.js took 1.8% less GPU time. The earlier run measured 4.797 / 4.731 ms adaptive and 8.100 / 8.060 ms full (blood-web3d / Three.js). These measurements show the effect of reducing scene work on this GPU. Neither run establishes a general GPU advantage for either engine. The rotating paths share a device and clocks may vary.

### Rendering and quality

- [Street visibility](web/street/lod.js) extracts six clipping planes from each camera. Bounds include wind motion. Vehicle bounds follow the animated chassis and allow for wheel movement. The shadow bake uses the full source geometry. Walkers and birds stay active. Nearer opaque objects precede the ground, hills, skyline and sky.
- Five projected-size tiers select indexed ranges per tree branch. The smaller tiers remove small leaves, then secondary twigs, and simplify canopy shells. Leaves and branches still respond to the same wind. Tier changes are discrete, so transitions can be visible. Both engines select the same ranges inside the timed draw. Blood uses WEBGL_multi_draw when supported and otherwise loops over the ranges. Three.js uses BufferGeometry groups.
- The median frame submitted 601,048 triangles (475,968–671,860) instead of 1,659,496. The median count was 103 ranges in one multi-draw submission, with a median of 17 objects and 42 branches outside the view. The film pass is additional. Visibility selection costs CPU time. Compiling both plans took 158.5 ms once, excluding upload and shadow baking. Extra index data was 13,069,488 bytes.
- Inter-renderer image checks at 15 times were pixel-identical at each matched detail setting in the second run. The separate initial capture differed by at most one channel level. Culling with original geometry also passed the existing tolerance, with a worst mean maximum channel difference below 0.001/255. Isolated pixel differences reached 9/255 with the changed draw order.
- Adaptive versus full detail is a separate, approximate quality check. Across the 15 views the mean absolute RGB error averaged 1.12/255, with a worst view of 1.69/255 and minimum PSNR of 30.98 dB. Up to 7.3% of pixels in a view changed by more than 10 levels in at least one channel. The engineering checks fail above 3/255 mean absolute error, above 13% such pixels or below 28 dB PSNR. These are regression thresholds, not a claim of perceptual equivalence.

## Automatic batching

Run `npm run benchmark:batches` after [setup](README.md). This runs both Chrome benchmarks. Open `out/render-report.html` or the local preview's `/benchmarks` page to change the scene, batching, metric and percentile. **Both** uses identical compiled batches for the two engines. **Neither** gives both engines one draw per object. **Blood only** compares batched blood-web3d with unbatched Three.js. At **Full** detail the live street viewer uses just the two batched renderers to keep memory down. Select the saved Chrome run to see all three comparisons.

The [compiler](web/batches.js) runs in the JavaScript WebGL2 host after Wasm scene loading. It groups consecutive copies of the same primitive into instances with per-instance matrices, colors, lighting flags and IDs. Three.js consumes the same data with InstancedBufferGeometry. For surfaces that opt into merging, the compiler concatenates compatible indexed geometry, rebases the indices and selects a safe index width. Golden Hour animates from vertex attributes and shared uniforms. The shadow bake runs on the original meshes first. Draw order is preserved. Recompile after editing static inputs.

### Milestone 5 measurements

Chrome 159.0.8154.113, Three.js r188, Radeon 780M, ANGLE Direct3D 11. The following tables show the second of two full local executions. Times are milliseconds per frame. Smaller is better.

| Golden Hour | Scene draws | CPU median | GPU median | Sync median | Sync p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| blood-web3d batched | 1 | 0.090 | 7.871 | 9.875 | 11.120 |
| Three.js batched | 1 | 0.250 | 7.740 | 10.010 | 10.835 |
| blood-web3d unbatched | 346 | 0.290 | 8.140 | 10.070 | 11.020 |
| Three.js unbatched | 346 | 2.265 | 8.208 | 10.915 | 12.015 |

The two runs gave 28.2× and 25.2× lower CPU submission time relative to unbatched Three.js. The matched batched ratios were 2.93× and 2.78×. In that matched comparison the synchronized medians differed by just 0.6% and 1.3%. Three.js had the lower GPU median in both runs. The second run took 32.0 ms to compile the street draw list once. Its merged vertex and index arrays occupy 129,991,072 bytes (124 MiB), temporarily coexisting with the input meshes. This excludes the shadow bake, GPU uploads and driver memory.

| Scene | Draws before → after | Batched CPU (Blood / Three) | Unbatched CPU (Blood / Three) | Batched sync (Blood / Three) |
| --- | ---: | ---: | ---: | ---: |
| Still life | 13 → 7 | 0.020 / 0.075 | 0.035 / 0.100 | 0.710 / 0.770 |
| 8 × 8 | 64 → 16 | 0.025 / 0.090 | 0.070 / 0.180 | 0.770 / 0.855 |
| 16 × 16 | 256 → 64 | 0.060 / 0.265 | 0.175 / 0.470 | 1.215 / 1.425 |

Instancing reduced CPU work but increased GPU time on these primitives. On the 16 × 16 grid the blood-web3d GPU median rose from 0.165 to 0.272 ms. On the still life, synchronized time changed from 0.705 to 0.710 ms. A lower draw count alone does not guarantee a faster frame.

The CLI rotates all four paths on each precomputed frame. Each path gets the same warmup count, camera, resolution, triangle count and animation. Before timing, each path is compared to batched blood-web3d. The second run passed 81 RGB and 81 exact object-ID comparisons for the primitives and 15 RGB comparisons across five animated street views. All timed-run checks were pixel-identical. A separate initial street still differed by at most one RGB level in the first execution. Compilation and verification stay outside the timed loop. Driver behavior, browser clock precision and GPU clocks can affect the ratios. These measure renderer submission and synchronized completion, not application FPS or Blood language throughput.

## Golden hour street

The Golden Hour viewer at `/street` reconstructs a steep, tree-lined street from a single portrait photograph. The camera looks over the double yellow lines toward a crossing car, successive hills and the distant skyline. All of it is generated from geometry and shaders. The photograph is not part of either render. Distances, grades, materials and lighting are visual estimates.

After [setup](README.md), run these commands from the project root.

| Command | Output |
| --- | --- |
| `npm run benchmark:street` | Render all four paths in installed Chrome, check parity and save timings in `out/street/benchmark.json` |
| `npm run preview` | Open **Golden Hour** in the site header. `npm run preview:street` starts the same site with a direct link to `/street`. |
| `node tools/street.mjs --large --capture` | Capture 1536 × 2048 PNGs of the same view in `out/street/large/` |
| `npm run test:street` | Use pinned Playwright Chromium for a short smoke test, even when only software rendering is available |

Use **Run benchmark** then **View charts** to compare this tab’s measurement with saved runs at `/benchmarks#street`. The benchmark page lists each workload separately because the animation uses 40 frames per round at 768 × 1024 and the grids use 120 at 640 × 480.

The viewer starts a 96-second loop automatically at adaptive detail. Change **Detail** to **Full** for the original batched geometry, or open `/street?detail=full`. Switching reloads the scene at the current timestamp. Select **Cinema** for a clean view. Press Escape to return. You can also append `?cinema`, `?cinema&engine=three` or `?pause` to `/street`.

`node tools/street-film.mjs` exports a 900 × 1200 H.264 movie at 30 fps with FFmpeg and installed Chrome. Supply `--three` to export the Three.js version. The exporter uses fixed timestamps, independent of the live browser frame rate. Run `node tools/test-street-motion.mjs` to check the trajectory loop and clearance between moving cars at film cadence.

The default view is 768 × 1024. The viewer displays the last local Chrome measurements when available. Press **Run benchmark** to replace the displayed values for this session. A GPU timer requires browser support. On SwiftShader the full run can take several minutes.

### Workload

- The [Blood scene](bench/street/scene.blood) supplies the camera, sunlight, grade control points and object positions through WebAssembly. Its markers are inputs to the dedicated street viewer. The generic scene CLI can inspect them but does not expand them into the detailed street.
- The browser builds [indexed geometry](web/street/city.js) once, including 161 vehicles, 56 trees, 86 buildings, eight walkers, a flock of birds, the road, trolley wires and a distant skyline. A deterministic seed controls the variation. Both renderers use these same buffers, the [same shaders](web/street/surface.js), a shared 2048 × 3072 static shadow map and a [film pass](web/street/film.js).
- The experimental blood-web3d path uses its WebGL2 renderer with an extended vertex layout and 32-bit index support. The Three.js path uses WebGLRenderer, BufferGeometry and RawShaderMaterial. These additions are local development work after v0.1.0.
- At full detail each path draws 1,659,496 scene triangles in one batched call or 346 unbatched calls plus one full-screen triangle for the lens effect. The [timeline](web/street/motion.js) drives the camera, eleven moving vehicles, the pedestrians and the changing light. Both engines use the [same vertex animation](web/street/animation.js) for wheel motion, gait, foliage and wings. Moving vehicles cast approximate contact shadows and headlight pools. Sky and facade illumination transition to dusk and back. The static shadow map retains the original sun direction. No instancing, frustum culling, UI compositing, scene generation, shadow baking or camera calculation is timed. The full-screen copy, mipmaps and film pass are timed on both sides.
- The driver compares five timestamps before timing, checks image contrast and draw counts, then rotates the first renderer. Each of three rounds discards 10 warm-up frames and measures 40 frames per engine sampled across the same 96 seconds. Raw samples, per-round medians, browser and hardware details, Wasm digest and image errors are saved. CPU, GPU and synchronized times overlap. Synchronization includes a one-pixel readback. These figures do not predict display FPS.

### Historical street baseline before milestone 5 · Radeon 780M · Chrome 159.0.8154.113 · Three.js 0.188.0

| Milliseconds per frame | blood-web3d | Three.js |
| --- | ---: | ---: |
| CPU submission median | 0.535 | 1.580 |
| GPU median | 8.488 | 8.429 |
| Synchronized median | 10.410 | 10.940 |
| Synchronized p95 | 13.305 | 14.065 |

All five comparison times matched exactly in this run. The separately captured high-resolution stills differed by at most one channel level out of 255. The lower submission overhead carried through to a 4.8% lower synchronized median. The GPU median was slightly lower for Three.js. This comparison is limited to rendering one animated street with common shaders.

## WebGL2 rendering

In the original unbatched benchmark at 256 draws, blood-web3d took **1.155 ms** from draw submission through pixel readback. Three.js took **1.400 ms**. The advantage came from submitting commands. The GPU itself spent slightly longer on the blood-web3d frame in this run.

Run `npm run benchmark:chrome` for installed Chrome or `npm run benchmark:render` for pinned Chromium. Open `out/render-report.html` to switch between devices, metrics and percentiles. The [benchmark driver](tools/benchmark-render.mjs) saves raw measurements and comparison results to `out/render-benchmark-chrome.json` and `out/render-benchmark.json`. Each run updates the selected browser's results. Check the recorded scene hash and versions if comparing runs made at different times.

### Historical unbatched baseline · Radeon 780M · Chrome 159.0.8154.113 · Direct3D 11

Median milliseconds per frame, with blood-web3d first and Three.js 0.188.0 second in each pair. Each median pools 360 measured frames per renderer.

| Draws | Triangles | CPU submission | GPU timer | Synchronized | Synchronized p95 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 13 | 8,930 | 0.025 / 0.065 | 0.036 / 0.036 | 0.555 / 0.590 | 1.455 / 1.360 |
| 64 | 18,336 | 0.070 / 0.170 | 0.065 / 0.065 | 0.670 / 0.755 | 0.990 / 1.445 |
| 256 | 73,344 | 0.210 / 0.485 | 0.279 / 0.259 | 1.155 / 1.400 | 2.120 / 2.355 |

At 256 draws the three synchronized medians were 1.160, 1.205 and 1.115 ms for blood-web3d and 1.465, 1.465 and 1.270 ms for Three.js. GPU medians varied between 0.218 and 0.348 ms for blood-web3d and between 0.216 and 0.306 ms for Three.js. Treat small differences cautiously. Three.js also had a lower 95th percentile synchronized time for the smallest scene.

### Historical unbatched baseline · SwiftShader · Chromium 161.0.8219.4

The pinned browser used software rasterization and did not expose valid GPU timer measurements. Its median synchronized times in milliseconds were 1.690 / 1.780, 3.290 / 3.485 and 8.920 / 9.335 for 13, 64 and 256 draws respectively.

### What the rendering benchmark measures

- Both paths use the same indexed meshes from Blood Wasm, model matrices, precomputed orbit camera frames, GLSL, materials, draw order and 640 × 480 WebGL2 settings. The first scene is the [still life](examples/still-life/scene.blood). Two grids reuse its boxes and spheres. The unbatched baseline issues one draw per object. The batched paths group adjacent shapes. Antialiasing is off. Runs before milestone 7 used double-sided rasterization throughout. See the [current culling rules](#shared-renderer).
- The [blood-web3d host](web/world.js) submits WebGL commands directly from JavaScript with cached buffers. The [Three.js reference](web/compare.js) uses WebGLRenderer, RawShaderMaterial, shared BufferGeometry and fixed world transforms, with sorting disabled. This compares these two submission paths on a static scene with a moving camera. It does not isolate the speed of the Blood language or compare every Three.js feature.
- Before timing each scene, compare RGB at three camera angles, check for nonempty images and verify draw and triangle counts. The original two-path benchmark produced 27 image pairs across three runs. Milestone 5 also compares IDs and both unbatched paths. The check allows up to 0.1% of pixels to differ by more than two channel levels with mean maximum channel error at most 0.1.
- Each page load warms up for 40 frames per renderer and measures 120. The first renderer rotates on successive frames. CPU submission uses the browser clock around the draw call. The GPU column uses valid WebGL disjoint timer queries. Synchronized time includes a one-pixel readback to wait for completion. These metrics overlap and should not be added.
- Loading, compiling, scene traversal in Blood, camera calculation, UI, ID passes and display refresh are outside the measurement. Readback forces synchronization, so the results cannot predict interactive FPS.

## Spatial math

Run `npm run benchmark` after [setup](README.md). Each run writes the machine details, raw batch measurements, median, p95 and maximum numeric error to `out/benchmark.json`. A correctness failure stops the run.

## SIMD kernel

Milestone 8 moves this workload to `update_boxes` in [spatial.blood](src/spatial.blood). It uses four-lane SIMD and computes each bound from the absolute matrix columns instead of eight corners. `box_bounds` uses the same formula, so scene resolution benefits too. The Three.js side is unchanged.

| Boxes | Blood Wasm median | Three.js median | Ratio | Blood before |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 0.00135 | 0.02186 | 16× | 0.01331 |
| 1,000 | 0.01334 | 0.23329 | 17× | 0.12609 |
| 10,000 | 0.14943 | 2.68628 | 18× | 1.29306 |

Milliseconds per update of all boxes, on the same machine and day. The largest error stayed at 0.000000954.

## First local run, before SIMD

Time in milliseconds for one update of **all** boxes. Lower is better. The ratio divides the Three.js median by the Blood median.

| Boxes | Blood Wasm median | Three.js median | Blood p95 | Three.js p95 | Ratio |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 0.00866 | 0.01499 | 0.01646 | 0.02673 | 1.73× |
| 1,000 | 0.08953 | 0.16581 | 0.11489 | 0.17999 | 1.85× |
| 10,000 | 0.90877 | 1.71400 | 1.11551 | 1.87396 | 1.89× |

Windows, Ryzen 7 7840HS, Node 24.1.0, Blood 0.0.30 release Wasm and Three.js 0.188.0. The largest absolute difference observed was 0.000000954. Timings vary with power settings, CPU load and JIT warmup.

## What the numbers cover

1. Precompute deterministic local matrices for rotated, translated and nonuniformly scaled unit boxes. Give both implementations identical packed float32 data and preallocated output buffers.
2. Change a shared parent's X translation on each update. Read each local matrix, multiply parent by local, transform the unit box to a world-axis-aligned bounding box, and write 16 matrix entries and six bounds values.
3. [Blood](tools/benchmark.blood) uses the library's [batched box update](src/spatial.blood) in a single Wasm call per update. [Three.js](tools/benchmark.mjs) uses reusable Matrix4 and Box3 instances, including multiplyMatrices and applyMatrix4. Blood computes in float32. Three.js uses JavaScript numbers internally and rounds on float32 output.
4. Compare every output value at three parent positions, including a check after timing. Reject absolute errors over 0.00001. Warm each implementation for four batches. Alternate which implementation runs first over 21 paired samples. Each sample updates 200,000 boxes in batches of the listed scene size. The percentiles describe the distribution of batch averages.
5. Separately, `npm run test:scene` uses Three.js as a reference for a three-level hierarchy, bounds and a perspective camera. It compares the complete Blood report across native and Wasm targets.

The timing isolates two spatial operations. It excludes scene construction, ID lookup, graph traversal, CLI startup, compilation, JSON, asset loading, WebGL calls and GPU work. It cannot predict application frame rate.
