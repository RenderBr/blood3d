# Picking in Blood

Use `screen_ray` to ask which surfaces a pointer crosses. This API runs in native Blood and Wasm without a WebGL context. Use the current checkout with Blood 0.0.30.

## Pick a box

```blood
namespace gallery

pub fn main() fails { blood3d.Diagnostic } {
    let camera = blood3d.Camera {}
    let graph = blood3d.SceneGraph.from_nodes([
        blood3d.Node { id: "crate", shape: .Box, position: camera.target }
    ])?
    let rect = blood3d.Viewport { width: 640.0, height: 480.0 }
    let .Some(view) = blood3d.perspective_view(camera, blood3d.Lens {}) else { return }
    let ray = blood3d.screen_ray(view, rect, 322.5, 240.5)?
    ray.side = .Front
    let hits = ray.graph(graph)?
    assert hits.len() == 1 && hits[0].id == "crate"
}
```

Pass pointer coordinates and a viewport in the same units, measured from the top left. Use half-pixel offsets to sample exact pixel centers. The right and bottom edges are exclusive. For a split view, select the tile with `camera_at` and use its camera and viewport together.

Perspective rays start at the camera eye. Orthographic rays start on the plane through the eye, at the pointer's horizontal and vertical offsets. Both inherit the view's layer mask, zoom, tile offset and clipping planes. For perspective rays away from center, clipping distances along the ray increase to keep the same camera depth. The projection matrix determines these distances at f32 precision.

## Query geometry directly

To cast from a world position, construct `blood3d.Raycaster { origin: camera.eye, direction: camera.target.sub(camera.eye) }`. Directions are normalized when queried. The default ray includes layer 1, both triangle sides and all nonnegative distances. Set `layers`, `near`, `far` and `side` (`.Front`, `.Back` or `.Double`) before querying. A layer mask matches when at least one bit overlaps. Both distance limits are inclusive.

| Query | Geometry tested |
| --- | --- |
| `ray.graph(graph)?` | The current [retained graph](graph.md). Hidden subtrees are skipped. Node transforms, dimensions and layer masks apply to the built-in box, sphere and plane triangles. |
| `ray.geometry("panel", mesh, world, layers)?` | [Custom geometry](mesh.md) with indexed or consecutive vertices. The active draw range intersects the material groups. An instanced `offset` is applied before the affine world transform. The transform defaults to identity and layers to 1. |
| `ray.drawing("path", drawing, layers)?` | [Drawing](drawing.md) point and sprite centers, connected lines and independent segments in world coordinates. Set `point_threshold` and `line_threshold` separately. Both default to 0.01 world units. Layers default to 1. |

Each call returns a `Vec<blood3d.RayHit>` sorted by increasing distance, then object ID. An empty vector means a miss. A ray through a solid can hit the entry and exit surfaces. A ray exactly on a shared edge can hit both adjacent triangles.

| Hit field | Meaning |
| --- | --- |
| `id`, `distance`, `position` | Object ID, world distance along the normalized ray and world point on the object. |
| `face`, `instance` | Optional zero-based triangle and instance indices. Triangle indices refer to the original stream before draw filtering. |
| `normal`, `uv` | Triangle hits supply a world unit normal facing the ray origin, using interpolated vertex normals when available. UVs interpolate `uv` or `uv0` when present. Built-ins use a unit square per flat face or longitude and latitude on spheres. |
| `mark`, `item`, `distance_to_ray` | For drawings, the zero-based mark and point or segment index, plus the world separation between the closest points on the mark and ray. |

The ray query includes occluded surfaces. It does not evaluate fragment discard, custom vertex shaders, dash gaps or screen-space stroke widths. Use the browser's opaque ID pass for the visible pixel. Invalid ray parameters, out-of-bounds pointers and singular model transforms report `ray.invalid`, `ray.viewport` and `ray.transform` respectively.

## Verify the comparison

Run `blood test --frozen` and `node tools/test-raycast.mjs` from this checkout. The [Wasm probe](../tools/raycast_probe.blood) samples overlapping boxes, instanced panels and misses with both camera types. The [browser test](../tools/test-raycast.mjs) compares ordered hits with Three.js r188, including face and instance indices, distance, world positions, normals and UVs. It checks the nearest opaque box against the WebGL ID buffer at the same pixel.
