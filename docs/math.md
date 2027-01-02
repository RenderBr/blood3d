# Spatial math and camera views

The Blood API uses meters, radians, right-handed axes, +Y up, camera forward along −Z and column-major matrices. A product `a.mul(b)` applies `b` first. The math runs on both native and WebAssembly targets.

## Project a point into a viewport

This test uses only the `blood3d` dependency. It places the camera target at the center of an 800 × 600 viewport and recovers the original position from its screen coordinates and depth.

```blood
test "camera target round-trip" {
    let camera = blood3d.Camera {}
    let lens = blood3d.Lens { zoom: 1.2 }
    let rect = blood3d.Viewport { width: 800.0, height: 600.0 }
    let .Some(v) = blood3d.perspective_view(camera, lens) else { assert false; return }
    let .Some(p) = v.world_to_screen(camera.target, rect) else { assert false; return }
    assert p.x == 400.0 && p.y == 300.0
    let .Some(world) = v.screen_to_world(p, rect) else { assert false; return }
    assert world.distance(camera.target) < 0.0001
}
```

Screen X and Y are measured from the upper left. Depth stays in WebGL normalized device coordinates, −1 at the near plane and +1 at the far plane. `project` and `unproject` work directly in normalized device coordinates on all three axes. Projection may succeed outside the viewport. Use `v.frustum(bounds)` for an axis-aligned box classification of `inside`, `crossing`, `outside` or `empty`. This does not test occlusion.

## Choose a view

| Function | Behavior |
| --- | --- |
| `perspective_view(camera, lens)` | Uses vertical FOV, aspect and positive near distance. |
| `orthographic_view(camera, bounds, lens)` | Uses `OrthoBounds { left, right, bottom, top }` in world units. Zoom is centered on the bounds. The near plane may be zero. |
| `stereo_views(camera, zoom, separation, focus)` | Returns left and right eyes with parallel axes and off-center projections. Separation and focus distance are measured in meters. Both eyes include layer 0. The left also includes layer 1 and the right includes layer 2. |
| `cube_views(eye, near, far)` | Returns six WebGL cube views in +X, −X, +Y, −Y, +Z, −Z order with the cube target projection convention. |
| `camera_at(tiles, x, y)` | Queries an array of `CameraTile { camera, viewport }` pairs. The last overlapping viewport wins. The right and bottom edges are exclusive. |

Each constructor returns `.None` for invalid or singular settings. `CameraView` caches the view matrix, projection, combined clip matrix and its inverse. Build a fresh view when the camera or lens changes. Set `Lens.layers` to a 32-bit mask and call `v.includes_layers(object_mask)` to check for shared bits. A mask of 1 selects layer 0.

Use `Lens.offset` with `.Some(ViewOffset { full_width, full_height, tile })` for a crop of a larger view. The tile is a `Viewport` in the full image. For perspective projection this also sets the aspect from the full image size. The destination viewport passed to `world_to_screen` is independent of the crop.

These view helpers provide projection math for queries and custom rendering. The standalone HTML viewer continues to render the scene's single perspective camera. Stereo rendering, cube targets and automatic per-layer filtering require a rendering integration.

## Rotations, transforms and colors

Set `Node.rotation_order` to `.Xyz`, `.Xzy`, `.Yxz`, `.Yzx`, `.Zxy` or `.Zyx`. The default stays `.Zyx` for existing scenes. Three.js defaults to `.Xyz`. Angles in `Node.rotation`, `quaternion(angles, order)` and `euler_angles(q, order)` always occupy their corresponding X, Y and Z slots. Near gimbal lock, compare orientations instead of individual angles.

- `Trs { position, rotation, scale }.compose()` applies scale, quaternion rotation and translation in that order. Call `matrix.try_inverse()` for a checked inverse.
- `decompose(matrix)` represents reflections with a negative X scale. It rejects singular scales, nonfinite values, projective transforms and shear. A rotated child under nonuniform parent scale can have shear. Keep the full matrix in that case.
- `a.interpolate(b, t)` uses vector interpolation for position and scale and shortest-arc spherical interpolation for orientation.
- `rgb_channels(color)` maps RGB24 bytes to unit channels. `rgb24(channels)` clamps and rounds finite channels and rejects nonfinite values. Use `.lerp()` on the channels to mix them. These operations preserve the supplied color space.

## Verification

Run `blood test --frozen` for native edge cases and `node tools/test-math.mjs` for a Wasm comparison against the pinned Three.js reference. The comparison uses a tolerance of 0.001 pixel for screen positions, 0.0001 meter for unprojected positions and 0.00001 for other components. It covers all six Euler orders, reflected transforms, interpolation, nested bounds, clipping, asymmetric crops, array viewports, stereo eyes and every WebGL cube face.
