# Custom geometry in WebGL2

For the Blood API and offline HTML example, see [custom meshes](mesh.md). The browser consumes the same `Geometry` data as a JSON object. Programs embedding the renderer directly can also supply typed arrays for buffer data and indices.

## Draw two materials and edit one vertex

This example uses a canvas and the camera from an existing blood3d world. The custom renderer owns its canvas output. Each call clears color and depth, then draws one mesh, optionally instanced.

```js
import { makeGeometryRenderer } from './web/geometry.js'

const mesh = {
  buffers: [{ type: 'f32', data: [
    -1, 0, 0,   1, 0, 0,   1, 2, 0,   -1, 2, 0
  ] }],
  attributes: [{ name: 'position', buffer: 0, size: 3 }],
  indices: [0, 1, 2, 0, 2, 3],
  materials: [0x57bdce, 0xf79654],
  groups: [
    { start: 0, count: 3, material: 0 },
    { start: 3, count: 3, material: 1 }
  ]
}
const renderer = makeGeometryRenderer(canvas, mesh, { lighting: world.scene.lighting })
const camera = world.camera(canvas.width / canvas.height)
renderer.draw(camera)

// Lower the top-right corner. Buffer 0, vertex 2, Y component.
renderer.updateBuffer(0, 2 * 3 + 1, [1.5])
renderer.draw(camera)
```

- `updateBuffer(buffer, start, values)` uses scalar offsets, including in interleaved buffers. `updateIndices(start, values)` uses index offsets. Each nonempty patch validates all values and submits one `bufferSubData` call. The renderer retains its own typed copy for [context restoration](resources.md). Editing the original input arrays has no effect.
- `setDrawRange(start, count)` intersects the range with each group on the next draw. A runtime count of zero draws nothing. In an initial descriptor, omitted or zero `count` means the remainder of the mesh.
- Call `draw(camera, true)` for the opaque object ID pass. The default shader assigns the entire mesh one ID, `#9e3779`, including all instances and groups. The camera supplies column-major `view` and `projection` matrices.
- Use `renderer.state`, `renderer.error`, `renderer.resources` and `renderer.dispose()` as with the built-in renderer. Disposal releases the GPU resources. Recreate the renderer for changed topology requiring larger buffers, new attributes, group assignments or materials. Recompute derived normals, tangents and application bounds in Blood when geometry changes.

## Layout rules

| Field | Contract |
| --- | --- |
| `buffers` | Each stream has one scalar type and a flat `data` array. Supported types are `f32` (default), `i8`, `u8`, `i16`, `u16`, `i32` and `u32`. |
| `attributes` | Each attribute needs a unique name, a buffer index and a `size` of 1–4. The optional `offset` and `stride` count scalars. Stride defaults to size. A complete record must fit in 255 bytes. |
| Conversion | Integer storage can use `normalized: true` for conversion to floating point, or `integer: true` for an integer GLSL input with matching signedness. The default passes floating-point values without rescaling. |
| `instances` | Defaults to one. A positive attribute `divisor` advances its record every N instances. Zero advances per vertex. Each per-vertex attribute needs the same number of records as `position`. |
| `indices` | Empty or omitted selects unindexed triangles. Indices must be within the position array. At 65,536 vertices or more, the renderer uses 32-bit elements because WebGL2 reserves index 65,535 for primitive restart in 16-bit streams. A JavaScript `Uint32Array` also requests 32-bit elements. |
| `groups` | Each group selects a triangle-aligned `start` and positive `count`, in index or vertex units, and an index into the RGB24 `materials` array. With no groups, the full mesh uses material 0. The default material is white. |

The built-in shader expects world-space `position` values and applies optional instanced `offset` translations. It shades from `normal` if supplied and multiplies each group's tint by the optional `color` attribute. Shading is opaque, so a fourth color component is ignored.

JavaScript callers can pass `{ shaders: { vertexShader, fragmentShader } }` with GLSL ES 3.00 sources, omitting the version line. The linked shader selects active attributes by name, including `uv`, numbered UV sets such as `uv1`, `tangent` and application-defined attributes. The renderer checks for missing attributes and incompatible scalar or vector types before uploading data. It supplies the standard uniforms `viewMatrix`, `projectionMatrix`, `tint`, `towardLight`, `intensity` and `ids` when declared. Custom shaders handle their own ID pass using the provided `tint` while `ids` is true.

Run `node tools/test-geometry.mjs` after [developer setup](../README.md#develop-the-package). The test reads back colors from a 65,538-vertex mesh, checks exact patch offsets and buffer reuse, forces a context loss and exercises normalized, integer, interleaved and instanced attributes. To run against installed Chrome and inspect its GPU backend, append `--chrome`.
