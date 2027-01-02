# Inspect visibility at a specific frame

Use [the CLI](cli.md) from a development checkout with Blood and Playwright installed. Only compile trusted scene code.

```sh
node tools/cli.mjs inspect tests/fixtures/timeline --id panel --visibility --time 0.6 --size 320x240 --json
node tools/cli.mjs render tests/fixtures/timeline --id panel --time 0.6 --previous-time 0 --size 320x240 --passes color,id,depth,normal,material,shadow,motion --out out/shutter --json
```

The [shutter fixture](../tests/fixtures/timeline/scene.blood) covers the entire panel at zero seconds. At 0.6 seconds the isolated panel covers 2,116 pixels. The shutter blocks 1,058 of them. By two seconds the entire panel is visible. Add `--pose quarter` or change the aspect ratio to repeat the measurement from another view.

## Read the measurements

`inspect --id NAME --visibility` returns one mesh, the camera used for capture and the `visibility` report without saving images. Plain `inspect` remains a native geometry query. Use `render --id NAME` to include the same report in the JSON response and `manifest.json`. The separate `--require-visible NAME` assertion fails when no ID pixels are visible. Measuring a hidden target is a successful query.

| Field | Meaning |
| --- | --- |
| `screen_bounds_px` | Pixel bounds of the isolated mesh **inside the viewport**, with origin at the top left. Left and top are inclusive. Right and bottom are exclusive. Null if the isolated pass has no pixels. |
| `camera_distance_m` | Distance from the current eye to the model origin, in meters. |
| `projected_pixels` | Pixels covered when drawing just that mesh at the same pose, time, aspect and clipping planes. |
| `visible_pixels` | Pixels of that silhouette where the full opaque ID pass names the target. |
| `visible_fraction` | Visible pixels divided by projected pixels, or null when the denominator is zero. |
| `viewport_coverage` | Visible pixels divided by viewport width times height. |
| `blockers` | Frontmost competing IDs inside the isolated silhouette, sorted by descending pixel count. A pixel counts once, even if several meshes are in front. |

`frustum` tests the transformed vertices against the six clip planes. A target wholly outside a plane is `offscreen`. A tiny, edge-on or corner-crossing mesh with no raster samples reports `no_samples`. A nonempty silhouette reports `occluded`, `partial` or `visible`. When a fully visible silhouette crosses a plane the status is `clipped`. Check `frustum: "crossing"` for simultaneous clipping and occlusion.

The CLI supports opaque diffuse and unlit primitives from `Scene`. Use a mesh ID, since groups have no ID pixels. The diagnostic renderer reports `visibility.unsupported` for unsupported mesh or material descriptors. It cannot inspect a separate `PassPlan`, custom vertex animation, alpha-blended materials or an interactive application's input history.

## Sample a timeline

Provide `pub fn scene_at(time_s: f32) -> Scene` in the same file as `pub fn scene() -> Scene`. Make the latter return `scene_at(0.0)` for a consistent startup frame. The runner samples the pure function in Wasm at the requested nonnegative seconds. Each capture can seek independently. Without that function the report says `timeline: "static"` and time has no effect on geometry. Camera poses remain available in both cases.

## Decode the PNGs

Only requested debug passes run. They draw to a separate WebGL2 context after the standard color and ID readbacks. Read bytes directly without sRGB conversion. Let `N = R * 65536 + G * 256 + B`.

| Pass | Encoding |
| --- | --- |
| `id` | Match RGB24 to `ids.json`. Zero is empty space. |
| `depth` | Linear view-axis depth in meters is `near + (N - 1) * (far - near) / 16777214`. Zero is empty space. Use the captured camera's planes. |
| `normal` | World-space XYZ unit vector in RGB. Decode each channel with `2 * byte / 255 - 1` and normalize. Ignore background using the ID pass. |
| `material` | RGB24 indexes `manifest.materials`. Identical shading models and base colors share a code within a capture. Zero is empty space. |
| `shadow` | Grayscale fraction of nine directional depth comparisons blocked, from 0 to 255. This estimates potential shadow coverage using a separate 1024² light-space depth map fitted to the scene. It leaves the original simple lighting unchanged. Unlit receivers and disabled directional lights return black. Very large scenes can reduce map precision. |
| `motion` | Displacement of the current surface point from its previous projection. X right and Y down. Pixels are `((N >> 12) - 2048) * width / 2047` and `((N & 4095) - 2048) * height / 2047`. Each component saturates at one viewport span. Zero marks background, a missing or changed shape, or a point behind the previous eye. |

The motion pass matches rigid meshes by ID and primitive type. It projects the same local point through both model and camera transforms. Prior occlusion is not tested. By default the previous frame uses the same pose and `max(0, time - 1/60)` seconds. Set `--previous-pose` and `--previous-time` with `--passes motion` to choose another pair. Both timestamps and poses are recorded in `manifest.motion`.

Run `npm run test:diagnostics` to verify the numbers, image encodings, clipping, timed motion and color and ID stability at fixed poses.
