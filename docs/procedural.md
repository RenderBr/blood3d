# Procedural geometry in Blood

All constructors return a [Geometry](mesh.md) and can fail with a `Diagnostic`. Use `?` inside a function declaring `fails { blood3d.Diagnostic }` or handle the diagnostic with `catch`. Lengths are in meters. Angles are in radians. Segment counts are `u32`. Public `Point2` and `Point3` use `f32` coordinates.

The [hollow trefoil](../examples/browser/procedural/main.blood) sweeps an elliptical profile with a hole along an open spatial curve. It assigns gold and turquoise strips to the outer wall and a darker color to the bore. Copy the example into a `gallery` application using this checkout and run `blood run --offline --frozen` to produce `scene.html`.

## Choose a constructor

| Blood function | Geometry and parameter rules |
| --- | --- |
| `plane_geometry(width,height,nx,ny)` | Centered XY plane facing +Z. At least one segment per axis. |
| `box_geometry(width,height,depth,nx,ny,nz)` | Six independent planes with hard edges. Face order is +X, −X, +Y, −Y, +Z, −Z. |
| `circle_geometry(radius,segments)`, `ring_geometry(inner,outer,segments)` | XY disc or annulus. Use the disc for zero inner radius. |
| `sphere_geometry(radius,width,height)` | Y-up sphere. Width and height count segments, minimum 3 and 2. Pole UVs shift by half a sector. |
| `torus_knot_geometry(radius,tube,tubular,radial,p,q)` | A closed (p,q) knot. Use positive coprime windings for a single loop and more than 2 × (p + q) tubular segments. |
| `torus_geometry(radius,tube,radial,tubular)` | Ring in XY, major radius greater than tube radius. Both segment counts start at 3. |
| `cylinder_geometry(top,bottom,height,radial,vertical,open)` | Y-axis frustum. One radius can be zero. At least one vertical segment. Set `open` to omit caps. |
| `cone_geometry(radius,height,radial,vertical,open)` | Cylinder with a zero top radius. |
| `lathe_geometry(points,segments)` | Revolve `Point2` samples around Y. X is a nonnegative radius. Order the profile bottom to top for outward faces. Axis contacts drop one collapsed triangle per sector. |
| `capsule_geometry(radius,length,cap_segments,radial)` | Revolved hemispheres with a straight middle of the requested length. Positive cap segments. |
| `platonic_geometry(solid,radius,detail)` | `.Tetrahedron`, `.Octahedron`, `.Icosahedron` or `.Dodecahedron`. Radius is the distance from the origin to each vertex. |
| `polyhedron_geometry(points,indices,radius,detail)` | Supply `Point3` vertices and outward `u32` triangle triples. Each face becomes (detail + 1)² triangles, projected onto a sphere. Level zero has flat shading. Higher levels use radial normals. |
| `shape_geometry(contour,holes)` | Triangulate a planar profile at Z = 0. |
| `extrude_geometry(contour,holes,depth)` | Sweep from zero to positive Z. |
| `extrude_path(contour,holes,path)` | Parallel-transport the profile along a sampled 3D path. |
| `tube_geometry(path,radius,radial)` | Sweep a smooth circular cross-section without end caps. |

Lengths must be finite and positive except where noted. Radial segment counts start at three. Requests below a minimum fail explicitly. The safety limit is 1,048,576 samples per grid or corners per subdivided polyhedron. Separate faces, walls and caps may increase the final mesh size. The [native tests](../src/procedural_tests.blood) check counts, winding, seams, UVs, invalid dimensions, holes, bounds and subdivision.

## Sample paths and triangulate profiles

Use `line_path(a,b,segments)`, `quadratic_bezier_path(a,b,c,segments)` or `cubic_bezier_path(a,b,c,d,segments)` with `Point3` controls. They return evenly spaced parameter samples including both endpoints. `ellipse_path(center,rx,ry,start,sweep,segments)` produces `Point2` samples of an ellipse or circular arc, including the closing point on a full turn. For each function the result has segments + 1 samples.

```blood
let center = blood3d.Point2 { x: 0.0, y: 0.0 }
let turn = 2.0 * std.f32.PI
let outer = blood3d.ellipse_path(center, 0.9, 0.7, 0.0, turn, 32)?
let bore = blood3d.ellipse_path(center, 0.4, 0.25, 0.0, turn, 16)?
let plate = blood3d.extrude_geometry(outer, [move bore], 0.2)?
```

`catmull_rom_path(points,segments,closed,tension)` samples a uniform Catmull-Rom spline through `Point3` controls. Segment count applies to each interval. Use tension 0.5 for standard uniform interpolation. Closed splines repeat the first sample at the end.

Contours can be concave and wound in either direction. A repeated final point is optional. Use strictly interior holes. Touching, intersecting and nested outlines are invalid. The triangulator checks for intersections, normalizes winding, bridges each hole and clips convex ears. It accepts at most 4,096 unique input corners across all rings.

The first profile frame faces the initial path tangent. Its X axis starts from the projection of world X, switching to world Y near an X-aligned tangent. Parallel transport keeps the orientation stable through inflections. Use distinct consecutive samples, avoid exact reversals and keep the section smaller than the bend radius. Sweeps do not detect self-intersections. A repeated first and last path sample closes the sweep, suppresses end caps and spreads residual frame rotation over the length of the path.

## Connect 2D curves

Use `Path2.new(start)?` with a `Point2`. Append a straight edge with `line_to(end)?`, a Bézier segment with `quadratic_to(control,end,segments)?` or `cubic_to(first,second,end,segments)?`, or a uniform spline with `spline_to(points,segments)?`. Segments on a spline count subdivisions per interval. The default tension is 0.5. Adjacent commands share their common endpoint. Invalid samples fail before the path changes.

Call `path.points()` to consume the path and obtain a contour for a shape, hole, extrusion or [glyph](text.md). The polygon builder connects the last point to the first. The [lettering example](../examples/browser/text/main.blood) uses this API to draw curved inner and outer contours.

## Output layout

The indexed triangle list uses an interleaved `f32` stream of eight scalars per vertex. Position starts at 0, normal at 3 and UV at 6. Periodic surfaces duplicate seam vertices for independent UVs. Spherical UVs can extend outside [0,1] at poles and seam crossings. Flat shapes and end caps use XY profile coordinates as UVs. Wall UVs measure normalized outline and path distances.

For an open extrusion with N total profile corners, H holes and S path segments, both caps together use 2 × (N + 2H − 2) triangles. They are followed by one strip of 2S triangles per edge, outer contour first, then holes in input order. The trefoil example has 64 corners, one hole and 192 path segments, producing 24,832 vertices and 24,704 triangles.
