# Drawing points, lines and sprites

The [star chart](../examples/browser/drawing/main.blood) combines 450 background stars, a dashed orbit, solid paths, independent segments and rotating camera-facing markers. From the root of this development checkout, use PowerShell to build an offline HTML page with Blood 0.0.30. Run `blood pkg fetch --frozen` first if the math dependency is missing from the local cache.

```powershell
./examples/browser/build-example.ps1 drawing
```

Open `out/drawing/gallery/scene.html` and use **Orbit** to see how the paths move behind the markers. **IDs** displays the picking pass. Screen-space widths stay constant during zoom.

## Author a drawing

A drawing contains an ordered list of opaque marks. Each `positions` array holds world-space XYZ triples in meters.

```blood
let route = blood3d.Drawing { marks: [
    blood3d.Mark {
        kind: "line", width: 5.0, color: 0x8de7ff, dash: 10.0, gap: 4.0,
        positions: [-1.0, 0.0, 0.0, 0.0, 1.5, 0.0, 1.0, 0.0, 0.0]
    },
    blood3d.Mark {
        kind: "sprite", width: 16.0, height: 16.0, angle: 0.785398,
        positions: [0.0, 1.5, 0.0], color: 0xff9362
    }
] }
let page = blood3d.drawing_html(route, blood3d.Camera {}, blood3d.Lighting {})?
```

| Kind | Interpretation | Picking |
| --- | --- | --- |
| `points` | A disc at every position. Width sets the diameter. | One ID per point |
| `sprite` | A camera-facing rectangle at each position. Height defaults to width. A positive angle rotates counterclockwise in radians. | One ID per rectangle |
| `line` | One continuous polyline through at least two positions. Repeat the first position to close it. | One ID per polyline |
| `segments` | An independent line between each consecutive pair of positions. | One ID per pair |

- Sizes, dash, gap and phase use CSS pixels. For a detached or offscreen canvas without layout dimensions, the renderer uses drawing-buffer pixels. The default width is 2 and the default RGB24 tint is white. The renderer uses the supplied lighting background and draws unlit marks.
- Lines have round caps and round joins. Set both `dash` and `gap` to positive lengths for a dashed stroke. The pattern uses the projected distance plus `phase`. The dash counter continues through polyline vertices and restarts for independent segments. Lines crossing the camera near plane are clipped before projection.
- `drawing.validate()?` checks coordinates, dimensions, styles, vertex counts and the 24-bit picking limit. `drawing_html` performs the same check before embedding the descriptor. It exports the drawing on its own canvas. The built-in sprites are solid rectangles. Textured sprites, world-unit strokes and configurable bevel or miter joins remain outside this API.

## Inspect a triangle mesh

Pass a [Geometry](mesh.md) value to `blood3d.wireframe(mesh, 2.0, 0x91d4e6)?` to get a drawing of all triangle edges. The conversion reads the underlying positions before instance offsets or draw filters. Each distinct pair of vertex indices appears once, including interior diagonals. Coincident positions with different indices keep separate edges. This preserves split seams and independent unindexed faces. The returned drawing is a snapshot. Rebuild it after editing the mesh.

## Use the browser renderer directly

```js
import { makeDrawingRenderer } from './web/drawing.js'

const renderer = makeDrawingRenderer(canvas, drawing, { lighting })
renderer.draw(camera, true)
const gl = renderer.gl
const pixel = new Uint8Array(4)
gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
const hit = renderer.pick((pixel[0] << 16) | (pixel[1] << 8) | pixel[2])
renderer.draw(camera)
```

Supply a JSON drawing and a camera with column-major `view` and `projection` matrices. Read the ID pass before the browser presents the frame. Here `x` and `y` are drawing-buffer coordinates measured from the lower left. A hit returns `{mark, index}`, both zero-based, or `null` for background. The same fragment coverage and depth comparison apply to both passes. Nearer marks win and later marks win exact depth ties. Call `renderer.dispose()` when the canvas owner is finished.

The [WebGL2 tests](../tests/test-drawing.mjs) check picking against every shaded pixel at 1× and 2× drawing-buffer scales. They also check near-plane clipping, perspective size, dashed corners after resize, joins, depth and recovery after context loss. Run `node tests/test-drawing.mjs` after [developer setup](guide.md#setup). Append `--chrome` to use installed Chrome.
