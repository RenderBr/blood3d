# Shader nodes and compute

[Chromatic tide](../examples/browser/nodes/main.blood) builds an animated fragment graph with a reusable pulse function. Run `./examples/browser/build-example.ps1 nodes` in a developer checkout. Open `out/nodes/gallery/scene.html`, pause the animation and move the slider to change the field. The page includes the graph runtime and both compiled shaders.

## Define a graph in Blood

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let b = blood3d.NodeBody {}
    let uv = b.op("uv")
    let gain = b.op("control")
    let alpha = b.number(1.0)
    let _ = b.op("vec4",[uv,gain,alpha])
    let graph = blood3d.NodeGraph { stage:"fragment", body:move b }
    std.sys.write_text("graph.json",std.json.encode(graph))?
    std.sys.write_text("scene.html",blood3d.node_html(graph)?)?
}
```

A handle is a zero-based index into one `NodeBody`. Only earlier expressions can be referenced. The last expression is the output. Append `literal([r,g,b])` for a vector constant, `number(x)` for a scalar or `op(name,[handles])` for an operation. The [compiler](../src/browser_nodes.blood) infers and validates scalar, vector and boolean types. The output of a stage must be a vec4.

The authoring format is versioned JSON. Decode with `std.json.decode<blood3d.NodeGraph>(text)?`, then call `graph.compile()?` to recheck the body and emit a `NodeProgram`. Only schema 1 is accepted. The graph has a stage, function list and body. Nodes carry an operation, input indices, literal components and a function index for calls. A body has at most 512 nodes. Up to 32 single-argument functions can be declared. Give each `NodeFunction` a parameter width from 1 to 4, read it with `arg`, and call a preceding function with `b.call(index,handle)`. Functions are pure and receive resources through their parameters. Recursive calls fail validation. `if` emits typed control flow between already evaluated values. Both input expressions must be safe to evaluate.

The compiler accepts a fixed operation vocabulary. It rejects invalid edges, stage errors, type mismatches and unknown operations with `nodes.edge`, `nodes.stage`, `nodes.type` and `nodes.operation` diagnostics identifying the node path. Treat compiled programs as executable shader source. Recompile authored JSON before use.

## Node inventory

The [r188 parity inventory](parity/r188.tsv) tracks individual symbols under #24. Its 1,061 entries include 702 TSL exports, 174 WebGPU exports, 140 TSL add-on entries, 40 transpiler entries and 5 GPGPU add-on entries. The following families have an experimental Blood path.

| Family | Operations and behavior |
| --- | --- |
| Core and functions | `literal`, `arg`, `call`, `less`, `greater`, `if`. Compare scalar floats, then choose matching numeric types. |
| Constructors and accessors | `vec2`, `vec3`, `vec4` accept full components or scalar splats. Swizzles include `x`, `y`, `z`, `w`, `xy`, `zw`, `xyz`. |
| Operators and math | `add`, `sub`, `mul`, `div`, `sin`, `cos`, `abs`, `fract`, `sqrt`, `floor`, `length`, `normalize`, `max`, `min`, `pow`, `step`, `dot`, `mix`, `smoothstep`, `clamp`. Use matching widths. Multiplication accepts a scalar factor and mix accepts a scalar weight. |
| Mesh materials and lighting | `normal` gives a normalized view-space normal. `uv` reads mesh UVs. Supply the corresponding attributes. Compose a Lambert term from `max(0,dot(normal,light))` as in the [material fixture](../tests/fixtures/nodes/probe.blood). Assign `graph.material()?` to a [PassDraw shader](shaders.md). |
| Screen and temporal effects | Fragment `uv` uses normalized coordinates with the origin at the top left. `image` and `history` each take a vec2 and sample a caller-provided RGBA8 image with nearest filtering and edge clamping. The fixture blends two frames. For automatic history invalidation, bloom, outline or depth of field see [PostChain](post.md). |
| Uniforms and GPGPU | `time` in seconds, scalar `control`, zero-based float invocation `index` and vec4 `storage`. One work item updates its own record. Fragment reads select by integer pixel column, clamped to the final record. |

MaterialX, generic shader transpilation, PMREM, PBR node libraries, arbitrary loops, custom vertex graphs, matrices, atomics, cross-workgroup barriers and sorting primitives remain unsupported. The host renderer provides other [lighting](lighting.md) and [post-processing](post.md) features separately.

## Capabilities and fallback

| Graph or operation | WebGPU | WebGL2 |
| --- | --- | --- |
| Procedural fragment or image filter | WGSL | GLSL ES 3.00 |
| PassDraw mesh material | Use WebGL2 explicitly | GLSL ES 3.00 through `graph.material()?` |
| Storage, compute and drawing from a storage buffer | WGSL | Explicit `nodes.unsupported` |
| Color readback | Padded copy, asynchronous map | Synchronous readPixels |

`createBackend({backend:'auto',canvas})` tries WebGPU, then WebGL2 and reports the fallback reason. Call `nodeCapabilities(backend)` to inspect storage and compute availability. `node_html` accepts a procedural fragment graph without external resources. For other passes write `blood3d.node_module()` to a browser module and `std.json.encode(graph.compile()?)` to a separate file for each graph. The [probe](../tests/fixtures/nodes/probe.blood) writes the compiled programs and module. Serve them over localhost or HTTPS.

```js
import {createBackend, createNodePass, nodeStorage} from './nodes.js'
const [, , simulation, display] = await (await fetch('./programs.json')).json()
const canvas = document.querySelector('canvas')
const backend = await createBackend({backend:'webgpu',canvas})
const storage = nodeStorage(backend,new Float32Array(canvas.width*4))
const step = await createNodePass(backend,simulation,{storage})
const draw = await createNodePass(backend,display,{storage})
try {
  for(let i=0;i<8;i++) await step.run({control:0.125})
  const rgba = await draw.run({read:true})
  const records = await storage.read()
  console.log(rgba.length, records.length)
} finally {
  step.dispose()
  draw.dispose()
  storage.dispose()
  backend.dispose()
}
```

The runtime submits one 64-lane workgroup per 64 records, rounding up and guarding the final group. Write and read commands share one queue. Awaiting `run()` schedules work in order. A readback waits for completion by mapping a staging buffer. The render pass reuses the same storage buffer directly. No readback is needed between dispatch and draw. Passes borrow storage and own their uniforms and uploaded textures. Supply image resources as `{width,height,data}` with tightly packed `Uint8Array` RGBA rows. Recreate passes when replacing textures, switching devices or recovering from device loss.

## Verification

Run `blood test --frozen`, `npm run test:nodes` and `npm run test:nodes -- --chrome`. The [browser checks](../tests/test-nodes.mjs) compare a branching procedural shader, math bands and two-frame filter with CPU references at 67 × 5, plus a Lambert sphere center pixel. They test forced WebGL2, a missing WebGPU provider and automatic selection. The full-width row and partial compute workgroup exercise padding and indexing.

Chrome 159 on an AMD RDNA 3 hardware adapter produced at most one byte of channel error on WebGPU. After eight dispatches over 67 records the maximum component error was 1.50 × 10⁻⁸ or less. Rendering directly from those records also agreed within one byte. WebGL2 on Radeon 780M and Chromium SwiftShader matched the fragment references within one byte and explicitly rejected storage and compute. The bundled Chromium had no WebGPU adapter here. Its compute path remains untested.
