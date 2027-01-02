# Release notes

## 0.1.3 — Faster WebGL2 rendering

- Standalone HTML exports now use the optimized renderer automatically. It batches compatible draws, skips hidden faces on closed solids and adjusts sphere detail to screen size during camera movement. When the camera stops, the viewer restores full detail. Object-ID passes and CLI captures retain full detail.
- The browser API accepts `renderer.draw(camera, false, true)` for a full-detail color frame. The existing `blood3d.html(move scene)` call is unchanged. Rebuild older HTML exports to include the new renderer.
- The batched box transform and bounds calculations use SIMD. The Golden Hour demo adds adaptive detail, visibility culling and comparisons with Three.js.
- See the [benchmark results](benchmarks.md#fast-path) for timings by workload, image quality checks and comparisons with tuned Three.js.

## 0.1.2 — Standalone browser scenes

- Use `blood3d.html(move scene)` in a native Blood application to produce one offline HTML page. Open it directly in a WebGL2 browser.
- Drag, zoom, auto-orbit, reset the camera and inspect mesh IDs. The viewer embeds the Blood mesh and camera module and the JavaScript WebGL2 renderer.
- See the [standalone example](../examples/browser/main.blood). Node.js and npm are optional integration and development tools.

## 0.1.1 — Install with Blood

- The repository and Blood package now share the name `blood3d`. Install with `blood pkg add github:RenderBr/blood3d@v0.1.1`.
- The depth demo owns its two WebAssembly exports. The library needs no FFI or callback grants. Code that used the demo-only `vertices` or `color` functions can find them in [examples/depth](../examples/depth/scene.blood).
- The optional JavaScript package and CLI keep the name `blood-web3d`.

## 0.1.0 — First preview

Build a small 3D scene in Blood, check its geometry from the command line and inspect the rendered result in a WebGL2 browser.

- Compose boxes, spheres and planes into named groups. Use local transforms, solid colors, diffuse or unlit materials and a perspective camera.
- Place an object on a support, center it or fit a hierarchy to the viewport. Validate contact and framing with measurements and structured diagnostics.
- Render color and object-ID images, count visible pixels and save camera matrices and hashes. Compare the same scene and camera in blood-web3d and Three.js.
- Use the versioned JSON CLI, five example scenes and the included agent skill. Run the grader controls locally without making model calls.

The first [30-trial benchmark](agent-benchmark.md) recorded 15/15 successful edits with prepared tool feedback and 13/15 with source and preview. Both misses involved portrait framing. These results cover one model and a small set of one-shot tasks.

### Scope and limitations

- The source toolchain targets Blood 0.0.30. Run only trusted scene code. The CLI compiles and executes it locally.
- The prebuilt demo targets WebGL2 and includes a fixed still life and depth test. Use the source distribution to edit scenes.
- The renderer supports opaque primitives. Textures, imported models, shadows, animation and WebGPU are outside this preview.
- Windows and pinned headless Chromium are the tested release configuration. Rendering speed and image details can vary by browser and graphics driver.

See the [release guide](release.md) for archive contents, verification and build steps.
