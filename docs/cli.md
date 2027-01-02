# Repair a scene with the CLI

Run commands from the project root after [setup](guide.md#setup). Use a fresh copy for experiments. The example below leaves the original failing case in place.

```powershell
New-Item -ItemType Directory -Force out/practice
Copy-Item examples/pedestal/scene.blood out/practice/
node tools/cli.mjs inspect out/practice --id ball --json
node tools/cli.mjs validate out/practice --json
node tools/cli.mjs describe place_on --json
```

The initial validation exits 1. The ball's bottom is 0.1 m below the top of its support. Insert the following field into the returned `Scene` in `out/practice/scene.blood`. Keep the support assertion as an independent check.

```blood
placements: [center_on("ball", "pedestal"), place_on("ball", "pedestal")]
```

The resolver first builds world matrices and bounds. It applies [placement constraints](constraints.md) in dependency order, moving the subtree and updating ancestor bounds. The [shelf](../examples/shelf/scene.blood) combines distribution, relative spacing, front-edge alignment and facing. Inspect `related_ids` for objects involved in a conflict or cycle. Both IDs must have nonempty bounds and neither may contain the other. The base for `place_on` must be an axis-aligned box or plane. Use only `place_on` to keep an intentional horizontal offset.

```powershell
node tools/cli.mjs validate out/practice --json
node tools/cli.mjs render out/practice --pose front --require-visible ball --require-visible pedestal --out out/practice-front --json
node tools/cli.mjs render out/practice --pose quarter --require-visible ball --require-visible pedestal --out out/practice-quarter --json
```

Read the measured gap, tolerance and `over_support`. Confirm the pedestal still has its original world matrix and dimensions. Change the support height in a second copy and repeat without altering the ball. Each render reports visible pixels and saves an ID map beside the PNGs. A hidden mesh fails `--require-visible` with exit 1, even when its bounds are inside the frustum.

## Camera fitting

[The framed example](../examples/framed/scene.blood) uses a translated group containing a rotated child. The framing target can be any nonempty mesh or group.

```blood
framing: .Some(frame("assembly", 0.1))
in_frame: [frame("assembly", 0.1)]
```

The first line changes the camera. The second checks the authored projection. Each margin is a fraction of the viewport dimension per edge, from zero up to but excluding 0.5. The fitter aims at the bounds center and keeps the viewing direction, vertical field of view and clipping distances. It accounts for all eight corners and fits again when orbit or aspect changes. Manual zoom can intentionally crop the frame.

## Measure visibility

```powershell
node tools/cli.mjs inspect tests/fixtures/timeline --id panel --visibility --time 0.6 --size 640x480 --json
node tools/cli.mjs render tests/fixtures/timeline --id panel --time 0.6 --previous-time 0 --passes color,id,depth,normal,material,shadow,motion --out out/shutter --json
```

At this time the shutter hides half of the panel. The first command returns the measurements without writing images. The second saves PNGs and includes the same measurements in `manifest.json`. Use [the diagnostics guide](diagnostics.md) for the pixel conventions, material table and animation sampling.

## Repeat checks across views and time

```powershell
node tools/cli.mjs validate examples/framed --assert examples/framed/checks.json --json
```

Use an independent [assertion file](assertions.md) to test visibility, viewport coverage, contact, containment, separation and forbidden intersections. Read the failed rows in `assertions` for the view, timestamp, observed value and tolerance.

## Command reference

Use [compact queries and revision diffs](queries.md) for large scenes. Save two snapshots under different filenames and compare protected objects across the full scene. For incremental edits, see [live sessions](session.md).

| Command after `node tools/cli.mjs` | Purpose |
| --- | --- |
| `examples [query] --json` | Find syntax and scene paths by topic or keyword. |
| `describe frame --json` | Look up a specific helper or command. |
| `inspect examples/framed --json` | Inspect resolved geometry and fitted camera. Add `--id orb` for one object. |
| `query examples/shelf --parent books --fields id,color,position --limit 2 --json` | Page through selected fields, filters and hierarchy summaries. |
| `snapshot examples/shelf --out out/before.json --json` | Write a versioned snapshot. Add `--pixels` for a fixed view. |
| `diff out/before.json out/after.json --protect shelf --json` | Compare two snapshots and flag changed protected IDs. |
| `repair out/practice --protect pedestal --require-visible ball --json` | [Preview a reversible repair](repairs.md). Applying it requires the source revision and reviewed proposal. |
| `mcp --workspace out/practice --trust` | [Serve tools over stdio](mcp.md) for a reviewed scene. Saving requires a separate `--write` flag. |
| `session examples/shelf` | Start a local editor with revision checks, undo and rollback. |
| `validate examples/framed --json` | Run support and framing assertions for the authored scene. |
| `render examples/framed --size 480x960 --pose quarter --passes color,id --require-visible orb --out out/portrait --json` | Capture a portrait view and require visible pixels. |
| `inspect-runtime out/lighting/gallery/scene.html --time 0.5 --out out/frame --json` | [Inspect an offline pass page](inspector.md) with separate overlays and draw statistics. |
| `reconstruct tests/fixtures/reconstruct/billiards.jpg --hints tests/fixtures/reconstruct/billiards.json --out out/pool --json` | [Fit editable solids](reconstruct.md) and inspect two views and per-object errors. |
| `optimize examples/framed --fps 60 --max-error 0 --out out/plan.json --json` | Compare [renderer plans](optimizer.md) with exact colors and picking IDs. |
| `render examples/framed --plan out/plan.json --out out/planned --json` | Recheck the plan and capture the matching view. Omit `--plan` to restore the original. |
| `preview examples/framed` | Start the interactive viewer. Use its renderer buttons to compare the same view. |

Run `--help` for flags. JSON commands write a single [versioned response](schemas/report-v1.json). Exit 0 means success, 1 means a scene or assertion failure, and 2 means input, compilation or runtime failure. Render and validate check separate conditions. A successful capture alone does not establish correct support.
