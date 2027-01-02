# Optimize a scene against a budget

Use `optimize` on a trusted Blood scene folder. It measures alternatives on the current WebGL2 adapter and never rewrites the scene. The command defaults to Playwright Chromium. Add `--chrome` to use installed Chrome and check the adapter in the report before interpreting timings.

```sh
node tools/cli.mjs optimize tests/fixtures/timeline --pose front --pose quarter --size 240x180 --time 0 --time 0.6 --buffer-bytes 800 --max-error 0 --out out/motion-plan.json --json
node tools/cli.mjs render tests/fixtures/timeline --pose quarter --size 240x180 --time 0.6 --plan out/motion-plan.json --out out/motion-optimized --json
node tools/cli.mjs render tests/fixtures/timeline --pose quarter --size 240x180 --time 0.6 --out out/motion-original --json
```

Choose a new report filename for each run. Omitting `--plan` restores the original path. Apply checks the source revision, plan checksum, pose, viewport, time, color tolerance and every ID pixel again. The checksum detects accidental edits. Only use plans from a trusted source. Performance depends on the current device and load.

## Interpreting a report

- Set `--fps 60` or `--frame-ms 16.67` for a frame target. Choose `--metric sync` (default), `cpu` or `gpu`. A memory target can be used alone or alongside a time target.
- `--buffer-bytes` covers estimated resident vertex, index and instance buffers, including lazily created fast-path tiers. It excludes browser memory, shader programs, framebuffer storage, temporary comparison buffers and driver overhead.
- `--max-error` is the largest allowed absolute RGB channel difference on the 0–255 scale. It defaults to zero. Any picking ID mismatch disqualifies a candidate. Every measured pose, time and viewport must pass.
- Supply `--assert checks.json` for [independent scene checks](assertions.md). A failed assertion blocks planning. Its views join the profiling set. The plans keep source geometry and the isolated visibility pass intact. Comparing every ID pixel preserves per-object coverage and visible counts.
- Three warmups precede each measurement. `--samples` accepts 3–240 frames per fixed view and defaults to 20. Submission measures the CPU draw call. Synchronized timing includes a blocking one-pixel readback. GPU timer queries are separate. Missing, incomplete or disjoint timers yield null and cannot satisfy a GPU goal.
- `optimization.choice.met` records whether the budget was met. The optimizer keeps the original if it qualifies. Otherwise it chooses the lowest worst-view p95 among eligible alternatives, or the lowest peak buffer estimate for a memory-only target. No eligible alternative means the original stays active and `met` is false. A successful evaluation can return an unmet target.
- `before` and `after` summarize peak buffer bytes and the worst per-view p95 in milliseconds. Candidate rows retain raw samples, draw calls, triangle counts, setup time, color errors and ID changes. Profiling measures repeated draws of each snapshot. It excludes animation sampling, compilation, upload setup, screen presentation and plan verification. `evaluation_ms` covers the browser search. `total_ms` includes validation, compilation and browser startup.

The built-in Scene paths compare compatible instancing, direct draws, paired batches, omission of unused fast-path resources, fixed-view culling, duplicate opaque geometry and the motion shader with projected sphere detail. A strategy unsupported by any requested view is skipped with a reason. These primitive scenes contain neither texture inputs nor shadow maps. The report explicitly skips texture compression and shadow resizing for them. Custom pass graphs and imported asset packages use separate renderers.

## Use from a Blood package

Replace a call to `blood3d.html(move scene)` with the following in a function that can fail with `blood3d.Diagnostic`.

```blood
let budget = blood3d.FrameBudget { frame_ms: 16.667, buffer_bytes: 1048576, samples: 20 }
let page = blood3d.budget_html(move scene, budget)?
```

The self-contained page profiles its initial view locally. Inspect `window.blood3dOptimization.report` and `.active`, or call `.restore()` to release the alternative. Orbit and viewport changes restore the original automatically. The ordinary HTML export incurs no profiling cost. Agents can use [scene.optimize](mcp.md) and pass the saved report to `scene.render`.

## Reproduce the checks

Run `npm run test:optimizer` or `npm run test:optimizer -- --chrome`. The [test](../tests/test-optimizer.mjs) uses unchanged scenes outside the rendering benchmark suite. It writes a new `out/optimizer-*/` directory. In a Chrome run on a Radeon 780M, the moving shutter at two times and two poses needed 2,840 bytes at baseline and 648 for direct draws. All color and ID pixels matched. With eight samples per view, the browser evaluation took 469 ms and the overall call took 2,248 ms. The synchronized p95 increased from 1.255 to 1.270 ms. This was a memory-only goal. On the framed scene a one-byte budget left the original 43,152-byte renderer in place after a 154 ms evaluation. These small samples illustrate overhead and tradeoffs on one machine.

## Profile texture and shadow costs

For the [pass renderer](passes.md), use the browser module [pass-budget.js](../web/pass-budget.js) from a checkout. Pass the same portable descriptor and camera matrices used by `makePassRenderer`. This separate API takes deterministic pass plans without a post chain.

```js
import { optimizePassViews } from './pass-budget.js'
import { makePassRenderer } from './passes.js'

const views = [0, 0.6].map(time => ({ width: 640, height: 480, time, camera }))
const { report, plan, original } = await optimizePassViews(canvas, descriptor,
  { buffer_bytes: 1048576, max_error: 0, samples: 20 }, views, { lighting, loaded })
const renderer = makePassRenderer(canvas, plan, { lighting, loaded })
console.log(report.choice, report.before, report.after)
```

`plan` is the measured descriptor. Dispose the renderer and recreate it with `original` to revert. The optimizer never edits the input. Reprofile when camera, time range, assets or viewport change. Run application-specific assertions on the original before calling this browser API. The CLI's scene assertion file applies to built-in scenes only.

The candidates pack linear occlusion into R8, quantize RGBA32F to RGBA8, halve each shadow map dimension or combine both changes. This is channel and precision reduction. It does not encode block-compressed texture formats. Each candidate must preserve every picking pixel and meet the same color and p95 requirements as a scene plan.

Here `buffer_bytes` covers the managed subset of simple inline 2D RGBA8 and RGBA32F textures without mipmaps or premultiplication, their packed replacements and four bytes per shadow texel. Supply `fixedBytes` alongside `lighting` to reserve space for geometry, framebuffers, external images, other textures and other fixed costs. Estimates count shared descriptors once per format and omit driver padding.

Run `npm run test:pass-budget` to reproduce a two-view check. Packing the 16 × 16 occlusion map reduced estimated managed bytes from 17,408 to 16,640 with exact colors and IDs. Reducing the 64 × 64 shadow map to 32 × 32 changed a channel by 142 on the test machine, so the zero-error plan rejected it.
