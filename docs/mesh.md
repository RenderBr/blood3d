# Custom meshes in Blood

The [two-material panel](../examples/browser/custom-geometry/main.blood) builds a square from four vertices and six indices. It shares positions and UVs in one buffer, generates normals and tangents, and exports a self-contained HTML file. The upper-left triangle is blue and the lower-right triangle is amber.

## Build the example

Use Blood 0.0.30 with this checkout. The published v0.1.3 package predates `Geometry`. Once the locked dependency is cached with `blood pkg fetch --frozen`, run the [example builder](../examples/browser/build-example.ps1) from the repository root in PowerShell.

```powershell
./examples/browser/build-example.ps1 custom-geometry
```

Open `out/custom-geometry/gallery/scene.html` in a WebGL2 browser. If you use an existing Blood application linked to this checkout, copy the example's `main.blood` into the application, match its namespace and run `blood run --offline --frozen`.

## Define a mesh

Use `blood3d.Geometry` with the fields below. Every index and offset starts at zero.

| Field | How to use it |
| --- | --- |
| `buffers` | Supply flat `VertexBuffer.data` arrays. Blood stores values as `f64` to preserve the full integer range. The browser packs each buffer to its declared `type`, one of `f32` (default), `u8`, `i8`, `u16`, `i16`, `u32` or `i32`. |
| `attributes` | Each `Attribute` names a buffer, a component count (`size` from 1 to 4), an `offset` within a record and its `stride`. Both layout fields count scalar values. A zero stride defaults to `size`. The maximum record is 255 bytes. |
| `indices` | Use `Vec<u32>` for indexed triangles or omit it for three consecutive vertices per face. The WebGL2 renderer selects 32-bit indices for 65,536 or more vertices. |
| `materials`, `groups` | Provide RGB24 tints and `DrawGroup { start, count, material }` entries. Each material selects a tint by index. By default the mesh uses its first tint, or white if materials are omitted. |
| `start`, `count` | Limit the draw to a range intersected with each group. Count indices for indexed meshes and vertices otherwise. Select whole triangles. A geometry count of zero includes the remaining stream. Each group requires a positive count. |
| `instances` | Defaults to one. An attribute with `divisor: 2` advances every two instances. A zero divisor advances per vertex. |

The required `position` attribute has three components. Optional per-vertex fields include `normal` (3), `tangent` (4) and `uv` or numbered UV sets (2). The default viewer multiplies tint by `color` (3 or 4 components, opaque output) and translates each instance by its `offset` (3 components, positive divisor). The [WebGL2 API](geometry.md) also supports application-defined attributes with custom shaders.

Integer buffers can pass numeric values as floats, use `normalized: true` for fractional values, or use `integer: true` for integer shader inputs. The flags are mutually exclusive. Unsigned normalized values map to [0, 1] and signed values to [−1, 1].

## Edit positions and rebuild shading

Insert this code after defining the panel and before exporting it. Moving a vertex in a shared buffer preserves its UV coordinates.

```blood
// Vertex 2, component Y, five scalars per record.
panel.update(0, 2 * 5 + 1, [1.5])?
panel.generate_normals()?
panel.generate_tangents()?
```

- `update(buffer, offset, values)` patches scalar values. `update_indices(start, values)` patches indices. Invalid ranges or values fail before any write. A patch keeps existing storage lengths.
- `validate()` checks the layout, conversion flags, streams, indices, groups and attribute lengths. `geometry_html(panel, camera, lighting)?` validates before embedding the data. Failures return a `Diagnostic` with a code, object and repair hint.
- `bounds()` gives the local axis-aligned box of every position, including unused vertices. It excludes instance translations. Draw ranges and groups only affect rendering.
- `generate_normals()` accumulates triangle area vectors at each shared vertex. Duplicate vertices to preserve hard edges. Unindexed triangles have flat normals. Unused and degenerate vertices with no area contribution receive zero.
- `generate_tangents()` requires normals and uses `uv`, falling back to `uv0`. It orthogonalizes each tangent against the normal and stores handedness in the fourth component. A degenerate UV triangle contributes nothing.
- Both generators process the whole mesh. They append an attribute when missing or refresh an existing nonoverlapping `f32` field in place. Recompute derived fields after edits. The standalone page contains the exported snapshot. To patch a live GPU buffer from JavaScript, use [updateBuffer or updateIndices](geometry.md).

Run `blood test --frozen` to exercise the native validation and generation tests, including the 65,537-vertex fixture.
