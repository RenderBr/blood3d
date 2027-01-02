# Scene layers

Use `blood3d.layers_html` to attach selectable labels, perspective signs and vector paths to a Blood scene. The generated page runs offline in a browser with WebGL2. A native Blood program can validate the plan and write the page without a DOM, Node.js or a server.

## Try Harbor lines

From a checkout on Windows, run the [harbor example](../examples/browser/layers/main.blood).

```powershell
./examples/browser/build-example.ps1 -Example layers
Start-Process ./out/layers/gallery/scene.html
```

Drag the canvas or focus it and use the arrow keys to orbit. Use `+` and `-` to zoom. Home resets the camera. Select a label with a pointer or use Tab and Enter or Space. Escape dismisses the detail. Toggle labels and paths separately. **Save SVG** downloads the visible annotations at the current camera pose.

## Author in Blood

In your scene builder, use the same node IDs as the scene. This example expects a mesh named `boat` and a group named `harbor`.

```blood
let plan = blood3d.LayerPlan {
    tags: [
        blood3d.LayerTag {
            id:"name", node:"boat", text:"Freighter", detail:"Bound for East Point.",
            offset:blood3d.LayerPoint { y:1.3 }
        }
    ],
    paths: [
        blood3d.LayerPath {
            id:"route", node:"harbor", dashed:true,
            points:[blood3d.LayerPoint {}, blood3d.LayerPoint { x:3.0, z:2.0 }]
        }
    ]
}
std.sys.write_text("scene.html", blood3d.layers_html(move scene, plan)?)?
```

`plan.validate(report)` runs the same checks as export. IDs must be unique across all tags and paths. The limit is 1,024 entries and 65,536 path points in total. A path has at least two points. Coordinates must be finite, colors use RGB24, and path width is in CSS pixels in the interval (0, 128].

| Tag mode | Placement |
| --- | --- |
| `screen` (default) | Constant CSS pixel size centered at the projected anchor, like a CSS2DObject. |
| `surface` | A CSS3DObject-style plane on the node's local XY axes, with perspective and inherited transforms. |
| `sprite` | A camera-facing plane with the node's X and Y scale, like a CSS3DSprite. |

Offsets and points use local meters before the node's world transform. Mesh dimensions describe geometry and do not scale offsets. The two 3D modes use `meters_per_px` (default 0.01) before node scaling. Positions and widths stay in CSS pixels at all device pixel ratios.

A tag is hidden when its center leaves any of the six camera planes. The viewport clips the rest of its box. Paths clip each segment in homogeneous coordinates. Paths draw below tags, with higher `order` in front within each layer type. At equal order the closest tag wins, then later entries win ties. Paths retain declaration order on ties. DOM and SVG draw over geometry by default. For a mesh tag, `require_hit:true` shows it only if that node wins the WebGL object-ID test at the projected center. This enables a separate single-sample ID pass and a pixel read per tested anchor. A floating tag above a mesh can miss that test. Paths do not test depth.

## Integrate with a browser host

Write `blood3d.layers_module()` to a JavaScript module or import [the adapter](../web/layers.js) directly. Use a positioned host covering the same CSS rectangle as your canvas.

```js
import { createLayers } from './layers.js'

const layers = createLayers({
  host, plan,
  onActivate(tag) { status.textContent = tag.detail }
})
const visible = layers.render(camera, report.objects)
const annotations = layers.toSVG()
// When unmounting the viewer
layers.dispose()
```

Call `render` again on resize, camera changes and object motion. Pass column-major WebGL `view` and `projection` matrices and objects with `id` and `world`. Optional third and fourth arguments specify CSS width and height. For `require_hit`, provide a synchronous `hitTest({node,x,y,width,height})` returning a boolean. Coordinates start at the top left. The standalone page handles this automatically.

**Trust and accessibility.** Text and details remain plain text. A nonempty detail creates a native button with the label as its accessible name. Interactive elements consume pointer, click and keyboard events at their wrapper. Other annotations allow pointer input through to the scene. Tab order follows the plan. Use a live region for details. The bundled page supplies one.

For custom HTML, an application can supply `trustedContent(tag)` returning a fresh detached HTMLElement or nothing. This callback runs trusted application code. Use safe DOM construction, supply accessible names and keyboard controls, and clean up application listeners yourself. Never turn untrusted data into markup. The adapter removes its own elements and listeners on `dispose()`.

SVG output contains projected strokes and plain centered text at visible anchors. It omits scene geometry, perspective styling and arbitrary DOM. This is an annotation exporter. Full triangle rendering, HTML textures and XR interaction are outside its scope.

## Check parity

`node tests/test-layers.mjs` compares button bounds, pointer targets, SVG marker positions and path endpoints against the installed Three.js r188 add-ons at three camera and size combinations and device pixel ratios 1 and 2. It also exercises clipping, occlusion, inert text, keyboard input, teardown and the offline viewer. Add `--chrome` to run in installed Chrome.
