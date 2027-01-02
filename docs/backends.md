# Select WebGPU or WebGL2

The [Crystal relay example](../examples/browser/backends/main.blood) renders the same Blood scene with either backend. From the [development checkout](guide.md#setup), run `./examples/browser/build-example.ps1 backends` and open `out/backends/gallery/scene.html`. The page embeds its scene, renderer, mesh generation and camera Wasm. No external assets or network requests are required. Use HTTPS or localhost if the browser restricts WebGPU on file URLs.

Pause **Orbit**, drag to turn, then switch between WebGPU and WebGL2. **IDs** reveals the pick colors. **Profile** measures one color draw, including a full-frame readback. The selector preserves camera and ID mode. A rejected override keeps the last working renderer and displays the error.

## Export from Blood

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let orb = blood3d.Node { id: "orb", shape: .Sphere, radius: 0.8, color: 0x87dffd }
    orb.position.y = 1.0
    let scene = blood3d.Scene { nodes: [move orb] }
    let options = blood3d.BackendOptions { backend: "auto", samples: 4, orbit: true }
    std.sys.write_text("scene.html",blood3d.backend_html(move scene,options)?)?
}
```

[BackendOptions](../src/browser_backends.blood) defaults to automatic selection, one sample and a stationary camera. `auto` tries WebGPU and uses WebGL2 when adapter or device acquisition fails. `webgpu` and `webgl2` are strict overrides. Invalid names produce `backend.name`. Only sample counts 1 and 4 are accepted. Other counts produce `backend.samples`. A device lacking the requested multisampling mode reports the error.

This experimental exporter handles the regular `Scene` box, plane and sphere meshes with diffuse or unlit colors. It uses the [same scene resolution](../src/resolve.blood), [primitive tessellation, camera and picking IDs](../web/world.js) as the existing viewer. Existing `html`, `interactive_html` and specialized [multipass](passes.md) pages retain their WebGL2 rendering paths.

## Host interface

The optional [browser module](../web/backends.js) exposes a common interface. Here `world` comes from `loadWorld` or `worldFromInstance` in `web/world.js`.

```js
import {createBackend} from './backends.js'
import {drawsFor} from './world.js'

const backend = await createBackend({canvas, backend:'auto', samples:4, cull:'none'})
try {
  console.log(backend.kind, backend.capabilities)
  const draws = drawsFor(world.scene)
  await backend.prepare(world, draws)
  const camera = world.camera(canvas.width / canvas.height)
  backend.draw(camera, {ids:true})
  const codes = await backend.readPixels()
  const {submission_ms, synchronized_ms, gpu_ms, pixels} = await backend.profile(camera)
  backend.draw(camera)
} finally {
  backend.dispose()
}
```

- `prepare` builds reusable vertex, index, uniform and texture resources. Edit model matrices and RGB tints between draws. Call `prepare` again after changes to topology, textures or draw membership. Use a fresh canvas for a different backend. A browser fixes the context type after its first use.
- `capabilities` includes the selected backend, fallback reason, adapter details, texture limit, uniform alignment, sample counts, compute and timer support. `device` exposes the WebGPU device for compute. `gl` exposes the WebGL2 context. Only the active handle is populated. Use a dedicated canvas and avoid sharing renderer state with unrelated code.
- `draw` takes a view and projection from the Blood camera. Both paths use column-major matrices, counterclockwise front faces, opaque output and a less-than depth test. Choose `none`, `back` or `front` for culling. WGSL maps clip depth from [−w,w] to [0,w]. WebGL keeps the original clip range. Unknown pass options fail explicitly.
- `readPixels` returns a tightly packed RGBA8 array with the top row first. WebGPU staging rows are padded to 256 bytes and stripped on readback. WebGL reverses the row order. Color rendering supports 4× MSAA. The ID pass always uses one sample to avoid mixing adjacent codes. A black pixel represents background.
- `profile` reports JavaScript submission and total elapsed time through readback in milliseconds. GPU time uses WebGPU timestamp writes or WebGL2 disjoint timer queries. Absent, disjoint or unresolved measurements and zero-width clock intervals yield `null`. A single draw can include pipeline warmup costs. Use repeated runs for performance comparisons.
- Inspect `state` and pass an `onLost(reason)` callback to detect loss. After loss, `await backend.recover()` returns a **replacement** backend with the last prepared scene. Install its canvas in the document. Recovery can reuse a restored WebGL context or create a fresh canvas. Automatic selection can fall back to WebGL2 if reacquiring WebGPU fails. Dispose each active backend after use.

For custom host geometry, each `world.geometry` map entry has interleaved position and normal triples in `Float32Array`, triangle indices in `Uint16Array` or `Uint32Array`, and optional `uv` pairs. Draws use the [drawsFor](../web/world.js) layout. Each draw can add a `texture` with `width`, `height`, packed RGBA8 `Uint8Array` data, and `space` set to `srgb` (default) or `linear`. The top row corresponds to V=0. Both paths decode sRGB inputs, convert the sampled color back to display space and apply the same tint and light curve. Sampling is nearest with edge clamping. Blended materials, arbitrary shaders, shadow maps and general pass graphs are outside this portable path.

## Verification

Run `npm run test:backends` for bundled Chromium and `node tests/test-backends.mjs --chrome --require-hardware` for a hardware gate. A missing adapter records `hardware: "untested"` and fails the hardware gate. Reports are written to `out/backend-tests/chromium.json` and `out/backend-tests/chrome.json`.

| Tested browser on Windows | WebGPU | Forced WebGL2 |
| --- | --- | --- |
| Chrome 159.0.8154.113 | AMD, rdna-3, fallback adapter false, timestamp queries available | Radeon 780M, ANGLE Direct3D 11, disjoint timer available |
| Chromium 161.0.8219.4 | Untested, adapter unavailable, automatic fallback selected WebGL2 | ANGLE SwiftShader, Vulkan, timer unavailable |

The [shared test](../tests/test-backends.mjs) exercises clipping at both depth limits, overlapping triangles, culling, sRGB and linear textures, dynamic uniform offsets, padded indices and readback, resizing, MSAA, explicit overrides and device recovery. Chrome reported zero maximum channel difference for color and IDs in the 68 × 52 single-sample fixture. The standalone 768 × 512 scene also matched all ID pixels between the two renderers. The fixture permits two channel levels of color variation and requires exact ID bytes. MSAA edge samples are device dependent and tested separately.
