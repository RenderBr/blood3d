# blood-web3d and Three.js

See [instanced rendering](instances.md#verification-and-measurements) for Three.js r188 comparisons using imported models, repeated boxes and moving traffic. The [recorded samples](../web/instances-recorded.json) include timings, buffer sizes and image checks.

## Trade Winds beach

Open **Trade Winds** from the gallery or the benchmark suite and choose **Run benchmark**. From a checkout, run `npm run benchmark:beach` with Chrome installed. The CLI saves color captures and raw measurements under `out/beach/`. Use `node bench/benchmark-beach.mjs --quick` for an eight-frame smoke test.

The [Blood scene](../bench/beach/scene.blood) sets the camera, sunlight and grove anchors. A [procedural mesh](../web/beach/mesh.js) supplies the shoreline, palms, exposed roots and birds. Both WebGL2 engines render the same 660,204 triangles with the same [shaders](../web/beach/surface.js), antialiasing and [textures](../bench/beach/textures.md). The height field combines a 90-second tide with shorter wind waves. The waterline moves as the water height crosses the sand elevation. This is a visual simulation. The sky uses a panoramic texture and palm shadows use a projected mask with wind displacement.

| Time in ms | blood3d | Three.js r188 |
| --- | ---: | ---: |
| CPU submission median | 0.025 | 0.110 |
| GPU median | 2.729 | 2.866 |
| Synchronized median | 3.600 | 3.835 |
| Synchronized p95 | 3.905 | 4.740 |

One paired run on Windows, Radeon 780M, ANGLE Direct3D 11, Chrome 159.0.8154.113. Each path drew 16 warmups and 60 timed frames at 1280 × 720 with alternating submission order. Frames sample the entire cycle. Four full-image comparisons at 0, 22.5, 45 and 67.5 seconds differed by at most one channel level out of 255. Timing excludes scene construction, asset loading and camera generation. Synchronized time includes a blocking one-pixel readback. The small GPU difference needs repeated measurements on other machines.

## Dense transform updates

In a tracked dynamic renderer, adjacent matrix edits now extend a range without writing or clearing a bitset. The first gap initializes the sparse tracker. Float32 inputs are read once and checked before publication, including when source and destination overlap. The player and scene-report paths also validate columns together.

These are the median results of **five direct runs** of `npm run benchmark:live` on the same machine as Trade Winds. Each run used three rounds of 16 warmups and 60 measured frames per engine at 640 × 480. Values are **blood3d / Three.js r188** in milliseconds. The six input sequences and Three.js implementation were unchanged.

| Workload | CPU submission | GPU | Synchronized | Sync p95 |
| --- | ---: | ---: | ---: | ---: |
| 16 moving boxes | 0.015 / 0.045 | 0.0204 / 0.0209 | 0.465 / 0.500 | 0.560 / 0.625 |
| 256 alternating boxes/planes | 0.020 / 0.055 | 0.0274 / 0.0253 | 0.485 / 0.505 | 0.575 / 0.665 |
| 256 alternating boxes/spheres | 0.020 / 0.040 | 0.2190 / 0.2671 | 0.690 / 0.760 | 0.815 / 0.925 |
| 4096 moving boxes | 0.120 / 0.135 | 0.0923 / 0.0925 | 0.660 / 0.670 | 0.825 / 0.935 |
| 4096 boxes, one edit | 0.015 / 0.035 | 0.0933 / 0.0936 | 0.580 / 0.595 | 0.760 / 0.755 |
| 4096 boxes, camera only | 0.010 / 0.030 | 0.0932 / 0.0934 | 0.575 / 0.585 | 0.690 / 0.780 |

Blood3D led the direct comparison in median submission and synchronized time for all six workloads. The dense lead is small. Four synchronized medians favored blood3d and one tied to 0.005 ms precision. In three additional runs including the previous renderer, all paths interleaved, the 4,096-object submission median fell from 0.280 to 0.165 ms (41% lower) and synchronized time fell from 0.925 to 0.785 ms. Three.js measured 0.160 and 0.770 ms in those runs. Both Blood builds used tracked `setMatrix` updates in this test. The ordinary `--before` option below targets older, untracked builds. All 396 color and ID comparisons across these eight runs matched exactly. GPU time on the dense scene was effectively tied.

## Earlier live transforms and Three.js r188

Repeated pairs of built-in shapes now share one instanced draw without changing object order. Tracked renderers upload only changed matrix ranges. Newly generated interactive pages also apply simulation updates and submit the frame in the same browser callback, avoiding an extra animation callback. The timing loop below measures rendering and transform writes separately from browser scheduling.

Each cell lists **previous blood3d / updated blood3d / Three.js** in milliseconds. Lower is better. The previous renderer is a snapshot of the working tree immediately before these changes, including dynamic batching for adjacent objects of one shape.

| Scene | CPU submission | GPU | Synchronized | Sync p95 |
| --- | ---: | ---: | ---: | ---: |
| 16 moving boxes | 0.035 / 0.040 / 0.115 | 0.0096 / 0.0094 / 0.0097 | 0.715 / 0.775 / 0.905 | 5.165 / 5.115 / 5.280 |
| 256 alternating boxes/planes | 0.280 / 0.085 / 0.150 | 0.6636 / 0.0111 / 0.0105 | 5.575 / 0.900 / 1.065 | 6.460 / 5.700 / 5.705 |
| 256 alternating boxes/spheres | 0.330 / 0.065 / 0.140 | 0.7856 / 0.0918 / 0.1102 | 5.690 / 1.025 / 4.155 | 7.165 / 5.755 / 5.730 |
| 4096 moving boxes | 0.520 / 0.470 / 0.300 | 0.0518 / 0.0514 / 0.0516 | 4.635 / 4.585 / 1.960 | 6.155 / 6.225 / 5.735 |
| 4096 boxes, one edit | 0.165 / 0.030 / 0.090 | 0.0371 / 0.0368 / 0.0368 | 1.295 / 0.785 / 0.860 | 5.290 / 4.785 / 4.960 |
| 4096 boxes, camera only | 0.145 / 0.020 / 0.065 | 0.0386 / 0.0388 / 0.0384 | 1.105 / 0.740 / 0.825 | 4.940 / 5.030 / 4.940 |

The mixed cases fell from 256 draws to one. Three.js used two, grouping by shape even when objects alternated. All other cases used one draw on each path. For boxes and spheres, GPU time was 0.0918 ms in blood3d versus 0.1102 ms in Three.js, a 17% reduction. For boxes and planes, Three.js used slightly less GPU time. Three.js also submitted 4,096 moving boxes faster, while blood3d was faster to submit a single edit or a camera-only change. At 16 boxes the synchronized median increased slightly from the previous build and the p95 improvement was small.

Synchronized timing includes a blocking one-pixel readback. It varied considerably. For example, the three medians for 4,096 moving boxes were 4.935, 1.100 and 4.585 ms in blood3d, and 1.960, 0.960 and 4.260 ms in Three.js. GPU times for those two paths were almost identical. Avoid extrapolating ratios of synchronized medians to game frame rates.

### Reproduce the live comparison

Run `npm run benchmark:live` in a checkout with Chrome installed. To include an older dynamic renderer, use `node bench/benchmark-live.mjs --before=path/to/previous/web`. Each command writes samples to `out/live-benchmark.json`. The optional baseline must support `dynamic: true`. The [benchmark](../bench/benchmark-live.mjs) compares the same full meshes, transforms, colors, lighting, projection and camera in WebGL2 at 640 × 480. Three.js uses instanced geometry with separate dynamic matrices and static materials. Poses are generated outside timing. Both paths apply the edits inside timing. Three.js can regroup these fixtures because they avoid equal-depth ties. Separate renderer tests cover ties, sparse and dense writes, camera movement and context loss.

Windows, Radeon 780M, ANGLE Direct3D 11, Chrome 159.0.8154.113. Each series rotates the starting path across three rounds of 16 warmups and 60 timed frames. Each table value is the median of three series' pooled statistics. All 216 RGBA checks passed exactly across six workloads, three poses, color and ID passes, two references and three series. No image tolerance was used.

### Direct two-engine run

A separate run of `npm run benchmark:live` after the full test suite compared only **blood3d / Three.js**. Values are median milliseconds over 180 measured frames per scene and engine. All 36 color and ID comparisons matched exactly. The same five scenes favored blood3d in synchronized time, but the size of the difference varied considerably from the three-way runs above.

| Scene | CPU submission | GPU | Synchronized |
| --- | ---: | ---: | ---: |
| 16 moving boxes | 0.030 / 0.080 | 0.0102 / 0.0105 | 0.505 / 0.645 |
| 256 alternating boxes/planes | 0.050 / 0.110 | 0.0141 / 0.0133 | 0.560 / 0.765 |
| 256 alternating boxes/spheres | 0.055 / 0.085 | 0.0811 / 0.0987 | 0.655 / 0.830 |
| 4096 moving boxes | 0.285 / 0.210 | 0.0420 / 0.0423 | 1.275 / 0.990 |
| 4096 boxes, one edit | 0.020 / 0.065 | 0.0385 / 0.0384 | 0.580 / 0.660 |
| 4096 boxes, camera only | 0.010 / 0.030 | 0.0928 / 0.0932 | 0.600 / 0.615 |

### Golden Hour and depth processing

The depth pass now stores a starting offset and a bit mask for each 32 source triangles. The lookup fell from 6,637,988 to 414,880 bytes at full detail and from 10,994,484 to 687,160 bytes at adaptive detail. Both reductions are about 93.75% of that CPU table. The depth index sequences were byte-identical. The GPU still receives the same geometry and shader work. A more aggressive alternative rejected small projected triangles but increased overdraw and was discarded.

The following are median GPU milliseconds. Each row shows a separate pair of browser runs, each with its own Three.js measurement.

| Detail and series | Previous blood3d | Three.js alongside previous | Updated blood3d | Three.js alongside updated |
| --- | ---: | ---: | ---: | ---: |
| Full 1 | 3.979 | 5.420 | 3.828 | 5.219 |
| Full 2 | 19.025 | 16.888 | 18.118 | 16.375 |
| Adaptive 1 | 3.189 | 3.732 | 3.481 | 4.221 |
| Adaptive 2 | 13.526 | 19.580 | 16.040 | 18.693 |

The street benchmark uses 768 × 1024, three rounds of 40 frames per path after 10 warmups, five full-detail image comparisons and fifteen adaptive comparisons per run. The maximum RGB channel difference against Three.js was 1/255 for both versions. Series 1 ran the old build first. Series 2 reversed the order and overlapped integration tests. Both engines slowed down substantially in series 2. The measurements establish a memory reduction, with no consistent GPU speedup from compaction. Run `npm run benchmark:street` and `npm run benchmark:lod` to repeat the current renderer comparisons.

### Standalone animation

In a controlled 60 Hz replay of the motion example, the earlier standalone export submitted the previous simulation tick at each of 30 refreshes. The updated export submitted the current tick at all 30 refreshes, including 15 with orbit enabled. This checks when WebGL receives the scene, not when the screen displays it. The [interactive test](../tests/test-interactive.mjs) also checks for lag in the exported player using the real browser animation clock.

## Moving objects in the packaged renderer

This test compares two **blood3d** modes. The direct path submits each box separately, as earlier interactive exports did. Dynamic mode combines adjacent boxes in source order and updates the instance buffer. These results measure the change within blood3d. They do not establish a speedup over Three.js or apply to the custom Golden Hour surface.

| Boxes | Changed per frame | Direct median → dynamic median (ms) | Direct p95 → dynamic p95 (ms) | Median speedup |
| ---: | ---: | ---: | ---: | ---: |
| 16 | All | 0.560 → 0.535 | 1.275 → 2.305 | 1.05× |
| 256 | All | 1.175 → 0.600 | 6.225 → 4.895 | 1.96× |
| 1,024 | All | 2.665 → 0.755 | 8.070 → 3.070 | 3.53× |
| 4,096 | All | 10.810 → 1.070 | 13.150 → 4.545 | 10.10× |
| 4,096 | One | 10.580 → 0.895 | 13.235 → 3.060 | 11.82× |

Times cover copying prepared transforms, drawing at 640 × 480 and reading back one pixel to synchronize. They exclude computing the poses, parsing a new scene report and display refresh. All boxes are consecutive, so dynamic mode uses one draw. Alternating shapes break batches. The 16-box case showed little benefit and had higher p95 time.

Timings vary between runs. In the first three-series measurement before adding separate report-update timing, all 4,096 boxes moving took 11.385 → 1.250 ms (9.11×) and one moving took 10.930 → 1.020 ms (10.72×). At 16 boxes the median went from 0.575 to 0.585 ms in that set. The table uses three fresh series with the final benchmark script.

Run `npm run benchmark:motion`, then repeat with `node bench/benchmark-motion.mjs --round=1` and `node bench/benchmark-motion.mjs --round=2`. The [motion benchmark](../bench/benchmark-motion.mjs) writes raw samples to `out/motion-benchmark*.json`. Each series rotates the starting renderer, warms up 16 frames per mode and measures 60 more. The separate `updates` series measures applying a full scene report with a single changed mesh, without rendering. The table takes the median of each statistic across three series on Windows, Radeon 780M, Chrome 159.0.8154.113, ANGLE Direct3D 11. All 90 paired RGBA comparisons passed at three poses per workload, including the object ID pass.

## Golden Hour with foliage specialization and distance-weighted depth

On a Radeon 780M, full-detail GPU time was **26.3% lower** at the median than Three.js (1.36×). Adaptive time was **13.7% lower** (1.16×). Both GPU statistics and both synchronized statistics favored blood3d in all three series at each detail level. Three.js took 0.030 ms less CPU time at the full-detail submission median. The extra range checks and shader switches have a CPU cost.

| Detail | Time in ms | blood3d median / p95 | Three.js median / p95 |
| --- | --- | ---: | ---: |
| Full | CPU submission | 0.140 / 0.205 | 0.110 / 0.175 |
| Full | GPU | 3.902 / 4.726 | 5.296 / 6.788 |
| Full | Synchronized | 4.770 / 5.900 | 6.255 / 7.910 |
| Adaptive | CPU submission | 0.180 / 0.255 | 0.335 / 0.475 |
| Adaptive | GPU | 3.088 / 4.068 | 3.577 / 5.159 |
| Adaptive | Synchronized | 4.005 / 5.135 | 4.610 / 6.195 |

The table reports the median of each statistic from three independent runs of `npm run benchmark:street` and `npm run benchmark:lod`. Each series uses 3 × 40 measured frames after warmup, with a rotating starting renderer. The environment was Windows, Chrome 159, ANGLE Direct3D 11, Three.js r188, 768 × 1024. GPU clocks varied across runs. Use paired comparisons within a series. The earlier full-detail GPU ratio was 1.30×, and the adaptive ratio was already 1.16×. The evidence for a new gain is concentrated in full detail.

All five full-detail and fifteen adaptive comparison views matched exactly at corresponding detail levels in each series. An extra check sampled once per second for the full 96-second animation at each detail. Of 192 RGB comparisons, 186 matched exactly. Six full-detail views differed by at most one intensity level out of 255, affecting 11 pixels in total. The previous renderer matched all 192 in a separate check. No image tolerances changed.

The [renderer](resources.md) tests nested bounds on the CPU and submits the visible ranges in their original order. Full detail retains individual leaf geometry. A GPU program specialized for foliage processed a median 1,097,644 of 1,370,058 color triangles. The previous color pass submitted 1,463,012. Adaptive mode retains the same 601,048 median triangles and existing detail selection on both engines. GPU palette addressing uses shifts and masks for power-of-two rows.

Current-frame occlusion uses a depth prepass followed by hardware depth testing. At setup, the extra pass prioritizes triangles near the camera region. Its median full-detail triangle count fell from 126,540 to 56,342 and its adaptive count from 128,229 to 58,800. The added index buffers occupy 0.88 MB and 1.42 MB respectively. Depth selection took 23–46 ms at full detail and 40–55 ms at adaptive detail during setup. The frame measurements include the entire depth pass and film effects.

The 10× full-detail goal would require approximately 0.530 ms on this workload. Reaching that target would require another 7.37× reduction in blood3d GPU time.

## Earlier Golden Hour results with selective depth and filtered shadows

Full-detail GPU time was **22.9% lower** than Three.js at the median. Adaptive GPU time was **13.4% lower**. The GPU median and p95 favored blood3d in every series at both levels of detail. The full-detail CPU submission p95 favored Three.js by 0.015 ms. At this scale the browser clock advances in 0.005 ms steps.

| Detail | Time in ms | blood3d median / p95 | Three.js median / p95 |
| --- | --- | ---: | ---: |
| Full | CPU submission | 0.105 / 0.180 | 0.115 / 0.165 |
| Full | GPU | 3.956 / 4.629 | 5.129 / 5.898 |
| Full | Synchronized | 4.920 / 5.665 | 6.140 / 7.165 |
| Adaptive | CPU submission | 0.150 / 0.280 | 0.275 / 0.430 |
| Adaptive | GPU | 3.031 / 3.600 | 3.501 / 4.257 |
| Adaptive | Synchronized | 3.885 / 4.730 | 4.465 / 5.425 |

These are medians of three independent series per detail mode on a Radeon 780M, Chrome 159, ANGLE Direct3D 11 and Three.js r188. Run `npm run benchmark:street` and `npm run benchmark:lod` three times, saving each JSON before repeating. Each series measures three rounds of 40 frames per renderer after warmup. Each p95 is computed over 120 samples, then the median of those three p95 values is reported. The paired renderers use the same 768 × 1024 camera track, animation, lighting, antialiasing and film. RGB values matched exactly at all five full and fifteen adaptive comparison checkpoints per series. The separate adaptive-versus-full quality check still measures intentional changes in detail.

The [selective depth prepass](resources.md) uses only visible index ranges and includes triangles with original area at least 0.04 square scene units. At full detail it draws a median 126,540 depth triangles before 1,463,012 color triangles. At adaptive detail those counts are 128,229 and 601,048. The extra draw time is included. The Three.js reference draws 1,659,496 full-detail triangles or the same adaptive color ranges. Keeping the source order for color preserves equal-depth ties.

Depth selection took 15–17 ms during setup at full detail and 31–58 ms at adaptive detail. The additional index buffer occupies 1.68 MB or 3.45 MB respectively, with a CPU offset table of 6.64 MB or 10.99 MB. Setup times are excluded from frame measurements. The [shadow filter](../web/pcf.js) keeps the same 16 weighted comparisons in row order. The RG8 texture occupies 12 MiB in blood3d versus 24 MiB for the reference RGBA8 texture.

The 10× full-detail target would require about **0.51 ms**. In a separate diagnostic before the prepass, substituting flat color for fragment lighting still took 3.37 ms including geometry, multisampling and film. That diagnostic changes the image and is excluded from the performance table. It illustrates why lighting changes alone have limited scope for further gains.

## Earlier Golden Hour visibility and vertex packing results

On a Radeon 780M with Chrome 159, ANGLE Direct3D 11 and Three.js r188, blood3d took **10.5% less GPU time** at the full-detail median. The adaptive advantage was smaller at **1.4%**. These are comparisons within the new runs. GPU clocks may vary between runs, so use the paired comparisons within each series.

| Detail | Time in ms | blood3d median / p95 | Three.js median / p95 |
| --- | --- | ---: | ---: |
| Full | CPU submission | 0.095 / 0.170 | 0.120 / 0.185 |
| Full | GPU | 4.591 / 5.588 | 5.129 / 6.038 |
| Full | Synchronized | 5.730 / 6.740 | 6.220 / 7.310 |
| Adaptive | CPU submission | 0.175 / 0.335 | 0.340 / 0.600 |
| Adaptive | GPU | 3.413 / 4.296 | 3.463 / 4.465 |
| Adaptive | Synchronized | 4.430 / 5.480 | 4.605 / 5.735 |

Run `npm run benchmark:street` and `npm run benchmark:lod` three times each, saving each JSON before the next run. Each series pools three rounds of 40 timed frames per engine at 768 × 1024. The table takes the median of each statistic across the three series. Full GPU median and p95 favored blood3d in all three. Full CPU p95 tied once and adaptive GPU p95 favored Three.js once. At matching detail the engines produced identical pixels at all five full and fifteen adaptive checkpoints in each series.

The original street spent about 5.75 ms in the geometry and shading pass on both engines in a separate GPU profile. Copy, mipmaps and film together cost roughly 0.48 ms. Reducing CPU overhead alone has little effect on that work.

Two [opt-in renderer features](resources.md) change the cost. Full-detail visibility skips offscreen index ranges, reducing median triangles from 1,659,496 to 1,463,012 while Three.js draws the whole merged batch. This costs some CPU submission time. Both adaptive paths still select the same 601,048 median triangles. In both modes blood3d stores repeated vertex attributes once, reducing vertex upload data from 110.1 MB to 65.3 MB including the lookup texture. Packing took 160–214 ms at setup in the two series that recorded it. Frame timings exclude this cost. Original CPU arrays, indices and driver allocations are separate.

## Earlier development checkout after v0.1.3

The renderer now stores uniformly scaled spheres in 20 bytes per instance instead of 52, updates only detail levels whose membership changed and sorts flat geometry by face. It falls back to full geometry when many small sphere outlines could accumulate too much error. The new GPU resource registry is active in these measurements.

One Windows run on a Radeon 780M, Chrome 159.0.8154.113, ANGLE Direct3D 11 and Three.js r188. Times are GPU median / p95 in milliseconds. The primitive tests cover three rounds of 120 frames at 640 × 480. Golden Hour uses three rounds of 40 at 768 × 1024. Each row compares the same scene and camera sequence.

| Scene | blood3d | Three.js matched | Three.js tuned |
| --- | ---: | ---: | ---: |
| Still life | 0.02312 / 0.02524 | 0.03568 / 0.03756 | 0.02872 / 0.03064 |
| 8 × 8 grid | 0.02524 / 0.02756 | 0.06516 / 0.06852 | 0.04612 / 0.04980 |
| 16 × 16 grid | 0.04212 / 0.04452 | 0.17388 / 0.23672 | 0.09716 / 0.10252 |
| 64 × 64 grid | 0.14724 / 0.15400 | 1.39068 / 2.06463 | 0.89576 / 0.90420 |
| Golden Hour, full detail | 6.24260 / 7.36476 | 6.20012 / 7.27068 | — |
| Golden Hour, adaptive | 3.99120 / 4.94460 | 4.02832 / 4.95344 | — |

Across the four primitive workloads, blood3d recorded lower median and p95 CPU submission, GPU and synchronized times than both reference configurations. All three camera poses per workload passed the existing image checks. The largest count above the RGB tolerance was 53 of 307,200 pixels. The 4,096-object GPU ratio was 9.45× against the matched reference and 6.08× against the tuned one. The difference from the earlier blood3d release in GPU time was small relative to run variability.

On Golden Hour, the full-detail GPU median and p95 favored Three.js by 0.042 and 0.094 ms. Both renderers share the custom shader and geometry. The lead changed across rounds, so the GPU results are effectively close on this hardware. CPU submission medians were 0.060 vs 0.175 ms at full detail and 0.185 vs 0.365 ms at adaptive detail.

Reproduce with `npm run benchmark:chrome`, `npm run benchmark:street` and `npm run benchmark:lod`. Run `npm run benchmark` separately for the spatial math comparison.

## Fast path

Milestone 8 added a [fast color path](../web/fast.js) for static scenes of boxes, planes and spheres. It is on by default. The two original runs below passed the 10× target for both CPU submission and GPU time at 4,096 objects. Smaller scenes gained less.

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
- **Golden Hour.** In this earlier test both engines ran the same shaders on the same triangles and GPU times were close.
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

Milestone 7 changes the [WebGL2 host](../web/world.js) used by ordinary compiled scenes. It draws singleton runs with uniforms, retains instancing for repeated meshes and skips back faces for opaque built-in solids when the entire batch clears the near plane. The ID pass, open meshes, mirrored transforms, clipped solids and custom surfaces retain double-sided drawing. To disable back-face culling, supply `{...plan, cullFaces:false}` to `makeRenderer`. Golden Hour uses its own animated surface, so these gains do not apply to it.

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

- [Street visibility](../web/street/lod.js) extracts six clipping planes from each camera. Bounds include wind motion. Vehicle bounds follow the animated chassis and allow for wheel movement. The shadow bake uses the full source geometry. Walkers and birds stay active. Nearer opaque objects precede the ground, hills, skyline and sky.
- Five projected-size tiers select indexed ranges per tree branch. The smaller tiers remove small leaves, then secondary twigs, and simplify canopy shells. Leaves and branches still respond to the same wind. Tier changes are discrete, so transitions can be visible. Both engines select the same ranges inside the timed draw. Blood uses WEBGL_multi_draw when supported and otherwise loops over the ranges. Three.js uses BufferGeometry groups.
- The median frame submitted 601,048 triangles (475,968–671,860) instead of 1,659,496. The median count was 103 ranges in one multi-draw submission, with a median of 17 objects and 42 branches outside the view. The film pass is additional. Visibility selection costs CPU time. Compiling both plans took 158.5 ms once, excluding upload and shadow baking. Extra index data was 13,069,488 bytes.
- Inter-renderer image checks at 15 times were pixel-identical at each matched detail setting in the second run. The separate initial capture differed by at most one channel level. Culling with original geometry also passed the existing tolerance, with a worst mean maximum channel difference below 0.001/255. Isolated pixel differences reached 9/255 with the changed draw order.
- Adaptive versus full detail is a separate, approximate quality check. Across the 15 views the mean absolute RGB error averaged 1.12/255, with a worst view of 1.69/255 and minimum PSNR of 30.98 dB. Up to 7.3% of pixels in a view changed by more than 10 levels in at least one channel. The engineering checks fail above 3/255 mean absolute error, above 13% such pixels or below 28 dB PSNR. These are regression thresholds, not a claim of perceptual equivalence.

## Automatic batching

Run `npm run benchmark:batches` after [setup](guide.md#setup). This runs both Chrome benchmarks. Open `out/render-report.html` or the local preview's `/benchmarks` page to change the scene, batching, metric and percentile. **Both** uses identical compiled batches for the two engines. **Neither** gives both engines one draw per object. **Blood only** compares batched blood-web3d with unbatched Three.js. At **Full** detail the live street viewer uses just the two batched renderers to keep memory down. Select the saved Chrome run to see all three comparisons.

The [compiler](../web/batches.js) runs in the JavaScript WebGL2 host after Wasm scene loading. It groups consecutive copies of the same primitive into instances with per-instance matrices, colors, lighting flags and IDs. Three.js consumes the same data with InstancedBufferGeometry. For surfaces that opt into merging, the compiler concatenates compatible indexed geometry, rebases the indices and selects a safe index width. Golden Hour animates from vertex attributes and shared uniforms. The shadow bake runs on the original meshes first. Draw order is preserved. Recompile after editing static inputs.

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

After [setup](guide.md#setup), run these commands from the project root.

| Command | Output |
| --- | --- |
| `npm run benchmark:street` | Render all four paths in installed Chrome, check parity and save timings in `out/street/benchmark.json` |
| `npm run preview` | Open **Golden Hour** in the site header. `npm run preview:street` starts the same site with a direct link to `/street`. |
| `node bench/street.mjs --large --capture` | Capture 1536 × 2048 PNGs of the same view in `out/street/large/` |
| `npm run test:street` | Use pinned Playwright Chromium for a short smoke test, even when only software rendering is available |

Use **Run benchmark** then **View charts** to compare this tab’s measurement with saved runs at `/benchmarks#street`. The benchmark page lists each workload separately because the animation uses 40 frames per round at 768 × 1024 and the grids use 120 at 640 × 480.

The viewer starts a 96-second loop automatically at adaptive detail. Change **Detail** to **Full** for the original batched geometry, or open `/street?detail=full`. Switching reloads the scene at the current timestamp. Select **Cinema** for a clean view. Press Escape to return. You can also append `?cinema`, `?cinema&engine=three` or `?pause` to `/street`.

`node bench/street-film.mjs` exports a 900 × 1200 H.264 movie at 30 fps with FFmpeg and installed Chrome. Supply `--three` to export the Three.js version. The exporter uses fixed timestamps, independent of the live browser frame rate. Run `node tests/test-street-motion.mjs` to check the trajectory loop and clearance between moving cars at film cadence.

The default view is 768 × 1024. The viewer displays the last local Chrome measurements when available. Press **Run benchmark** to replace the displayed values for this session. A GPU timer requires browser support. On SwiftShader the full run can take several minutes.

### Workload

- The [Blood scene](../bench/street/scene.blood) supplies the camera, sunlight, grade control points and object positions through WebAssembly. Its markers are inputs to the dedicated street viewer. The generic scene CLI can inspect them but does not expand them into the detailed street.
- The browser builds [indexed geometry](../web/street/city.js) once, including 161 vehicles, 56 trees, 86 buildings, eight walkers, a flock of birds, the road, trolley wires and a distant skyline. A deterministic seed controls the variation. Both renderers use the same source data, [lighting](../web/street/surface.js), a shared 2048 × 3072 static shadow map and a [film pass](../web/street/film.js). The merged blood3d renderer can fetch repeated vertex attributes from a texture.
- The experimental blood-web3d path uses its WebGL2 renderer with an extended vertex layout and 32-bit index support. The Three.js path uses WebGLRenderer, BufferGeometry and RawShaderMaterial. These additions are local development work after v0.1.0.
- The full scene contains 1,659,496 triangles plus one full-screen triangle for the lens effect. Three.js submits the entire merged mesh. Full-detail blood3d selects up to 64 visible color ranges with multi-draw or 32 without it. It issues a separate depth pass, then up to three multi-draw color submissions when using the foliage shader. The unbatched references submit 346 draws each. The [timeline](../web/street/motion.js) drives the camera, eleven moving vehicles, the pedestrians and the changing light. Both engines use the [same vertex animation](../web/street/animation.js) for wheel motion, gait, foliage and wings. Moving vehicles cast approximate contact shadows and headlight pools. Sky and facade illumination transition to dusk and back. The static shadow map retains the original sun direction. Timings include per-frame visibility selection and the depth pass where enabled, full-screen copy, mipmaps and film. They exclude UI compositing, scene generation, packing, shadow baking and camera calculation.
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

Run `npm run benchmark:chrome` for installed Chrome or `npm run benchmark:render` for pinned Chromium. Open `out/render-report.html` to switch between devices, metrics and percentiles. The [benchmark driver](../bench/benchmark-render.mjs) saves raw measurements and comparison results to `out/render-benchmark-chrome.json` and `out/render-benchmark.json`. Each run updates the selected browser's results. Check the recorded scene hash and versions if comparing runs made at different times.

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

- Both paths use the same indexed meshes from Blood Wasm, model matrices, precomputed orbit camera frames, GLSL, materials, draw order and 640 × 480 WebGL2 settings. The first scene is the [still life](../examples/still-life/scene.blood). Two grids reuse its boxes and spheres. The unbatched baseline issues one draw per object. The batched paths group adjacent shapes. Antialiasing is off. Runs before milestone 7 used double-sided rasterization throughout. See the [current culling rules](#shared-renderer-before-the-fast-path).
- The [blood-web3d host](../web/world.js) submits WebGL commands directly from JavaScript with cached buffers. The [Three.js reference](../web/compare.js) uses WebGLRenderer, RawShaderMaterial, shared BufferGeometry and fixed world transforms, with sorting disabled. This compares these two submission paths on a static scene with a moving camera. It does not isolate the speed of the Blood language or compare every Three.js feature.
- Before timing each scene, compare RGB at three camera angles, check for nonempty images and verify draw and triangle counts. The original two-path benchmark produced 27 image pairs across three runs. Milestone 5 also compares IDs and both unbatched paths. The check allows up to 0.1% of pixels to differ by more than two channel levels with mean maximum channel error at most 0.1.
- Each page load warms up for 40 frames per renderer and measures 120. The first renderer rotates on successive frames. CPU submission uses the browser clock around the draw call. The GPU column uses valid WebGL disjoint timer queries. Synchronized time includes a one-pixel readback to wait for completion. These metrics overlap and should not be added.
- Loading, compiling, scene traversal in Blood, camera calculation, UI, ID passes and display refresh are outside the measurement. Readback forces synchronization, so the results cannot predict interactive FPS.

## Spatial math

Run `npm run benchmark` after [setup](guide.md#setup). Each run writes the machine details, raw batch measurements, median, p95 and maximum numeric error to `out/benchmark.json`. A correctness failure stops the run.

## SIMD kernel

Milestone 8 moves this workload to `update_boxes` in [spatial.blood](../src/spatial.blood). It uses four-lane SIMD and computes each bound from the absolute matrix columns instead of eight corners. `box_bounds` uses the same formula, so scene resolution benefits too. The Three.js side is unchanged.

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
3. [Blood](../tools/benchmark.blood) uses the library's [batched box update](../src/spatial.blood) in a single Wasm call per update. [Three.js](../bench/benchmark.mjs) uses reusable Matrix4 and Box3 instances, including multiplyMatrices and applyMatrix4. Blood computes in float32. Three.js uses JavaScript numbers internally and rounds on float32 output.
4. Compare every output value at three parent positions, including a check after timing. Reject absolute errors over 0.00001. Warm each implementation for four batches. Alternate which implementation runs first over 21 paired samples. Each sample updates 200,000 boxes in batches of the listed scene size. The percentiles describe the distribution of batch averages.
5. Separately, `npm run test:scene` uses Three.js as a reference for a three-level hierarchy, bounds and a perspective camera. It compares the complete Blood report across native and Wasm targets.

The timing isolates two spatial operations. It excludes scene construction, ID lookup, graph traversal, CLI startup, compilation, JSON, asset loading, WebGL calls and GPU work. It cannot predict application frame rate.
