# Inspect a runtime frame

Use `inspect-runtime` on a **trusted local HTML export** built with this checkout. It runs the embedded program in a fresh Chromium page with network access disabled. Keep external dependencies embedded. The inspector works with pass pages, including glTF previews, the initial product configuration, baked rigs and multipass scenes. For a `scene.blood` folder use [inspect and render](diagnostics.md).

## Replay a material repair

Build the [lighting example](../examples/browser/lighting/main.blood) and capture its fourth draw. Use new output folders each time.

```powershell
./examples/browser/build-example.ps1 -Example lighting
$page = 'out/lighting/gallery/scene.html'
node tools/cli.mjs inspect-runtime $page --time 0.5 --id pass-0/draw-3 --out out/copper --json
```

Open `isolated.png` and check `runtime.draws[3].base_color` in `report.json`. To reproduce a black surface and restore its authored linear RGB, run these previews on the same page.

```powershell
'{"id":"pass-0/draw-3","base_color":[0,0,0]}' | Set-Content out/black.json -Encoding utf8
'{"id":"pass-0/draw-3","base_color":[0.96,0.34,0.13]}' | Set-Content out/copper.json -Encoding utf8
node tools/cli.mjs inspect-runtime $page --time 0.5 --id pass-0/draw-3 --patch out/black.json --out out/fault --json
node tools/cli.mjs inspect-runtime $page --time 0.5 --id pass-0/draw-3 --patch out/copper.json --out out/fixed --json
Get-FileHash out/fault/id.png,out/fixed/id.png
```

The color should change and the ID hashes should match. A patch can set `base_color` or `opacity` in [0,1] on one uniquely named built-in draw. Opacity also depends on the authored blend mode. The preview changes an in-memory copy. Persist the verified change in your Blood source or source material and rebuild. Never edit the exported HTML.

## Read the report

- Omit `--id` to list all draws. Imported primitives share their node ID. For hand-authored plans give each `PassDraw` a stable `id` or use its zero-based `pass-N/draw-M` fallback.
- Use `--pass N` to stop after a zero-based pass, retaining its dependencies and omitting subsequent passes and postprocessing. For example, `--pass 0 --id pass-0/draw-0` isolates the landscape texture in the [portal example](../examples/browser/passes/main.blood). Timings cover only the executed passes. Captures are scaled to the requested canvas size.
- `id.png` records the selected output pass before postprocessing. `visible_pixels` counts pixels for the whole RGB24 code. Earlier passes have null counts. A shared code groups draws together. `isolated.png` masks the composited color by the selected output codes. Transparent pixels retain their background contribution. Stereo or screen-space effects can shift color relative to IDs.
- Set `--helpers none` for clean captures, or select any comma-separated subset of `camera,grid,bounds,normals,lights,skeleton,textures,shadows`. The default is all. The separate `helpers.png` includes a top-down camera and light inset, world axes, bounds, sampled normals and joint markers where available. Overlays use the home camera and full canvas. Custom vertex displacements, sub-viewports and post effects can move pixels away from these projections.
- Inspect `runtime.bones` to find joint IDs, direct parents and world positions at the baked sample. For example, build `rigs` and inspect `out/rigs/gallery/scene.html` at 0.5 seconds with `--helpers skeleton` to see sample 12.
- `shadow-N.png` samples each actual directional or spot depth map in its native nonlinear or orthographic depth scale. Look up its pass, light index and clip matrix under `shadows`. `texture-N.png` previews bound 2D material maps. The previews are downsampled to at most 192 px, with up to 64 combined preview slots for texture selection. Cube, array and custom shader samplers have no preview.
- `stats` counts WebGL draws, triangles and linked programs on a separate first frame, including shadow and post passes. `resources` reports tracked WebGL allocations before drawing, at capture and after disposal. `timing` measures warmed color draws at the same time, excluding ID, helper and profiling hooks. It includes CPU submission and synchronized readback. `gpu_status` explains availability. GPU time is null when queries are unavailable, disjoint or incomplete. These diagnostic samples do not replace a benchmark run.

Defaults are 640x480, zero seconds and five timing samples. Use `--size WxH` (64–4096 per side), `--time seconds` (0–86400), `--samples N` (1–120) or `--chrome` for installed Chrome.

The [v1 report](schemas/report-v1.json) includes diagnostics with `code`, `object` and `hint`. Check embedded data for `runtime.asset`, rebuild tracks for `runtime.animation`, and read the compiler log for `runtime.shader`. `runtime.start` and `runtime.render` cover page and renderer failures. Exit codes are 0 for success, 1 for a failed inspection and 2 for invalid invocation. Run `npm run test:inspector` for the automated replay and negative cases.
