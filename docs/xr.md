# Stereo preview and WebXR

[**Lunar outpost**](../examples/browser/xr/main.blood) is a standalone Blood scene with a desktop preview. From a [development checkout](guide.md#setup), run `./examples/browser/build-example.ps1 xr` and open `out/xr/gallery/scene.html`. All meshes, the WebGL2 renderer and the camera Wasm travel in that file. No headset or network is needed for the preview.

Drag or use the arrow keys to orbit. **Pause** stops camera motion. **Stereo** renders two parallel cameras 64 mm apart into adjacent halves of the canvas. **Reset** restores the initial camera. This simulated spacing only applies to the desktop preview. Immersive rendering uses the views and projection matrices supplied by the device.

## Export a scene from Blood

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let marker = blood3d.Node { id: "marker", shape: .Sphere, radius: 0.3, color: 0x56e2d8 }
    marker.position.y = 1.0
    let scene = blood3d.Scene { nodes: [move marker] }
    let settings = blood3d.XROptions { space: "local", ar_scale: 0.10 }
    std.sys.write_text("scene.html",blood3d.xr_html(move scene,settings)?)?
}
```

[The exporter](../src/browser_xr.blood) validates the scene, reference space and optional features. `space` defaults to `local`. The other accepted values are `local-floor`, `bounded-floor` and `unbounded`. The requested space is required. `layer_scale` sets the nominal rendering scale between 0.25 and 2 and defaults to 1. `ar_scale` sets the size of the AR model relative to its authored dimensions, greater than 0 and at most 10. It defaults to 0.12. Invalid settings produce `xr.space`, `xr.feature` or `xr.scale`.

Serve the page over HTTPS or localhost for [WebXR](https://www.w3.org/TR/webxr/). The browser, embedding permissions and device determine support. When embedding the page, allow `xr-spatial-tracking` on the iframe. The page checks availability and requests a session only when the user activates **Enter VR** or **Enter AR**. Permission denial returns to the desktop view. The browser or headset can end a session. The page also exposes **Exit** while presenting.

The initial pose places the authored scene relative to its original camera. Floor spaces assume an eye height of 1.55 m. **Select** turns the scene by 45 degrees, or places its origin at the first viewer hit in AR when available. **Squeeze** restores the initial pose. A detected surface sets the entire root transform including orientation. For tabletop content, put the model's base at its local origin and omit opaque surroundings. Lunar outpost includes a stage, sky objects and decorative contact shadows modeled with simple primitives.

## Integrate with a browser host

Use [xr.js](../web/xr.js), also available as `blood3d.xr_module()`, with an existing [WebGL2 renderer](guide.md). The host owns the renderer, canvas, world, desktop animation scheduling and final disposal. Request an alpha-enabled WebGL2 context before constructing the renderer if using AR.

```js
import {createXR} from './xr.js'

const manager = createXR({
  renderer,
  onFrame(frame) {
    for (const action of frame.actions) {
      if (action.type === 'select') console.log(action.input.id, frame.hits[0])
    }
  },
  onDepth(view, info) {
    console.log(view.eye, info.getDepthInMeters(0.5, 0.5))
  },
  onState(phase) {
    if (phase === 'idle') resumeDesktop()
    else pauseDesktop()
  },
  onError: console.error
})
enter.onclick = async () => {
  try {
    const caps = await manager.start('immersive-ar', {
      space: 'local', near: 0.05, far: 100, scale: 1,
      features: ['hit-test', 'plane-detection', 'light-estimation', 'depth-sensing']
    })
    console.log(caps.features, caps.unavailable)
  } catch (error) { console.error(error.message) }
}
exit.onclick = () => manager.end()
```

Use `manager.supported(mode)` before enabling controls. Call `start` directly from the activation handler. The manager exposes `session`, `space`, `layer`, `capabilities()` and `state`. It accepts `immersive-vr`, `immersive-ar` and `inline`. The host adapter also accepts the `viewer` reference space. `end()` releases the hit source, XR-owned animation loop, event handlers and any projection framebuffer. Await `dispose()` before releasing a renderer when leaving the application.

### Frame data and capability checks

`onFrame` runs once before the eye draws. The packet includes `time_ms`, `delta_ms`, `predicted_ms`, `views`, `inputs`, `actions`, `hits`, `planes` and `lighting`. Positions are in meters. Eye matrices use WebGL column order and viewports use lower-left pixel coordinates. The first tracked frame after tracking loss starts at zero delta. Each input has a session-local ID, target ray, optional grip, handedness, profiles, gamepad values and joints. Select and squeeze start, completion and end events carry their input pose at event time. At most 256 queued actions are retained during tracking loss.

Optional features are gated by the requested list and the session's reported enabled features. If the browser omits the latter, the adapter skips optional features. Inspect `capabilities().unavailable` for setup failures. Missing per-frame observations yield empty lists or absent values.

| Feature | Data or behavior |
| --- | --- |
| `hand-tracking` | Per-joint names, transform matrices and radii when the source reports a hand. VR and AR default. |
| `hit-test` | Viewer hit poses in the requested reference space. AR default. |
| `plane-detection` | Session-local IDs, plane transforms, local-space polygons, orientation and change time. |
| `light-estimation` | Light direction, intensity and spherical harmonic coefficients for host shading. |
| `depth-sensing` | [CPU depth](https://www.w3.org/TR/webxr-depth-sensing-1/) metadata and a borrowed native object in `onDepth`, valid during that callback. |
| `layers` | [WebGL projection layer](https://www.w3.org/TR/webxrlayers-1/) with a 2D color and depth texture. Falls back to a base WebGL layer on setup failure. VR default. |

The host decides how to visualize controllers, light estimates, planes and depth. Automatic real-world occlusion, GPU depth sampling, controller model assets and additional composition layers remain outside this adapter. The standalone export uses the regular primitive scene path. It does not request the optional sensor features beyond its configured lists.

### Replay and device qualification

To replay an authorized recording, save a JSON snapshot in the frame callback and call `manager.replay(packet)` while idle. Match the canvas dimensions to the recorded viewports. The same frame callback receives the packet. No session starts and no camera or raw depth images are stored. Poses, hit locations and plane polygons can describe a person's movements and surroundings. Keep recordings private unless participants agree to sharing.

Run `npm run test:xr` or `node tests/test-xr.mjs --chrome`. The [checked-in recording](../tests/fixtures/xr/recording.json) contains **synthetic** stereo and controller data. [The tests](../tests/test-xr.mjs) use a simulated session with a real WebGL2 framebuffer. They compare rendered bytes before and after serialization, exercise optional-feature denial and layer fallback, and verify permission denial, lost tracking, external exit, re-entry, cleanup, resizing and restoration of mono rendering. Browser reports and offline screenshots are under `out/xr-test/`.

| Environment | Result |
| --- | --- |
| Chrome 159, Windows, Radeon 780M | Synthetic session and offline preview passed. Eye centers were 36.5 and 32.5 px in the two 64 px views. Single-sample projection and replay images matched exactly. |
| Chromium 161, Windows, SwiftShader | Same synthetic and offline checks passed, with the same four-pixel disparity. |
| Physical VR headset | **Untested.** No headset was available for qualification. |
| Physical AR device | **Untested.** No AR device was available for qualification. |

For each physical device record model, operating system, browser build, reference space, requested features, `capabilities()`, per-eye rectangles and timing. Verify tracking, controller and hand motion, select, squeeze, permission denial, device exit and re-entry. For AR, also verify transparent composition, hit placement and each sensor reported available. Mark unsupported sensors separately. A synthetic run cannot qualify hardware.
