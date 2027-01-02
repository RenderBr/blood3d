# blood-web3d v0.1

**Goal** — Give an agent enough evidence to build a small interactive 3D scene in Blood, find a spatial mistake, fix the source, and prove the fix in a browser.

Use `blood-web3d` as the working project and repository name, `blood3d` as the package and namespace, and `blood-web3d` as the CLI. Keep the library usable on its own. An adapter for Anomaly's `blood-web` can come later.

## The first demo

Ask an agent to put a red ball on a blue pedestal, center both in the frame, and make the camera orbit them. Give it a starter scene where the ball sinks 10 cm into the pedestal. It should be able to do the following with the public tools alone.

1. Inspect the two named objects without opening a browser.
2. Identify the failed support relationship and its signed gap in meters.
3. Edit one placement in the Blood source and rerun the assertion.
4. Render the scene and an object-ID image at two fixed camera angles. Verify both objects contribute pixels and the nearer surface wins wherever they overlap.
5. Open the same scene interactively and orbit it without recompiling.

Keep the broken scene, fixed scene, and expected measurements as test fixtures. This one task exercises authoring, diagnostics, rendering, and repair together.

## What ships

| Area | v0.1 commitment | Later |
| --- | --- | --- |
| Authoring | Named groups and meshes, local transforms, boxes, spheres, planes, solid colors | Imported models, procedural architecture, textures |
| Rendering | WebGL2, opaque depth testing, unlit and diffuse materials, ambient and directional light | Shadows, PBR, transparency, WebGPU |
| Camera | Perspective, look-at, fit to bounds, pointer orbit, fixed poses | Animation timeline, physics |
| Agent tools | Inspect, validate, render, object-ID pass, searchable examples, schema and tests | MCP, live editing, automatic source rewrites |
| Platforms | Browser demo and headless Chromium, native CLI for analysis | Native graphics backends, wider browser matrix |

The initial geometry set is deliberately small. A model that can place, frame, and verify three shapes is a better first test of the API than one that can choose from fifty shapes.

## Design contracts

**One scene definition.** A Blood function builds a scene. A native runner evaluates it for inspection. A WebAssembly entry point evaluates the same function for the browser. Both use the same transform, bounds, camera, and validation code. Compare the resolved scenes in tests. JSON reports and PNGs are disposable outputs. All lasting edits go into Blood source.

**Stable identity.** Require a unique string ID for each node. Keep it independent of array order and parent path. Reject duplicates, missing references, cycles, non-finite values, and invalid projections before drawing. Sort inspection output by ID. Save the mapping from pixel colors to IDs beside every object-ID image.

**Spatial conventions.** Use meters, radians, right-handed coordinates, +Y up, camera forward along local −Z, and column-major matrices. Put primitive origins at their centers. Use the XZ plane for the ground. Document vertical field of view, clipping distances, and the WebGL depth conversion. Test these conventions with asymmetric scenes.

**Conservative measurements.** Support `place_on`, `center_on`, and `frame` first. Limit automatic support placement to horizontal, axis-aligned box tops and ground planes. Check horizontal support separately from vertical gap. Return an explicit unsupported result for ambiguous surfaces. Treat overlapping bounding boxes as candidates for intersection. Never infer a collision or occlusion from bounds alone.

**Evidence for visibility.** Inspection reports whether bounds are outside, inside, or crossing the camera frustum. Only the rendered ID pass reports visible pixel counts. A fully hidden object can still be in frame. Without a render, pixel visibility is unknown. Disable blending, dithering, antialiasing and color transforms for the ID pass. Use the same camera, geometry and depth rules as the color pass.

## Proposed agent interface

The commands below are design targets. The first argument names a scene package with a documented entry point. Use a generated runner so an agent can edit ordinary Blood code without maintaining a second scene format.

```sh
blood-web3d inspect examples/pedestal --id ball --json
blood-web3d validate examples/pedestal --json
blood-web3d render examples/pedestal --pose front --size 640x480 --passes color,id --out out/front
blood-web3d preview examples/pedestal
blood-web3d describe place_on --json
```

Example validation failure for an explicitly declared support assertion

```json
{
  "schema_version": 1,
  "ok": false,
  "diagnostics": [
    {
      "code": "support.height_mismatch",
      "object": "ball",
      "support": "pedestal",
      "bottom_y_m": 0.9,
      "top_y_m": 1.0,
      "gap_m": -0.1,
      "tolerance_m": 0.001,
      "hint": "Raise the ball by 0.1 m in world Y or use place_on."
    }
  ]
}
```

Use a positive gap for floating and a negative gap for penetration. Generate hints from measured values. Include source locations when available. Intentional overlaps are valid unless an explicit rule forbids them.

With `--json`, emit one versioned JSON document to stdout and put logs on stderr. Exit 0 for success, 1 for scene or assertion failures, and 2 for usage, build, or runtime failures. Preserve compiler diagnostics. Allow inspection by ID so agents can request just the relevant objects. Describe available commands and diagnostic codes from the same definitions used by the CLI. Test every published example.

## Build order and exit tests

### 0 · Prove the browser path — complete

Verified in [the depth demo](../examples/depth) with Blood 0.0.30 and LLVM 22.1.8. Pinned Chromium 161.0.8219.4 used SwiftShader. Both the headless and interactive browsers reported 24 depth bits and passed both draw orders with depth on and off.

- Pin Blood 0.0.30, the dependency lock, and a Chromium version. Check Clang's wasm32 target, `wasm-ld`, and headless WebGL2 availability. Report missing prerequisites explicitly.
- Compile a tiny Blood module to Wasm. Send two overlapping colored triangles through a minimal JavaScript WebGL2 host. Enable and clear the depth buffer. Keep scene decisions in Blood.
- Render in both submission orders. **Pass** when the same near triangle wins at the overlap pixel and the expected background pixel stays clear in both runs. Repeat in an interactive browser.
- If headless WebGL2 fails, try a pinned software renderer and record it in the artifact manifest. Native scene tests can proceed independently. Keep browser verification mandatory for release.

### 1 · Build a scene an agent can inspect — complete

The [CLI and scene guide](cli.md) covers the broken, fixed and nested fixtures. Native and Wasm reports agreed within 0.00001. The [Three.js comparison](benchmarks.md) checks transforms, bounds and cameras and times a shared matrix and bounds workload.

- Add the scene core, Blood's `math` package, transform propagation, world bounds and camera math. Specify the scene entry point and create the CLI runner.
- Implement `inspect`, `validate`, versioned schemas, and the broken pedestal fixture before adding more rendering features.
- **Pass** when the CLI reports the signed gap above, reordered nodes give equivalent results, and fixtures for missing IDs, cycles, invalid numbers and camera errors produce stable codes. Confirm native and Wasm transforms agree within a documented tolerance.

### 2 · Render and measure the same scene — complete

The [viewer and capture CLI](cli.md) share a Wasm scene and WebGL2 host. Tests observed 0 target pixels with the screen in front, then 7,904 pixels after moving the screen and the same 7,904 after widening the viewport. [Rendering benchmarks](benchmarks.md) cover both the hardware and software runs.

- Add the three primitives, two materials, lights, orbit camera and resize support. Cache geometry across frames and release GPU resources on teardown.
- Drive the same browser host for preview and headless capture. Wait for an explicit frame-ready signal. Save color PNG, ID PNG, ID map and render metadata including viewport, camera, time, seed, compiler, browser and renderer versions.
- Extend the Three.js comparison to equivalent geometry, materials, camera, viewport and graphics backend. Verify equivalent output before timing. Report CPU submission and GPU frame times separately when available.
- **Pass** when a fully occluded mesh is inside the frustum with zero visible pixels, moving the occluder reveals it, and resizing preserves proportions. Check fixed interior pixels and tolerate small edge differences between renderers.

### 3 · Close the repair loop — complete

The [guide](cli.md) and [skill](../skills/blood-web3d/SKILL.md) cover placement, framing and assertions. An independent agent using the public instructions repaired a copy of the broken scene. The ball had a measured zero gap and both meshes contributed pixels in both poses for 1 m and 1.8 m supports. This checks a documented repair. Unfamiliar tasks and comparisons against a baseline belong to milestone 4.

- Implement placement, framing and executable assertions. Add a small guide, `AGENTS.md`, a reusable agent skill, and a CLI reference with runnable examples.
- **Pass** when a new agent can solve the pedestal task from the public docs, keep the pedestal unchanged, and show the gap within 1 mm and both objects visible. Repeat after changing the pedestal height to catch hard-coded offsets.

### 4 · Release against a repeatable benchmark — benchmark complete

The [first 30-trial evaluation](agent-benchmark.md) met the agent threshold on every task. Full feedback passed 15/15 and source with preview passed 13/15. Both misses involved portrait framing. These trials supplied feedback up front. The [release workflow](release.md) checks a fresh Windows Git checkout and both archives before tagging.

Run five tasks from clean fixtures. Keep the grading tests separate from the editable scenes.

| Task | Independent check |
| --- | --- |
| Build the two-color pedestal | Required IDs, dimensions, colors and nonzero pixel counts |
| Repair a sunken ball | Gap within 1 mm and horizontal support preserved |
| Reveal an occluded object | Same target transform, visible pixels increase from zero |
| Frame a nested group | All eight world-bounds corners project inside the requested margin at two aspect ratios |
| Edit one of two similar objects | Only the requested node's authored properties change |

Record model, prompt, tool versions, tokens, time, tool calls, failed builds, screenshots and final assertions. Run each task three times with the same budget. Compare full tooling against a source-and-preview baseline using the same model and fixtures. Report all failures and avoid claiming an improvement from a single run.

**Proposed release gate** — All deterministic tests and published examples pass, all five tasks succeed at least twice in three attempts with full tooling, and a clean Windows checkout can build and render the demo. Run `blood test` during development, then `blood check`, `blood lint`, native and Wasm builds, and browser tests before tagging. Defer new rendering features until this loop works.

### 5 · Automatic batching and compiled draw lists

The first implementation lives in the [WebGL2 host](../web/batches.js). It compiles immutable draw inputs at load time, preserving ordering and IDs. Consecutive instances share a primitive. Compatible meshes with animation encoded in vertex attributes can share an indexed buffer. Rebuild the plan after changing geometry, per-object transforms or materials. Cameras and shader animation remain dynamic.

Run `npm run benchmark:batches` and compare both batched renderers against both unbatched renderers. Check triangle counts, RGB output and exact primitive IDs before timing. The exploratory target is 10× lower CPU submission time than unbatched Three.js on Golden Hour. Evaluate the equally batched comparison and synchronized time separately. See [measurements and limitations](benchmarks.md#automatic-batching).

### 6 · Visibility culling and automatic level of detail

The first implementation targets Golden Hour. Use the actual camera projection, preserve moving actors, retain full-resolution outputs and compare the unmodified batched geometry alongside adaptive detail on both engines. Check culling separately with all original geometry, compare equal-quality renderer outputs, and report adaptive image error independently.

Run `npm run benchmark:lod`. The [two local trials](benchmarks.md#adaptive-detail-and-visibility) cut GPU time substantially on both rendering paths. The 10× GPU goal remains open. Further speedups require reducing more than the geometry cost.

### 7 · GPU work in the shared renderer

The [WebGL2 renderer](../web/world.js) uses direct draws for single objects, instancing for repeated shapes, and conservative back-face culling for built-in closed solids. The compiled scene, camera and lighting inputs stay the same. Object-ID rendering stays double-sided. Custom animated surfaces retain their original pipeline.

Run `npm run benchmark:chrome` for the [GPU comparison](benchmarks.md#shared-renderer-before-the-fast-path). Keep the reference renderer and workloads fixed. Record the cost of CPU submission alongside GPU time and check exact IDs plus RGB parity. The 10× GPU goal remains open.

### 8 · Fast path for static primitives

The [fast path](../web/fast.js) merges flat faces, draws only those facing the camera and fits sphere detail to its size on screen. Object IDs, settled frames and captures keep the exact path. The spatial kernel uses SIMD. Shared contexts avoid the geometry shader that ANGLE adds for `flat` varyings.

Run `npm run test:fast` for parity and `npm run benchmark:chrome` for timings. The [results](benchmarks.md#fast-path) pass 10× for spatial math, and for CPU and GPU time at 4,096 objects against the matched reference. Small scenes, Golden Hour and a hand-tuned Three.js scene stay below 10×.

## Starting constraints and references

- The local Windows installation passed native and WebAssembly builds on [Blood 0.0.30](https://github.com/anomalyco/blood/releases/tag/v0.0.30). The LLVM bin directory now includes `wasm-ld`. See [Blood's target guide](https://github.com/anomalyco/blood/blob/v0.0.30/docs/targets.md).
- [blood-web](https://github.com/anomalyco/blood-web) targets the same Blood release. Its [WebGL2 adapter](https://github.com/anomalyco/blood-web/blob/dev/js/blood-gpu.js) currently requests `depth: false`. Start with a dedicated canvas and a small host. Revisit sharing the adapter once it supports depth testing and readback.
- The [Blood package guide](https://github.com/anomalyco/blood/blob/v0.0.30/docs/guide/packages.md) covers dependency locks and capabilities. Keep the scene core free of host access. Restrict file and process access to the runner and tooling. Building a scene executes project code, so use trusted projects or an isolated environment.
