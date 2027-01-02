# GPU ownership and WebGL2 recovery

The [WebGL2 renderer](../web/world.js) manages GPU resources automatically in the browser and in exported HTML. Call `renderer.dispose()` when you stop using a renderer. Release the Blood camera scratch space with `world.dispose()` after the last user of that world finishes. Both calls are idempotent.

## Sharing and replacing resources

Each WebGL2 context owns a separate registry. On one canvas, renderers can share immutable mesh buffers by typed-array identity and standard programs by shader variant. Each retains its own vertex array bindings, camera, lighting and private fast-path buffers. When you switch renderers, the new active renderer restores its uniforms and draw state. A second canvas uploads its own GPU copy.

Treat the arrays submitted to a renderer as immutable. For new geometry, supply new typed arrays, update the geometry map and call `renderer.rebuild()`. Recompile the draw plan and create a new renderer if commands, batching or scene membership change. Draw the new frame, then dispose the old renderer. Shared resources stay live until the last owner releases them.

`renderer.resources` and `resourceCounts(gl)` return a snapshot of the registry for the entire context. The fields are `owners`, `buffers`, `programs`, `textures`, `vertexArrays`, `framebuffers` and `renderbuffers`. They count live managed handles. Driver allocation sizes, external raw WebGL calls and Three.js resources are outside the counts.

## Large immutable surfaces

Custom WebGL2 surfaces that merge draws into a single indexed mesh can enable the following options independently in `makeRenderer`. Ordinary scene authors can continue to use `blood3d.html` without any changes.

**Full-detail visibility.** Provide `surface.visibility(draw)` during construction. Return `{mesh}` for an always-visible draw or `{mesh, padding, parts}` for a draw with known world-space bounds. The source mesh supplies its original index count. Its positions must be world coordinates with a maximum shader displacement of `padding` world units on each axis. Use zero for static geometry or an XYZ triple for independent motion bounds. Omit padding for arbitrary motion. Optional `parts` are contiguous groups of triangles, each with an exclusive mesh-relative index offset named `end`. Parts may contain nested parts with the same mesh-relative offset convention. Children must cover their parent exactly. The final top-level offset must equal the mesh index count. Invalid partitions disable culling.

The [selector](../web/visibility.js) computes bounds once, rejects only boxes fully outside the view, and bridges small gaps to cap each frame at 64 index ranges with `WEBGL_multi_draw` or 32 without it. It builds parent bounds from child boxes once and tests descendants only against frustum planes that crossed their parent. It keeps source order and draws original indices at full detail. A caller-supplied `selectRanges` takes precedence. Inspect `renderer.fullVisibility`, `renderer.stats.triangles` and `renderer.stats.submissions` after drawing. When changing geometry, recreate the renderer so its bounds and draw plan match.

**Shader specialization.** Set `specialize:true` on the object returned by `surface.visibility(draw)` for meshes that can use a simpler shader. On the full-detail multi-draw path the renderer chooses the longest consecutive span of eligible indices and defines `BLOOD3D_SPECIALIZED` for a second vertex and fragment program. The renderer can switch into that program and back without sorting. It never uses the variant on an ID pass, when drawing with `exact=true`, or when a caller supplies its own range selector.

The variant must compute equivalent colors and identical positions, use the same vertex layout and texture bindings, and accept the same camera updates as the general shader. Make bind hooks tolerate inactive attributes and uniforms. Inspect `renderer.stats.specialized` and `renderer.stats.submissions` after drawing. In [Golden Hour](../web/street/surface.js) the variant handles tree trunks and leaves, keeping their wind, shadows, fog and lighting.

**Repeated vertex attributes.** For a contiguous interleaved Float32 layout, set `surface.vertexPacking` to an object such as `{first:'normal',unit:2}`. Reserve the specified texture unit for the renderer. The [packer](../web/vertex-packing.js) replaces the designated attribute and all following attributes with one row index, storing each unique combination in an RGBA32F texture. The position data and index order stay intact. In the vertex shader, guard the replaced inputs with `#ifndef BLOOD3D_PACKED` and fetch the values with `blood3dAttribute(0)`, `blood3dAttribute(1)` and so on in the packed variant. See the [working shader](../web/street/animation.js).

Packing trades startup time and an extra texture for smaller vertex uploads. The original layout remains available if the table would consume too much memory or exceed device limits. When packing succeeds, `renderer.vertexPacking` reports the input and output byte counts, dictionary entries, packing time in milliseconds and whether the result came from cache. Counts exclude indices, driver overhead and any original CPU data retained by the caller. Use immutable arrays and recreate the renderer after replacing one.

**Selective depth prepass.** On an opaque merged surface with expensive fragment shading, try `surface.depthPrepass = {minArea: 0.04}`. The threshold is a triangle area in square mesh units before vertex animation. Measure it on your scene. A threshold of zero repeats all triangles, which can be expensive. Omit the option to disable it.

For scenes viewed from a known region, `{minArea:0.04, focus:[0,0,0], radius:55}` prioritizes nearby occluders. Beyond the radius, the minimum area grows by the square of the ratio of centroid distance to radius. These coordinates describe undeformed mesh geometry. The hint affects only the extra depth pass. All visible color geometry remains present when the camera moves elsewhere. Invalid or missing hints retain the area-only rule. Check `renderer.depthPrepass.distantCandidatesSkipped` for the number of entries dropped during compilation.

If all triangles qualify, the depth pass reuses the original index buffer. For partial coverage the renderer stores selected indices in source order and uses 16 bits per index whenever the largest referenced vertex index is below 65,535. Each block of 32 source triangles needs just two 32-bit words for lookup. One holds the starting offset and the other marks selected triangles. Counting the selected bits before a boundary gives its exact offset within the block. The renderer intersects the current visible ranges with that subset and draws depth only, using the same vertex shader, pose, and uniforms. The normal color pass keeps all selected triangles and their original order with `LEQUAL` depth testing. This preserves ties and allows the GPU to skip shading obscured fragments. ID passes skip the prepass.

Use this only for surfaces with a three-component `position` attribute, opaque coverage and reproducible vertex positions. The renderer declines shaders containing `discard` or `gl_FragDepth`. The surface bind hook runs once per program and must handle inactive uniforms. Keep animation updates deterministic and bind the same vertex textures for both programs. Advance time once per frame outside these callbacks.

The color pass retains its usual counters. Read `renderer.stats.depthTriangles`, `depthCalls` and `depthSubmissions` for the extra triangles, ranges and WebGL submissions. `renderer.depthPrepass` reports the area threshold, index and prefix table sizes, and CPU selection time at setup. Its `count(ranges)` method counts depth triangles for a draw list without rendering.

## Filtered shadow maps

The [shadow helper](../web/pcf.js) exports `compactDepthRG(rgba, width, height)` for RGBA8 depth images with high and low bytes in red and green. Call its `upload(gl, scope, unit)` inside the surface bind hook, then bind the returned texture to the same unit on activation. The RG8 texture retains all 16 depth bits. Keep the compact map alive for context restoration.

Insert `shadow16GLSL` after the fragment precision declaration. Call `bloodShadow16(depthMap, tile, receiver, top, span)` with texel coordinates `tile = uv * size - 0.5`, biased receiver height, upper height bound and total depth span. The caller must keep all taps inside the texture, from `floor(tile) - 1` through `floor(tile) + 2`. Each of the 16 comparisons has a fixed fetch offset and fractional edge weights. In a shared custom fragment shader, `#ifdef BLOOD3D_RENDERER` selects the blood3d code. See [Golden Hour](../web/street/surface.js) for a complete example.

## Context loss

| `renderer.state` | Behavior |
| --- | --- |
| `ready` | `draw(camera, ids, exact)` submits a frame and returns true. |
| `lost` | Handles have been invalidated. Drawing returns false. Keep the source data available. |
| `failed` | Read `renderer.error` for the failure. Correct the source, call `renderer.rebuild()`, then draw again. |
| `disposed` | Resources have been released. Create a new renderer for further drawing. |

On `webglcontextrestored` each live owner rebuilds from its retained inputs. The last renderer to draw on the canvas replays its last camera and pass. Camera data is retained by reference, so provide a new camera object for each changed frame. Keep geometry, lighting, textures and custom build callbacks available through restoration. A browser may leave a context lost indefinitely. The application can still dispose the renderer or switch to a new canvas.

## Custom resources

The [resource module](../web/resources.js) also supports custom WebGL2 code. The synchronous builder below runs once initially, then again for each rebuild or context restoration. Two owners sharing the same key and context reuse the same texture.

```js
import { createResources, resourceCounts } from 'blood-web3d/web/resources.js'

let image = { width: 1, height: 1, pixels: new Uint8Array([255, 120, 73, 255]) }
const load = scope => scope.texture(image, texture => {
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, image.width, image.height, 0,
    gl.RGBA, gl.UNSIGNED_BYTE, image.pixels)
})
const first = createResources(gl, load)
const second = createResources(gl, load)
console.assert(first.current === second.current)
first.dispose()
gl.bindTexture(gl.TEXTURE_2D, second.current)
second.dispose()
console.log(resourceCounts(gl))
```

Use `scope.buffer`, `scope.texture`, `scope.program`, `scope.framebuffer` or `scope.renderbuffer` with a key and initializer. Omit the key for private allocation. Vertex arrays from `scope.vertexArray()` are always private. A key identifies one immutable allocation per type on the context. For a shared render target, retain the texture, depth buffer and framebuffer in every owner. Use a new key when dimensions or attachment data change.

The initializer runs once per newly allocated handle. Rebind as needed before drawing. Read `owner.current` again after recovery because old handles are invalid. `scope.onDispose(fn)` registers extra cleanup for explicit release or replacement. WebGL invalidates all handles automatically during context loss, so these disposal callbacks are skipped then.

## Verification

Run `node tools/test-resources.mjs` to exercise sharing, failed compilation, replacement, disposal and recovery with real WebGL2 contexts. Add `--street` for the larger [Golden Hour](../web/street/main.js) cases, which compare restored pixels on adaptive, full-detail and unbatched paths including the film and shadow textures.
