# Fit an editable scene to a reference

Use this local prototype for a tabletop layout with separate upright boxes and balls. It generates a regular `scene.blood`, measures the rendered result and leaves the source available for another edit. No external model, API key, network upload or image texture is involved. Use the [development setup](guide.md#setup) with Playwright Chromium.

## Try it

From the project root, run these commands with fresh output directories.

```sh
node tools/cli.mjs reconstruct tests/fixtures/reconstruct/billiards.jpg --hints tests/fixtures/reconstruct/billiards.json --out out/pool --json
node tools/cli.mjs inspect out/pool --id orange --json
node tools/cli.mjs preview out/pool
```

Open `out/pool/review.html` locally. Drag the divider to compare the reference with the home view. Switch to **Second view** or **Object IDs** to inspect depth and labels. The comparison reads the original image from disk. Keep that file in place.

Open `out/pool/home/color.png` and `out/pool/quarter/color.png` to compare the two camera positions. Each directory also contains the ID image, ID mapping and capture manifest. The second view tests how the geometry looks off axis. The `preview` command starts a local viewer. Stop it before continuing in the same terminal.

Edit the X position of `orange` in `out/pool/scene.blood` to `0.020`. Keep the camera, the other ball and the reference unchanged. Remeasure with a different output folder.

```sh
node tools/cli.mjs reconstruct tests/fixtures/reconstruct/billiards.jpg --hints tests/fixtures/reconstruct/billiards.json --review out/pool --out out/pool-edit --json
```

Compare the two `report.json` files by object ID. Review compiles the specified Blood source and never overwrites it. Use trusted local scene code. Keep the original capture as a baseline. For a new fit, omit `--review`.

## Supply a local image

The CLI accepts PNG and JPEG up to 16 MiB, 16–4096 pixels per side and 4,194,304 pixels total. It uses the decoded aspect ratio and pixel dimensions in both views. On a plain background, try omitting `--hints`. The automatic path estimates background and ground from the top and bottom rows. It selects up to 16 high-contrast connected components that avoid the frame edge. It approximates round regions as spheres and others as boxes. Touching objects, shadows, clutter and similar colors can defeat this heuristic.

For tighter control, pass JSON like the [photo annotations](../tests/fixtures/reconstruct/billiards.json). All fields are optional. Coordinates in the image start at the top left and increase rightward and downward. Lengths in space are meters.

| Field | Meaning |
| --- | --- |
| `scale_m` | Nominal height of the largest object for initialization, from 0.001 to 1000. Defaults to 1. |
| `camera` | Supply any fixed `height_m`, `distance_m`, `pitch_deg` (positive down, −20 to 68) and `fov_deg` (vertical, 10 to 105). Height and distance range from 0.1–200 and 0.25–500 times the scale. |
| `objects` | One to 32 foreground labels. Use a unique ASCII identifier starting with a letter, with digits, hyphens or underscores allowed. The ID `ground` is reserved. Each object has one silhouette source. |
| `kind`, `height_m`, `depth_m` | Optional object hints. Choose `sphere` or `box`. Height fixes a diameter or box height. Only boxes take a depth. |
| `bbox` | Integer [left, top, right, bottom] with exclusive right and bottom. A sphere uses an ellipse proxy and a box uses a rectangle proxy. |
| `polygon` | Alternatively, 3–256 visible outline vertices as [x,y] pairs. |
| `mask` | Alternatively, an image path relative to the hints file. Red and alpha must both be at least 128 to mark a pixel. Use the reference dimensions and disjoint visible masks. |
| `landmarks` | Up to 128 correspondences. Pair `pixel` with a 3D `world` point for calibration, or an `object` ID and optional world-space `offset` from its center for independent review. |

The [solver](../tools/reference-fit.mjs) assumes a centered pinhole camera looking toward negative Z, a horizontal support at Y = 0 and no camera roll or yaw. Four or more well-spread world landmarks allow damped least squares to fit the free camera parameters. Include points at different heights and depths. Two or more known sphere diameters at different apparent scales can also constrain camera height and pitch. Otherwise the solver uses scale-based priors and a default 46° field of view. `fit.inferred` includes both estimates and defaults. Calibration residuals alone cannot validate a camera fitted to those same points.

The solver fits projected box corners or tangent rays to the silhouette bounds. A missing box depth starts at 70% of the smaller estimated face edge. For visible spheres, the [light fitter](../tools/reference-light.mjs) tests shared ambient and directional illumination. It samples rays within each label and uses a weighted median to estimate the diffuse tint under each candidate light. Boxes use median RGB. Generated solids rest on the ground with `place_on` constraints. A single view cannot recover absolute scale, hidden faces, reflectance or unique depth. Printed details, texture, reflections and secondary background objects require additional authoring. The ground and unlabelled regions are excluded from the score.

## Review criteria and measurements

- `silhouette_iou` measures intersection over union of the rendered ID pixels and reference label. Values closer to 1 are better. Check the label source. A bounding-box proxy is weaker evidence than an independent mask.
- `coverage_delta` is the signed change in visible pixels divided by image area. `color_mae` is mean absolute RGB channel error over the intersection, on a 0–255 scale. No overlap gives null. `center_delta_px` compares the projected 3D center with the reference mask centroid. Each landmark reports a separate projected point and error.
- The check rejects planes and solids thinner than 2.5% of their longest side. A passing scene requires a translated camera and at least one solid with eight visible pixels in each view and at least one pixel of relative motion between front and rear witness points. `depth_shift_px` measures this projected displacement. This establishes depth under the chosen virtual camera. Only another real photograph could confirm the unseen geometry.
- Use `ok` to check that renders and geometry checks succeeded. Set fidelity tolerances for the task. The prototype has no universal reconstruction quality threshold.

Run `npm run test:reconstruct` to reproduce the checks in [the test](../tests/test-reconstruct.mjs). The [synthetic reference](../tests/fixtures/reconstruct/synthetic/scene.blood) has a known 5.2 m camera distance. Using six projected landmarks and automatic segmentation recovered that distance within 0.001 m. The box and sphere scored 0.990 and 0.988 IoU. Tests require at least 0.90 and 0.95 respectively and check position, color, masks, invalid input and flat-scene rejection.

The [photograph](../tests/fixtures/reconstruct/billiards.jpg) is the 960 × 720 Wikimedia Commons preview of [Scattered billiards balls](https://commons.wikimedia.org/wiki/File:Scattered_billiards_balls.JPG) by Siddharth Patil, released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The two foreground polygons are hand annotations. The 57.15 mm diameters, camera distance and field of view are assumptions. The 960 × 720 fit produced these values in Chromium.

| Object | IoU | RGB error | Center landmark error | IoU after editing orange |
| --- | ---: | ---: | ---: | ---: |
| orange | 0.982 | 13.34 | 15.21 px | 0.735 |
| stripe | 0.968 | 41.45 | 4.09 px | 0.968 |

The earlier fixed light and median paint gave RGB errors of 25.87 for orange and 37.74 for stripe. The shared fit improved the large orange surface but increased error on the two-tone ball. A single diffuse color cannot reproduce its band or number.

The photo checks require initial IoU above 0.95, landmark error below 18 pixels and RGB error below 50 for both objects and below 18 for orange. The smaller move preserved the entire stripe report. A larger move to X = 0.014 m brought the nearer ball in front of the stripe, reducing the latter’s visible coverage despite its unchanged transform.
