# Procedural geometry against Three.js r188

Run `npm run test:procedural` after [developer setup](../README.md#develop-the-package). Open `out/procedural-comparison/index.html` for the paired renders and amplified RGB error maps. The same directory contains `results.json` and the PNGs. Use `node tools/test-procedural.mjs --chrome` to repeat the comparison in installed Chrome.

The [Blood probe](../tools/procedural_probe.blood) builds public meshes in WebAssembly. [The browser test](../tools/test-procedural.mjs) independently constructs the corresponding Three.js geometries. They share a 240 × 240 viewport, perspective camera, directional lighting equation and black background. The meshes have separate attribute and index buffers.

## Test fixtures

These counts and bounds matched on the Radeon 780M. Each pair had zero pixels differing by more than one RGB level. Bounds are the inclusive extrema of the generated positions, in meters.

| Fixture | Vertices | Triangles | Minimum XYZ | Maximum XYZ |
| --- | ---: | ---: | --- | --- |
| Plane, 3 × 2 segments | 12 | 12 | −1, −0.5, 0 | 1, 0.5, 0 |
| Box, 2 × 3 × 1 segments | 52 | 44 | −1, −0.75, −0.5 | 1, 0.75, 0.5 |
| Ring, 16 segments | 34 | 32 | −1, −1, 0 | 1, 1, 0 |
| Circle, 16 segments | 18 | 16 | −1, −1, 0 | 1, 1, 0 |
| Torus, 12 × 32 segments | 429 | 768 | −1.25, −1.25, −0.25 | 1.25, 1.25, 0.25 |
| Sphere, 16 × 8 segments | 153 | 224 | −1, −1, −1 | 1, 1, 1 |
| Capped cylinder, 16 × 3 segments | 134 | 128 | −1, −1, −1 | 1, 1, 1 |
| Capped cone, 16 × 3 segments | 101 | 96 | −1, −1, −1 | 1, 1, 1 |
| Square with square hole | 8 | 8 | −1, −1, 0 | 1, 1, 0 |

## Checks

Counts must match exactly. Position, normal and UV components, bounds and 33 cubic Bézier samples must match within 0.00001. The hole fixture allows different vertex ordering. The shaded comparison allows up to four pixels differing by more than one RGB level, with a maximum mean error of 0.03 levels over the full image. Each error-map pixel shows the largest RGB channel difference multiplied by 16, capped at 255.

The [drawing suite](drawing.md) tests line joins, depth, sizes and picking. The [asset suite](assets.md) checks caching, failures and loading. Run `npm run test:examples` for screenshots of the four standalone pages and a byte-for-byte screenshot comparison of the embedded and hosted mesh. It writes to `out/example-tests/`.

The [coverage matrix](parity/r188.tsv) lists experimental implementations and remaining work. Filter #9 for generators, curves and drawing, #10 for resource loading, #28 for font loaders and #32 for geometry modifiers. These examples exercise a subset of the r188 interfaces.
