# WebGL2 textures in JavaScript

For scenes written in Blood and exported as offline HTML, see [Texture maps in Blood](mapping.md). Use the browser modules below to embed the renderer directly or stream pixels from a canvas or video.

## Tile a color map

Start with a canvas, a [geometry mesh](geometry.md) with a two-component `uv` attribute, and a camera. Use white material tints to see the original colors under the default lighting.

```js
import { makeGeometryRenderer } from './web/geometry.js'

const tile = {
  width: 2, height: 2, colorSpace: 'srgb',
  data: new Uint8Array([
    244, 190, 124, 255,   32, 82, 91, 255,
     32,  82,  91, 255,  244,190,124, 255
  ]),
  wrapS: 'repeat', wrapT: 'repeat',
  mipmaps: true, magFilter: 'nearest'
}
const renderer = makeGeometryRenderer(canvas, mesh, {
  maps: {
    color: { texture: tile, repeat: [4, 4] },
    exposure: 1, output: 'srgb'
  }
})
renderer.draw(camera)

renderer.updateTexture('color', {
  x: 1, y: 0, width: 1, height: 1, data: [201, 69, 43, 255]
})
renderer.draw(camera)
```

Supply `maps.color`, `maps.normal` or both. Built-in maps and custom `shaders` are mutually exclusive. Each map has a `texture` descriptor and its own sampling coordinates.

- `uv` names a mesh attribute such as `'uv'` (default) or `'uv1'`. Use `offset`, `repeat`, `center` and `rotation` in radians to transform the coordinates. Their defaults are `[0,0]`, `[1,1]`, `[0,0]` and `0`. The [UV matrix](../web/mapping.js) follows Three.js's `setUvTransform` order.
- `channel: 'rgb'` preserves texture color and alpha. Choose `'r'`, `'g'`, `'b'` or `'a'` to display one component as opaque grayscale. Use `'r'` for depth.
- `normal` needs a mesh normal and linear, straight-alpha 2D RGB data in `rgb8`, `rgba8` or `rgba32f`. The shader uses the mesh tangent if present and derives a basis from screen-space derivatives otherwise.
- `slice` defaults to zero. Use an integer layer for an array or a coordinate from 0 to 1 for a volume. A cube uses the surface normal as its lookup direction and requires a mesh normal.

## Choose a source and format

The default descriptor is a linear `rgba8` texture with `target: '2d'`. Supply `data`, plus positive integer `width` and `height` for numeric sources. Numeric pixels are tightly packed with interleaved components, ordered by column, then row, then slice. Use ordinary number arrays or the matching typed arrays.

| Format | Numeric data | Interpretation |
| --- | --- | --- |
| `r8`, `rg8`, `rgb8`, `rgba8` | `Uint8Array` or `Uint8ClampedArray`, 0 to 255 | Normalized color or data |
| `r32f`, `rgba32f` | `Float32Array`, finite values | Linear data, including HDR values above 1 |
| `depth16` | `Uint16Array`, 0 to 65535 | Raw normalized depth, 2D nearest sampling without mipmaps |

For `target: 'array'` or `'3d'`, set `depth` to the number of layers or slices and supply one numeric array. For `target: 'cube'`, supply six equally sized square sources in +X, -X, +Y, -Y, +Z, -Z order. Use either six numeric arrays or six image sources.

A 2D or cube `rgba8` texture can use a decoded image, ImageBitmap, ImageData, canvas or video directly. Dimensions come from the source. Wait for decoding or the first video frame and supply origin-clean pixels. `flipY: true` reverses rows within each face or slice. Leave it off if you already flipped the source when decoding.

### Color and alpha

Use `colorSpace: 'srgb'` on `rgb8` or `rgba8` for sRGB color images. Hardware converts RGB to linear values when sampling. Alpha stays linear. Keep masks, normal maps and floating-point data in `'linear'`. Supply straight-alpha source pixels. With `premultiplyAlpha: true`, upload multiplies linear RGB by alpha for RGBA textures. The built-in shader divides by nonzero alpha before lighting.

Lighting, tint multiplication and the nonnegative `maps.exposure` multiplier operate in linear space. The shader discards zero alpha and mixes partial coverage over the clear color. This supports cutouts and a fixed background. Layered transparency needs a separate blending pass. `maps.output` defaults to `'srgb'` or accepts `'linear'`. Bright values can clip on the canvas. Reduce exposure to preview HDR inputs.

### Sampling

`wrapS`, `wrapT` and `wrapR` accept `'clamp'` (default), `'repeat'` or `'mirror'`. Set `minFilter` and `magFilter` to `'nearest'` or `'linear'`. The JavaScript API defaults to linear where supported and nearest otherwise. With `mipmaps: true`, the default minification filter becomes `'linear-mipmap-linear'`. Each of its two `linear` parts can independently be `nearest`. Edits regenerate the mip chain.

Linear floating-point sampling requires `OES_texture_float_linear`. Generating float mipmaps also needs `EXT_color_buffer_float`. An `anisotropy` above 1 requires a linearly filterable format and `EXT_texture_filter_anisotropic` within its device limit. Unsupported formats, incompatible sampling settings and invalid sizes throw during acquisition.

## Change a live texture

- `renderer.updateTexture(slot, patch)` uploads a numeric subregion and writes it into the original mutable array for recovery. Coordinates are in source order before flipping. Include `width`, `height` and `data`. The zero-based `x`, `y`, `z` and cube `face` default to zero. Patch `depth` defaults to one.
- `renderer.refreshTexture(slot)` uploads the entire current source without reallocating. Call it after drawing to a canvas or on each decoded video frame.
- `renderer.replaceTexture(slot, descriptor)` takes a complete descriptor, including sampling options. Use it for a new source or changed dimensions. Keep the target and premultiplication convention unchanged. Map coordinates stay in place. Draw again after any edit.

For example, to replace the tile above with a playing video of fixed dimensions, start this after the first frame is ready.

```js
renderer.replaceTexture('color', {
  data: video, colorSpace: 'srgb', flipY: true,
  wrapS: 'repeat', wrapT: 'repeat'
})
function nextFrame() {
  if (renderer.state === 'disposed') return
  if (renderer.state === 'ready') {
    renderer.refreshTexture('color')
    renderer.draw(camera)
  }
  video.requestVideoFrameCallback(nextFrame)
}
nextFrame()
```

Call `renderer.dispose()` when finished. The caller owns the sources, including closing bitmaps and stopping streams. Keep them available through [context restoration](resources.md). The renderer retains successful replacements and uses the latest source contents on recovery.

## Share a texture with custom WebGL code

On one WebGL2 context, matching storage and sampling settings plus the same `data` object share one GPU allocation. For a cube the identity is the outer array. An update affects all users of that allocation. Other contexts or settings have separate GPU copies. Refresh those copies explicitly after editing shared pixels. To edit independently, use a new source object.

```js
import { createResources } from './web/resources.js'
import { acquireTexture } from './web/textures.js'

let descriptor = tile
const owner = createResources(gl, scope => acquireTexture(gl, scope, descriptor))
owner.current.bind(0)  // Use sampler unit 0 in your shader.

function replace(next) {
  owner.current.replace(next)
  descriptor = next  // Keep the successful replacement for restoration.
}
// After the last draw
owner.dispose()
```

Read `owner.current` again after recovery. The handle also exposes `update(patch)`, `refresh()`, `target` and `descriptor`. The last release deletes the GPU texture. Run `node tools/test-textures.mjs` for WebGL2 sampling, updates, source sharing and recovery checks.
