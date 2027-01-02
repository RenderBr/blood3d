# Review a scene repair

Run `repair` on a trusted local scene after [setup](guide.md#setup). The default dry run compiles an isolated copy, measures the problem, tests a one-coordinate change and returns the exact replacement. The original source stays untouched until you approve the proposal.

## Fix a support violation

Use a new folder to keep the failing [pedestal](../examples/pedestal/scene.blood) fixture intact. These commands use PowerShell.

```powershell
$scene = "out/pedestal-" + [guid]::NewGuid()
New-Item -ItemType Directory $scene
Copy-Item examples/pedestal/scene.blood $scene
$checks = @('--protect', 'pedestal', '--protect', 'camera', '--require-visible', 'ball')
$plan = node tools/cli.mjs repair $scene @checks --json | ConvertFrom-Json
$plan.findings
$plan.patch
$plan.before.measurements
$plan.after.measurements
```

The ball penetrates the pedestal by 0.1 m. The proposal changes only the ball's Y coordinate from `1.4` to `1.5`, closing the gap to zero. A positive gap means the object floats above its support. The support assertion remains in the source.

After reviewing the change, use the same options and both hashes.

```powershell
node tools/cli.mjs repair $scene @checks --apply --revision $plan.revision --proposal $plan.proposal --json
node tools/cli.mjs validate $scene --json
node tools/cli.mjs repair $scene @checks --json
```

The last check returns `clean` with an empty patch. Apply changes `scene.blood` directly. A [live session](session.md) loaded from that source must rebuild. Older saved overlays belong to the previous source revision.

## Check a hidden subject

```sh
node tools/cli.mjs repair tests/fixtures/hidden --require-visible target --protect target --protect camera --pose front --pose quarter --size 640x480 --json
```

The isolated target covers pixels in the front view. The full scene shows the screen at those pixels. The planner tries moving the screen horizontally and verifies both viewpoints. Protecting the screen as well blocks the proposal. A target with no isolated samples yields insufficient evidence for an occlusion repair.

Repeat `--require-visible` for each mesh that needs at least one pixel. Repeat `--pose` for each required view. The defaults are front and quarter at 640 × 480. Supply `--assert checks.json` to enforce [independent constraints](assertions.md) at their own poses, sizes and times. For example, a `no_intersection` assertion can request a correction even without an authored support relationship.

```json
{
  "schema_version": 1,
  "checks": [
    { "kind": "no_intersection", "object": "prop", "reference": "wall" },
    { "kind": "visibility", "object": "prop", "min": 0.75 }
  ],
  "poses": ["front", "quarter"]
}
```

## Safety and evidence

- `revision` is the SHA-256 of the exact UTF-8 source. `proposal` also binds the checks and proposed replacement. Apply recomputes the proposal, reruns the checks and verifies the source again before an atomic rename. Concurrent repair writers share a lock. Keep other editors idle during apply.
- Failed candidates are discarded before publication. The edit must preserve the camera, lighting, other object records and every previously visible mesh in the tested views. A protected ID cannot move. The camera is always protected.
- To reverse an applied edit, first check that the current file still matches `result_revision`. At the reported one-based line, restore the exact `from` literal in place of `to`. The zero-based `offset` counts UTF-16 code units. Verify the resulting source hash matches `revision`. Preserve subsequent edits separately if the file has changed.
- The planner tests a single decimal component of an explicit `math.Vec3.new` position on a static root mesh. It tries a vertical support correction, a bounds-based spacing change or a lateral move of the main blocker. Bounds approximate geometry. The solver does not search arbitrary camera moves, hierarchies, time-dependent expressions or multi-object edits. Prefer a [placement relationship](constraints.md) when the support itself may move.
- In the [v1 report](schemas/report-v1.json), `findings` distinguish measured violations from insufficient evidence. Errors are signed differences from the requested boundary in meters, pixels or fractions. `affected` lists changed object records. `before` and `after` record checks and view measurements. A blocked proposal explains constraints that failed in `diagnostics`. This describes the tested candidates and cannot prove that every possible scene edit is impossible.

Exit 0 means `clean`, `proposed` or `applied`. Exit 1 means `blocked` or `insufficient`. Exit 2 covers malformed options, stale revisions, build errors and runtime failures. Run `npm run test:repairs` for the integration tests.
