# Seeded assets and animated shorelines

Use [Coral Key](../examples/browser/island/main.blood) as a starting point for a small island. Each asset is a recipe with a stable ID. Change a seed to vary its appearance, move its origin to place it, or change a part color before building the render plan.

From a [development checkout](guide.md#setup), run `./examples/browser/build-example.ps1 island` and open `out/island/gallery/scene.html`. Drag to orbit. **Pause** freezes waves, clouds, the lamp and the palms. **IDs** shows the picking colors of all eleven parts.

## A minimal island

Save this as `main.blood` in a Blood application with the local blood3d dependency, an entry point of `gallery.main` and the application capability `.Fs`. Run `blood run --frozen`. The complete example adds another palm, a harbor lamp and a custom camera.

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let sand = blood3d.sandbar(blood3d.AssetSeed { id:"isle", seed:7 })?
    let summit = sand.info.anchor("summit")?
    let tree = blood3d.palm_tree(blood3d.AssetSeed { id:"tree", seed:12, origin:summit },3.0)?
    let sea = blood3d.ocean(blood3d.AssetSeed { id:"sea", speed:0.65 })?
    let sky = blood3d.sky(blood3d.AssetSeed { id:"sunrise", seed:93 })?
    std.sys.write_text("tree.json",std.json.encode(tree.info))?
    let plan = blood3d.seeded_plan([move sky,move sea,move sand,move tree])?
    let camera = blood3d.Camera {}
    camera.eye.z = 9.0
    camera.eye.y = 3.6
    camera.target.y = 1.7
    std.sys.write_text("scene.html",blood3d.passes_html(plan,camera,blood3d.Lighting {})?)?
}
```

## Recipe controls

All dimensions use meters. Positive Y points up. All inputs must be finite. `AssetSeed` accepts these settings.

| Field | Default | Meaning |
| --- | --- | --- |
| `id` | Required | Nonblank string without a slash, unique in the plan. |
| `seed` | 1 | Unsigned 32-bit integer. Independent samples control shape, variation or animation phase. |
| `origin` | (0, 0, 0) | World-space `Point3` with each coordinate in [−10000, 10000]. |
| `quality` | 1 | 0, 1 or 2 for coarse, medium or fine tessellation. |
| `speed` | 1 | Animation rate in [0, 8]. Zero holds that asset at its seeded initial pose. Sand is static. |
| `primary`, `accent` | Recipe defaults | Optional RGB24 integers such as `.Some(0x42af54)`. |

All constructors take `AssetSeed` first. Additional arguments below are positional with the listed defaults. All assets expose the `origin` anchor.

| Constructor | Parameters and supported ranges | Stable part names | Additional anchors | Primary / accent |
| --- | --- | --- | --- | --- |
| `palm_tree` | Trunk height 4 [0.5, 25], horizontal lean ratio −0.2 [−0.75, 0.75], tip sway 0.10 [0, height / 4] | trunk, fronds | crown | Bark / leaves |
| `ocean` | Square width 124 [2, 2000], wave amplitude 0.10 [0, 1] | waves | crest_limit | Deep / shallow water |
| `sky` | Dome radius 60 [5, 1000] | dome | zenith | Zenith / horizon |
| `sandbar` | Shore radius 4 [0.5, 100], summit height 0.6 [0.05, 10], stones enabled by default | sand, optional stones | summit, shore | Dry / wet sand |
| `street_lamp` | Height 2.4 [0.4, 12] | post, lantern, cap | light, top | Metal / light |

Keep the camera inside the sky sphere with its far plane beyond the dome. Use an ocean wide enough to reach the horizon. Center it near the subject for denser wave sampling. The built-in coastal pass accepts one sandbar and positions the directional shadow camera around it. Large or unusually tall compositions may need a wider shadow camera in the returned [PassPlan](passes.md).

## Query and edit

- `asset.info` is JSON-serializable. It contains the asset ID, seed, quality, anchors, bounds, parts, vertex count, triangle count and estimated geometry bytes. A part has a path like `tree/fronds` and a stable, nonzero 24-bit picking code derived from that path. Codes survive reordering, quality changes and seed edits. The plan rejects duplicate asset IDs and colliding codes.
- The bounds include the full swing of the fronds and vertical displacement of the ocean. The byte estimate uses 32 bytes per vertex, an extra 12 for the sand color attribute and 32-bit triangle indices. WebGL2 can use smaller indices. This estimate excludes JSON, shader programs and shadow textures.
- Use `asset.info.anchor("crown")?` for a placement point. The generated `asset.geometry[i]` matches `asset.info.parts[i]` in world space. Edit `tree.info.parts[1].color` to recolor the crown, or regenerate from the recipe to change its shape. Regeneration keeps bounds and costs synchronized.
- `sea.water_y(x,z,time)?` samples the analytic wave in world coordinates. The horizontal point must lie on the ocean square and the timestamp must be between 0 and 86400 seconds. The browser evaluates the same three waves at mesh vertices. Interpolated heights between vertices depend on tessellation. Shore foam is a visual approximation.
- Diagnostics identify the asset or part. Look for `asset.id`, `asset.quality`, `asset.range`, `asset.color`, `asset.anchor`, `asset.water`, `asset.parts`, `asset.code` and `asset.shore`. Resolve these before exporting.

## Offline behavior and tests

The [geometry generators](../src/seeded.blood) and [coastal shaders](../src/browser_seeded.blood) use original procedural geometry, colors and math. The palm motion adapts the weighted gusts from this repository's Trade Winds demo. There are no downloaded textures, image maps, external fonts or remote assets. The single HTML file embeds its runtime, mesh data and shaders. The gallery thumbnail is a capture of that render.

Run `blood test --frozen` for input checks and `npm run test:island` for the [native/Wasm comparison and browser checks](../tests/test-island.mjs). Add `-- --chrome` to test installed Chrome. The test compares all five generated meshes and metadata at seed 27, repeats generation, changes the seed, samples wave heights, and renders the coarse and fine island offline. Both views must show the same eleven picking codes, animated silhouettes, sky, sea and foliage. Open the two standalone exports at `out/island-test/gallery/coarse.html` and `out/island-test/gallery/scene.html`. The corresponding JPEG captures are in `out/island-test/`.
