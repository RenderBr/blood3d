# blood-web3d 0.1.0

Build a scene in Blood, inspect its world-space geometry, validate spatial assertions and render it with WebGL2. The [project plan](PLAN.md) describes the scope of v0.1.

**Try the prebuilt demo** by extracting the demo ZIP and running `node start.mjs` from the extracted folder. Open the printed URL. See the [release guide](RELEASE.md), [release notes](CHANGELOG.md) and [MIT license](LICENSE).

Start with the [repair guide and CLI reference](GUIDE.md). Agents can use the [project instructions](AGENTS.md) and [reusable skill](skills/blood-web3d/SKILL.md).

The [scene editing benchmark](AGENT-BENCHMARK.md) covers five tasks and records the first 30 independent trials. Run `npm run test:agents` for local grader checks. The paid live evaluation is separate from `npm test`.

## Run locally

For the source distribution, use Blood 0.0.30, Clang with the wasm32 target, `wasm-ld`, the native Blood build tools, Node.js 20+ and npm. The verified Windows setup uses LLVM 22.1.8 and Node 24.1.0. The interactive preview needs a WebGL2 browser. Install the development dependencies for local rendering and tests.

```powershell
blood --version
clang --print-targets | Select-String wasm32
wasm-ld --version
blood pkg fetch --frozen
npm ci
node tools/cli.mjs --version
npx playwright install chromium --only-shell
npm test
npm run preview
```

Open the loopback URL printed by the preview command. The default is [127.0.0.1:4173](http://127.0.0.1:4173/). Set `$env:PORT` to select another port. Restart the preview after editing Blood source to build the updated scene. The depth demo at `/depth` uses the separate `npm run build` output.

## Render and measure

```powershell
node tools/cli.mjs preview examples/still-life
node tools/cli.mjs render examples/still-life --size 960x720 --passes color,id --out out/still-life --json
node tools/cli.mjs render examples/pedestal-fixed --pose quarter --out out/quarter --json
```

The preview command stays running until stopped with Ctrl+C. Drag or press the arrow keys to orbit, scroll to zoom, and reset to the authored camera. Switch between color and object IDs to see which mesh owns each visible pixel. Counts refresh when the camera settles. **Save PNG** downloads the selected pass.

Use **blood-web3d** or **Three.js** in the header of either viewer. Both render the same Blood geometry and preserve the current settings, including pose, zoom and ID mode in the scene viewer and draw order and depth in the depth demo. Three.js loads locally on demand. CLI captures use blood-web3d.

The native CLI validates scene structure before capture. Both the interactive viewer and the headless browser then load the same Wasm module. [Blood](src/mesh.blood) builds indexed unit meshes and computes the orbit camera. The [WebGL2 host](web/world.js) caches one buffer set per primitive, applies shape dimensions, transforms normals with the inverse transpose, and renders opaque, double-sided triangles. Set `material: .Unlit` for exact RGB or use the default `.Diffuse` with ambient and directional light. See [the still life](examples/still-life/scene.blood) for settings.

The default render is 640 × 480. Both dimensions must be between 1 and 4096. The `home` and `front` poses use the authored view. `quarter` adds 45° yaw and 0.26 radians elevation. `side` adds 90° yaw. The camera keeps its vertical field of view and updates aspect with the viewport.

Each capture writes the requested `color.png` and/or `id.png`, `ids.json` with exact per-object pixel counts, and `manifest.json` with hashes, camera, viewport, lighting, static time and seed, diagnostics, compiler and renderer details. Measurements always use the ID pass. ID colors use sorted mesh order, so read the matching map each time. Black denotes background. Zero pixels can mean hidden or out of frame. Use inspection with the matching camera and aspect to distinguish these cases. A render may include unmet support rules in its manifest, so run `validate` to enforce them.

Verify `wasm-ld --help` lists `--export-memory`. If your installation provides a separate WebAssembly linker outside PATH, set `BLOOD_WASM_LD` to its absolute path.

## Inspect and repair a scene

Run these commands from the project directory. Calling Node directly keeps stdout clean for JSON consumers.

```powershell
node tools/cli.mjs inspect examples/pedestal --id ball --json
node tools/cli.mjs validate examples/pedestal --json
node tools/cli.mjs validate examples/pedestal-fixed --json
node tools/cli.mjs inspect examples/nested --json
```

The second command deliberately exits 1. The ball's bottom is at 0.9 m, and the pedestal top is at 1 m. The [fixed fixture](examples/pedestal-fixed/scene.blood) uses `center_on` and `place_on` to resolve the ball's center from the pedestal. The [framed fixture](examples/framed/scene.blood) also fits the camera around a nested group with a 10% margin. Keep the broken fixture intact for tests.

- `inspect` resolves the graph and returns objects sorted by ID. Omit `--id` for the entire scene. It reports structural errors and lets you inspect a scene with unsatisfied support rules.
- `validate` also checks declared support rules. Exit 0 means success, 1 means a scene or assertion error, and 2 indicates usage, build or execution problems. With `--json`, stdout contains one [version 1 response](schemas/report-v1.json). Compiler details also go to stderr.
- To author a scene, put a single `scene.blood` in a new folder. Use `namespace blood3d` and define `pub fn scene() -> Scene`. See the [types and defaults](src/model.blood) and [nested example](examples/nested/scene.blood). The CLI compiles trusted local code. Generated runner sources and executables live under `out/runners` and are keyed by source and lockfile contents.

### Spatial conventions

Use meters, radians, +Y up and camera forward along local −Z. Root nodes have an empty parent ID. Only groups can parent children. Local transforms are `T × Rz × Ry × Rx × S` with column vectors. World transforms are parent times local. Flat matrices are column-major, with translation at indices 12–14. Camera FOV is vertical. Near and far map to −1 and +1 in WebGL normalized device coordinates, then to 0 and 1 in the depth buffer.

Box size gives full lengths. Planes use size X and Z with zero thickness. Sphere radius is local. Group bounds enclose descendant geometry. Empty groups have null bounds. Frustum tests use conservative world bounds, so crossing can include a false positive. Pixel visibility stays unknown until a render measures it.

A support rule checks that the object's world-bounds center in XZ is over the base and that its bottom Y matches the base top Y within tolerance. Only unrotated axis-aligned boxes and planes are accepted as bases. Gaps are positive above the surface and negative below it. Reported distances round to six decimal places. The default tolerance is 0.001 m.

### Tests and Three.js benchmark

`npm run test:scene` checks response schemas, CLI exit codes, repairs at two pedestal heights, visible pixels from two angles and native/Wasm parity. The nested example also checks Three.js world matrices, bounds, projection and view. Numeric comparisons allow an absolute error of 0.00001. `npm test` additionally runs Blood tests, checks, lint, the depth demo, and browser tests for framing, visibility and both engines. Both commands require the pinned headless browser.

Run `npm run benchmark` for spatial math, `npm run benchmark:render` for pinned Chromium, and `npm run benchmark:chrome` for installed Chrome. Browser runs regenerate `out/render-report.html`, also available at `/benchmarks` on the local preview server after benchmarking. Check the backend in the report before interpreting timings. See [benchmark methodology](BENCHMARK.md).

## WebGL2 depth demo

With **Near first** selected, switch **Depth testing** off and on. The overlap should change from violet to orange. Choose **Far first** and repeat. This time the overlap should stay orange.

| Depth | First draw | Expected overlap |
| --- | --- | --- |
| On | Near | Orange `#FF754D` |
| On | Far | Orange `#FF754D` |
| Off | Near | Violet `#8982FF` |
| Off | Far | Orange `#FF754D` |

All four cases must keep the near-only, far-only and background samples at `#FF754D`, `#8982FF` and `#131525` respectively. With depth disabled, the last draw wins. This control catches tests that accidentally skip the far triangle or ignore the order switch.

## Implementation and test evidence

- [scene.blood](src/scene.blood) supplies two triangles, six XYZ vertices and three packed RGB colors. The Wasm module has no host imports.
- [renderer.js](web/renderer.js) uploads the vertices, clears color and depth for every draw, and samples four pixels before compositing. The same renderer powers the preview and automated test.
- [verify.mjs](tools/verify.mjs) drives the controls in pinned Chromium 161.0.8219.4. It checks exact expected samples, compares canvas screenshots within a single run and records the actual graphics backend. The screenshot hashes are compared within the run only.
- The depth tests write `out/manifest.json`, four canvas screenshots per renderer and `out/demo.png`. The repair tests write `out/repair.json` and the corresponding capture directories. Use the command exit status to distinguish a fresh success from artifacts left by a previous run.

The preview server uses a loopback-only allowlist.
