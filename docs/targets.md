# Offscreen render targets

Use [makeRenderTarget](../web/targets.js) to render into textures in a WebGL2 browser host. Allocate targets once and reuse them across frames. Use the same context for each target and every [draw list](../web/passes.js) that reads or writes it.

## Draw a scene onto a panel

In this example, `canvas` is the page canvas, `sceneMesh` and `panelMesh` are [geometries](geometry.md), and both cameras supply view and projection matrices. The panel has two-component `uv` coordinates. The first pass stores display-encoded colors. Linear output on the second pass copies those values without a second sRGB conversion.

```js
import { makeRenderTarget } from './web/targets.js'
import { makeDrawList } from './web/passes.js'

const scene = makeDrawList(canvas,[{mesh:sceneMesh}])
const feed = makeRenderTarget(scene.gl,{width:512,height:512,samples:4})
const panel = makeDrawList(canvas,[{
  mesh:panelMesh,
  unlit:true,
  maps:{color:{texture:{renderTarget:feed}},output:'linear'}
}])
const screen = makeRenderTarget(scene.gl,{width:canvas.width,height:canvas.height})
const clear = {color:[0.05,0.08,0.15,1],depth:1}

function frame(sceneCamera,panelCamera) {
  screen.resize(canvas.width,canvas.height)
  feed.pass({clear},()=>scene.submit(sceneCamera))
  screen.pass({clear},()=>panel.submit(panelCamera))
  screen.blit()
}

function dispose() {
  panel.dispose()
  scene.dispose()
  screen.dispose()
  feed.dispose()
}
```

For another output, specify `texture:{renderTarget:feed,attachment:1}`. To display depth as grayscale use `color:{texture:{renderTarget:feed,attachment:'depth'},channel:'r'}`. Depth values use the projection's nonlinear mapping for a perspective camera. Draw lists sample 2D targets. A custom shader can also sample cube targets.

## Choose storage

| Option | Default | Rules |
| --- | --- | --- |
| `width`, `height` | Required | Positive pixel dimensions within the device texture limit. Cubes require equal dimensions. |
| `colors`, `format` | `1`, `'rgba8'` | One RGBA8 texture per output. For HDR use `rgba16f` with `EXT_color_buffer_float`. Reading an HDR attachment returns a `Float32Array`. Use zero outputs for a depth-only pass. The device limits both attachments and simultaneous draw buffers. |
| `depth`, `stencil` | `true`, `false` | Sampleable 24-bit depth. Enabling stencil adds 8 stencil bits and requires depth. |
| `samples` | `0` | Use zero for single-sample storage. Multisampling accepts an exact supported count of at least two for every attachment. It requires a 2D target and one level. |
| `cube`, `levels` | `false`, `1` | Each level halves both dimensions, rounded down to at least one. Allocate up to the full mip chain. Render each face and level explicitly. |

The implementation checks framebuffer completeness and rejects invalid combinations. Multisampled passes render to separate renderbuffers. At the end of a successful pass, all color, depth and stencil samples resolve into single-sample attachments. Use those textures in subsequent passes without an explicit resolve call.

## Control a pass

`target.pass(options, draw)` runs the callback synchronously and returns its result. Omit the callback for a clear-only pass. Supply any of these options.

- `face` and `level` default to zero. Cube faces are numbered in +X, −X, +Y, −Y, +Z, −Z order.
- `viewport` and `scissor` are integer `[x,y,width,height]` rectangles inside the selected face and level, measured from the bottom left. The viewport defaults to the full surface. Scissor defaults to disabled. Only scissor constrains clears.
- `clear.color` is a four-component RGBA tuple broadcast to all outputs. Use `clear.colors` for a tuple per output, with `null` to preserve a particular output. `clear.depth` accepts 0 to 1 and `clear.stencil` accepts an integer from 0 to 255. Omitted components retain their values. Clear operations temporarily enable the required write masks.

For multiple color outputs, use matching fragment shader locations, such as `layout(location=1) out vec4 normal;`. To sample a finished attachment with a custom shader, call `target.bind(unit,attachment)` and set the sampler uniform to the same unit. Bindings use nearest filtering. The default attachment is 0. Use `'depth'` for the depth texture. Reading or binding a target from its own active pass throws. For feedback effects, alternate between two targets.

Each pass restores framebuffer bindings, viewport, scissor, the active texture unit and bindings made with `target.bind`, even if the callback throws. Outside a pass, `bind` leaves the unit selected and the texture bound. Use `makeDrawList().submit` for scoped material state. A callback issuing raw WebGL commands must restore any other state it changes, including programs, vertex arrays and blend settings.

## Inspect and present

- `target.read({attachment,face,level,x,y,width,height})` returns tightly packed RGBA values (bytes for `rgba8`, floats for `rgba16f`) from a color attachment, bottom row first. The default region covers the entire selected surface. Readback is synchronous. Sample depth in a shader and write it to a color output before reading it on the CPU.
- `target.blit({attachment,face,level,viewport})` copies a color attachment onto the canvas with nearest filtering. The destination defaults to the entire drawing buffer. Use a canvas created with `antialias:false` and enable multisampling on the offscreen target if needed.
- `target.resize(width,height)` allocates a replacement before releasing existing storage. If allocation fails, the previous target remains usable. A successful size change discards the old contents. Redraw after resize or context restoration.
- Inspect `target.state` and `target.error` for context loss and restoration failures. Call `target.dispose()` when finished. Repeated disposal is safe.

Run `node tests/test-targets.mjs` with Playwright Chromium or add `--chrome` for the installed Chrome browser. The [test](../tests/test-targets.mjs) checks actual framebuffer pixels, attachment sampling, state restoration on exceptions, failed resize rollback, context loss and WebGL object deletion.
