# Multipass drawing in Blood

Build the [sunset portal](../examples/browser/passes/main.blood) with `./examples/browser/build-example.ps1 passes` in a development checkout. Open `out/passes/gallery/scene.html` offline and try **Orbit** and **IDs**. The example renders a landscape into a 768 × 768 color texture and uses a circular stencil to reveal it inside the frame. Each color pass uses four samples per pixel.

## Draw one pass into the next

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let plan = blood3d.PassPlan {
        geometry: [
            blood3d.sphere_geometry(0.8,48,24)?,
            blood3d.plane_geometry(3.0,3.0,1,1)?
        ]
        passes: [
            blood3d.RenderPass {
                clip_space: true, width: 512, height: 512
                draws: [blood3d.PassDraw { geometry: 0, code: 1 }]
            },
            blood3d.RenderPass {
                draws: [blood3d.PassDraw { geometry: 1, code: 0xef8833, source: .Some(0) }]
            }
        ]
    }
    let camera = blood3d.Camera {}
    camera.eye.y = 0.0
    camera.target.y = 0.0
    std.sys.write_text("scene.html",blood3d.passes_html(plan,camera,blood3d.Lighting {})?)?
}
```

`PassPlan.geometry` contains reusable meshes. Passes execute in array order, and the last color attachment fills the canvas. `geometry` and `source` are zero-based indices. A source must point to an earlier pass. Its color texture is copied through the destination mesh's `uv` coordinates with no second lighting or sRGB transform. Alternatively supply `maps` for [color and normal textures](mapping.md). Use `pass_package(plan,camera,lighting,move assets)?` for image assets.

Leave both dimensions zero to follow the canvas or fix both in pixels. Set `samples` to zero or a supported count of at least two. Use `viewport` and `scissor` as [x, y, width, height] rectangles measured from the bottom left. A scissor also limits the background, depth and stencil clears. A pass uses the scene camera by default. Set `clip_space` for an identity camera with coordinates between −1 and 1 on all axes. The browser checks hardware limits when allocating the target.

## Light and shade a pass

Use [`RenderPass.rig`](lighting.md) for multiple lights, shadows, fog and an environment. Set [`PassDraw.material`](materials.md) for standard, physical or classic shading. A glass surface can sample an earlier pass using `transmission_source`. Try the [copper knot](../examples/browser/lighting/main.blood) or [material board](../examples/browser/materials/main.blood).

## Configure a draw

`PassDraw.model` is an invertible affine matrix in column order. `code` is the nonzero 24-bit identifier. Set `unlit` to skip lighting. The following [DrawState](../src/browser_passes.blood) fields also work on the JavaScript draw list.

| Field | Behavior |
| --- | --- |
| `depth_test`, `depth_write`, `depth_func` | Test and write default to true. The default comparison is `lequal`. Other choices are `never`, `less`, `equal`, `greater`, `notequal`, `gequal`, `always`. |
| `stencil` | Supply a `StencilState` with `func`, `ref`, `read_mask` and `write_mask`. The comparison names match depth. Set `fail_op`, `depth_fail` and `pass_op` to `keep`, `zero`, `replace`, `incr`, `decr`, `invert`, `incr_wrap` or `decr_wrap`. |
| `color_mask`, `cull`, `polygon_offset` | Four RGBA write flags, culling of `none`, `front`, `back` or `front_and_back`, plus a factor and units for depth bias. Reflected models reverse front winding. |
| `base_color`, `opacity`, `alpha_test` | Linear RGB multiplier, opacity and rejection threshold in [0,1]. Texture, vertex and draw alpha multiply together. Zero alpha is discarded. `ignore_alpha` forces opaque coverage. |
| `planes` | Up to six world-space planes [a, b, c, d]. Keep fragments where every ax + by + cz + d is nonnegative. |
| `blend` | `none`, `alpha`, `add`, `subtract` or `multiply`. Blending uses framebuffer values. For transparent surfaces usually disable depth writes. |
| `order`, `center` | Lower orders draw first. Within one order, opaque draws run near to far, then blended draws far to near. Set the local sort center for off-center geometry. Equal distances preserve input order. Sorting is per draw. Intersecting transparent triangles can still require splitting a mesh. |

Use a lower `order` for a stencil writer. Disable color and depth writes, set `ref` to 1 and `pass_op` to `replace`. On the visible draw, use `func: "equal"`, `ref: 1` and `write_mask: 0`.

The final ID pass disables blending and multisampling to preserve exact object codes. It respects alpha discard, clipping, stencil, depth and culling. A fully masked RGB draw stays invisible. A visible draw writes all three ID bytes.

## WebGL2 host

See [render targets](targets.md) for multiple color attachments, depth sampling, cube faces, mip levels, readback and resizing. `makeDrawList(canvas,entries,{lighting})` takes entries with `mesh`, optional `model`, `code`, `state`, `unlit` and [maps](textures.md). Call `list.submit(camera,ids,time)` inside a target pass. It inherits the active framebuffer, viewport and scissor, and restores raster state, shader program, VAO, uniform buffer bindings, samplers and texture bindings on return. [Programmable draws](shaders.md) use `shader` for automatic ID output with custom clipping. The low-level JS `shaders` pair still owns its ID output. Dispose the list separately from its targets.

Run `npm run test:passes` and `npm run test:targets` for the GPU tests. The public example also runs in `npm run test:examples`.
