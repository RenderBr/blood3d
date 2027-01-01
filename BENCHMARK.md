# blood-web3d and Three.js

## WebGL2 rendering

At 256 draws, blood-web3d took **1.155 ms** from draw submission through pixel readback. Three.js took **1.400 ms**. The advantage came from submitting commands. The GPU itself spent slightly longer on the blood-web3d frame in this run.

Run `npm run benchmark:chrome` for installed Chrome or `npm run benchmark:render` for pinned Chromium. Open `out/render-report.html` to switch between devices, metrics and percentiles. The [benchmark driver](tools/benchmark-render.mjs) saves raw measurements and comparison results to `out/render-benchmark-chrome.json` and `out/render-benchmark.json`. Each run updates the selected browser's results. Check the recorded scene hash and versions if comparing runs made at different times.

### Radeon 780M · Chrome 159.0.8154.113 · Direct3D 11

Median milliseconds per frame, with blood-web3d first and Three.js 0.188.0 second in each pair. Each median pools 360 measured frames per renderer.

| Draws | Triangles | CPU submission | GPU timer | Synchronized | Synchronized p95 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 13 | 8,930 | 0.025 / 0.065 | 0.036 / 0.036 | 0.555 / 0.590 | 1.455 / 1.360 |
| 64 | 18,336 | 0.070 / 0.170 | 0.065 / 0.065 | 0.670 / 0.755 | 0.990 / 1.445 |
| 256 | 73,344 | 0.210 / 0.485 | 0.279 / 0.259 | 1.155 / 1.400 | 2.120 / 2.355 |

At 256 draws the three synchronized medians were 1.160, 1.205 and 1.115 ms for blood-web3d and 1.465, 1.465 and 1.270 ms for Three.js. GPU medians varied between 0.218 and 0.348 ms for blood-web3d and between 0.216 and 0.306 ms for Three.js. Treat small differences cautiously. Three.js also had a lower 95th percentile synchronized time for the smallest scene.

### SwiftShader · Chromium 161.0.8219.4

The pinned browser used software rasterization and did not expose valid GPU timer measurements. Its median synchronized times in milliseconds were 1.690 / 1.780, 3.290 / 3.485 and 8.920 / 9.335 for 13, 64 and 256 draws respectively.

### What the rendering benchmark measures

- Both paths use the same indexed meshes from Blood Wasm, model matrices, precomputed orbit camera frames, GLSL, materials, draw order and 640 × 480 WebGL2 settings. The first scene is the [still life](examples/still-life/scene.blood). Two grids reuse its boxes and spheres. Each object has one draw. Both paths disable antialiasing, culling and instancing.
- The [blood-web3d host](web/world.js) submits WebGL commands directly from JavaScript with cached buffers. The [Three.js reference](web/compare.js) uses WebGLRenderer, RawShaderMaterial, shared BufferGeometry and fixed world transforms, with sorting disabled. This compares these two submission paths on a static scene with a moving camera. It does not isolate the speed of the Blood language or compare every Three.js feature.
- Before timing each scene, compare RGB at three camera angles, check for nonempty images and verify draw and triangle counts. Each browser produced 27 pixel-identical image pairs across three runs. The check allows up to 0.1% of pixels to differ by more than two channel levels with mean maximum channel error at most 0.1.
- Each page load warms up for 40 frames per renderer and measures 120. The first renderer alternates on successive frames. CPU submission uses the browser clock around the draw call. The GPU column uses valid WebGL disjoint timer queries. Synchronized time includes a one-pixel readback to wait for completion. These metrics overlap and should not be added.
- Loading, compiling, scene traversal in Blood, camera calculation, UI, ID passes and display refresh are outside the measurement. Readback forces synchronization, so the results cannot predict interactive FPS.

## Spatial math

Run `npm run benchmark` after [setup](README.md). Each run writes the machine details, raw batch measurements, median, p95 and maximum numeric error to `out/benchmark.json`. A correctness failure stops the run.

## First local run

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
3. [Blood](tools/benchmark.blood) uses the library's [box bounds function](src/spatial.blood) and Blood math in a single Wasm call per update. [Three.js](tools/benchmark.mjs) uses reusable Matrix4 and Box3 instances, including multiplyMatrices and applyMatrix4. Blood computes in float32. Three.js uses JavaScript numbers internally and rounds on float32 output.
4. Compare every output value at three parent positions, including a check after timing. Reject absolute errors over 0.00001. Warm each implementation for four batches. Alternate which implementation runs first over 21 paired samples. Each sample updates 200,000 boxes in batches of the listed scene size. The percentiles describe the distribution of batch averages.
5. Separately, `npm run test:scene` uses Three.js as a reference for a three-level hierarchy, bounds and a perspective camera. It compares the complete Blood report across native and Wasm targets.

The timing isolates two spatial operations. It excludes scene construction, ID lookup, graph traversal, CLI startup, compilation, JSON, asset loading, WebGL calls and GPU work. It cannot predict application frame rate.
