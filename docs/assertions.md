# Repeatable scene assertions

Keep acceptance checks in a separate [versioned JSON file](schemas/assertions-v1.json). The same file can test successive edits to a scene. Run from the project root after [setup](guide.md#setup).

```powershell
node tools/cli.mjs validate examples/framed --assert examples/framed/checks.json --json
```

This [example](../examples/framed/checks.json) checks the fitted orb in four views and also measures its contact with the base. For an animated scene, add sample times in seconds. This example works with the [moving shutter](../tests/fixtures/timeline/scene.blood).

```json
{
  "schema_version": 1,
  "poses": ["home"],
  "sizes": ["320x240"],
  "times": [0, 0.6, 2],
  "checks": [
    { "kind": "visibility", "object": "panel", "min": 0.5 },
    { "kind": "coverage", "object": "panel", "min": 0, "max": 0.1 },
    { "kind": "separation", "object": "panel", "reference": "shutter", "min": 0.45, "tolerance": 0.001 }
  ]
}
```

The panel fails visibility at 0 s. It passes exactly at the threshold at 0.6 s and reaches 100% at 2 s.

## Measurement rules

Each check accepts an absolute `tolerance` in the reported units. Both ends of a range are inclusive. A value passes when it lies between `min - tolerance` and `max + tolerance` where those endpoints exist. Default tolerances are **0** for pixel fractions and **0.001 m** for bounds. Set zero for exact comparisons.

| Kind | Inputs beyond `object` | Observed value and requirement |
| --- | --- | --- |
| `visibility` | `min` | Visible mesh pixels divided by pixels drawn in isolation inside this viewport. At least `min`. If the isolated mesh draws no pixels, the value is null and fails even at zero. |
| `coverage` | `min`, `max` | Visible mesh pixels divided by all viewport pixels. Must fall within the range. An offscreen mesh has zero coverage. |
| `contact` | `reference` | Signed bounds gap must equal zero within tolerance. Any touching faces, edges or corners count. Use `Scene.supports` to check vertical support and the horizontal center. |
| `containment` | `reference` | Minimum inward distance from the six reference faces to corresponding object faces must be at least zero. |
| `separation` | `reference`, `min` | Signed bounds gap must be at least `min` meters. |
| `no_intersection` | `reference` | Signed bounds gap must be at least zero. Touching is allowed. |

Bounds checks use resolved, world-axis-aligned boxes of nonempty meshes or groups. The gap measures shortest Euclidean distance between disjoint boxes. Penetration is negative and measures the shortest axis translation to contact. Rotated and curved surfaces and empty spaces inside groups can give different results from exact geometry tests. Blood code can call `bounds_relation(object_bounds, reference_bounds)` to get the same `gap_m` and `clearance_m` values.

Pixel checks use opaque box, sphere or plane mesh IDs and the [diagnostic pixel conventions](diagnostics.md). A clipped mesh can still have visibility 1. Combine coverage with visibility or add `in_frame` for the authored view. Each view shares one ID pass. Only visibility adds a target-only pass per distinct mesh. No color or debug images are saved. Bounds-only suites use the native Blood runner without Chromium or Wasm.

## Sampling and failures

The default sample uses `home`, `640x480` and 0 seconds. Pixel checks run at every combination of pose, size and time. Use `home`, `front`, `quarter` or `side` and dimensions from 1 through 4096. Times must be finite nonnegative values representable as Blood f32. The runner samples `scene_at(time_s)` when present and otherwise uses `scene()`. Bounds are view independent and produce one row per time with null pose and size.

The [v1 response](schemas/report-v1.json) retains the original scene diagnostics and support measurements. Filter `assertions` for `ok: false`. Each row names the object and optional reference, time in seconds, pose, size, method, units, expected interval, tolerance and observed value. Missing IDs and empty bounds fail with null observations. Exit 0 means every check passed, 1 means a scene or check failed and 2 means configuration, compilation or runner failure.

Try these intentional failures with the [sliding screen](../tests/fixtures/assertions/scene.blood).

```powershell
node tools/cli.mjs validate tests/fixtures/assertions --assert tests/fixtures/assertions/portrait.json --json
node tools/cli.mjs validate tests/fixtures/assertions --assert tests/fixtures/assertions/mid-clip.json --json
```

The first passes at 320×240 and fails at 240×320 when the marker leaves the frame. The second passes at both endpoints but fails at 1 s when the screen hides the panel.
