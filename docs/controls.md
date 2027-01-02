# Navigate and edit objects

The [controls example](../examples/browser/controls/main.blood) starts in drag mode. Pull the coral sphere away from the turquoise box, then switch to **Orbit** and drag to inspect the result. **Reset** restores the camera and clears the selection. Reload the page to restore the original model matrices.

With Blood 0.0.30 and the locked dependency in the compiler cache, run this from the repository root in PowerShell.

```powershell
./examples/browser/build-example.ps1 controls
```

Open `out/controls/gallery/scene.html` in a WebGL2 browser. The page includes the runtime and works offline. You can add the same controls to a Blood scene with this export.

```blood
let page = blood3d.controls_html(move scene,blood3d.ControlOptions {
    mode: "map", secondary: "orbit", middle: "dolly",
    ortho_height: 6.0, speed: 4.0,
    bindings: blood3d.ControlKeys { forward: 90 }
})?
std.sys.write_text("scene.html",page)?
```

The gallery needs `std.sys.Fs` and handles `blood3d.Diagnostic` and `std.sys.IoError`. Set `ortho_height` to the vertical span in world units, or leave it at zero for perspective. Changing this value changes the projection used by both drawing and picking.

## Inputs

The primary button and a single finger use `mode`. Middle and right buttons use `middle` and `secondary`. Their respective defaults are `orbit`, `dolly` and `pan`. The first press selects the frontmost visible draw by its rendered ID. Pressing an empty area clears the selection.

| Mode | Behavior |
| --- | --- |
| `orbit` | Rotate about the target with a fixed up direction and limited elevation. |
| `pan` | Move the eye and target parallel to the image plane. |
| `map` | Move across a plane perpendicular to the up direction. |
| `dolly` | Drag down to move away. Orthographic cameras change zoom. |
| `drag` | Translate the selected object parallel to the image plane at the object's depth. |
| `transform` | Set `transform` to `rotate` (default), `translate` or `scale`. Rotate and uniform scale preserve the model origin. Drag up to enlarge. |
| `first-person` | Drag to look. Forward motion stays level. |
| `fly` | Look and move in local camera axes. Q and E roll the camera. |
| `trackball` | Rotate the eye and up vector freely around the target. |
| `arcball` | Rotate around the target using points on a virtual sphere centered on the viewport. |
| `pointer-lock` | Primary click requests browser pointer lock. Relative mouse motion turns the camera. Escape releases lock. Browser permission and a user gesture are required. |

Two fingers pan using the midpoint and zoom using their separation. Map mode keeps this pan on the ground plane. The wheel zooms in any mode. Arrow keys orbit while the canvas has focus.

First-person, fly and pointer-lock modes use W/S to move forward/back, A/D to strafe, and Space/Shift to rise/fall. Set `bindings` with distinct keyboard codes from 1 to 65535. Its fields are `forward`, `back`, `left`, `right`, `rise`, `fall`, `roll_left` and `roll_right`. The example above uses Z for forward. `speed` defaults to 3 world units per second. `sensitivity` defaults to π radians per full viewport drag for yaw and pitch.

## Integrate with an application

`blood3d.Controls.new(camera,options)?` validates the settings and creates host-free state. Feed it the same [Input](interactive.md) records used by a Blood player. Call `controls.input(event)` for each record and present a new frame from `controls.view()` when it returns true. The view is optional. Use `Resize` with positive width and height, normalized pointer coordinates measured from the top left, a stable nonnegative pointer ID per contact and a `Tick` with elapsed seconds for held keys.

For native picking, pass the current view and pixel coordinates to `blood3d.screen_ray(view,viewport,x,y)?`. Resolve the first hit from `ray.graph(graph)?` to your draw index. Before sending the first down event, copy that draw's world matrix to `controls.model` and supply the index as `event.picked` (−1 for a miss). Apply changes to `controls.model` to the draw at `controls.selected` while dragging. For parented nodes, convert the edited world transform back to local space using the inverse parent matrix. The standalone page edits individual rendered draws. It has no axis gizmos, snapping or parent hierarchy editor.

Use `controls.look(dx,dy)` for relative motion normalized by viewport width and height. `controls.dolly(factor)` moves closer with factors between zero and one and farther away with larger factors. `controls.cancel()` releases held input. `controls.dispose()` disables further updates and makes `view()` return `.None`.

### Browser adapter

The standalone page exposes `window.blood3dControls`. An existing browser host can import [createControls](../web/controls.js) and call `createControls(canvas,instance,options)` with the initialized geometry Wasm instance, a resolved `camera` and the settings above. Its `control_step` export runs the same Blood implementation. The host can provide these callbacks.

| Callback | Contract |
| --- | --- |
| `pick(u,v,frame)` | Return `null` or `{index,matrix}` with a column-major world matrix. Coordinates are normalized from the top left. |
| `change(index,matrix)` | Call `renderer.setMatrix(index,matrix)` before rendering with [dynamic batching](graph.md#apply-a-transform-edit-in-a-browser). Use `dynamic:true, trackedTransforms:true` to skip scanning unchanged instances. |
| `draw(frame,selected)` | Render on initialization, resize and subsequent changes. The frame includes view and projection matrices, eye, target, up and zoom. |
| `onInput(record)` | Save input records, including the pick and model on a hit. Replay with `input(record)` from the same starting scene, viewport and settings. Record mode changes separately. |
| `lockError(error)`, `fail(error)` | Handle denied pointer lock and fatal host errors respectively. |

Use `setMode(name)`, `setTransform(name)`, `dolly(factor)` and `reset()` to control a session. Call `dispose()` before removing the canvas or freeing the Wasm instance. It removes listeners, stops scheduled motion, releases capture and pointer lock, restores touch and focus attributes and frees the controller allocation.

[Browser tests](../tests/test-controls.mjs) replay a pinch and a mouse pick in both projections, compare WebGL IDs with Three.js ray hits and test edits and teardown. A trusted click requests pointer lock in Chromium before checking relative motion and disposal. [Blood tests](../src/controls_tests.blood) exercise the same gesture with scene graph ray hits.
