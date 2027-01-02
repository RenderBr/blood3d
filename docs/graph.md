# Editing a Blood scene

Use `SceneGraph` when a node needs to keep its identity across edits. This API is in the development checkout. It runs in native Blood and Wasm. You can keep using `Scene` and `resolve` for one-time layout.

```blood
namespace gallery

test "move a branch and export its current view" {
    let scene = blood3d.Scene { nodes: [
        blood3d.Node { id: "box", shape: .Box, parent: "rig", color: 0xe58a3d },
        blood3d.Node { id: "rig" }
    ] }
    let graph = blood3d.SceneGraph.from_nodes(scene.nodes)?
    let box = graph.find("box")?
    let rig = graph.find("rig")?
    let pose = graph.local(rig)?
    pose.position.x = 1.0
    graph.set_local(rig, pose.position, pose.rotation, pose.scale)?
    assert graph.find("box")? == box
    assert graph.state(box)?.bounds.min.x == 0.5
    let report = graph.report(scene.camera, scene.lighting, 1)
    assert report.diagnostics.is_empty()
    let page = blood3d.report_html(report)
    assert page.contains("WebAssembly.instantiate(")
}
```

## Identity and edits

- Start with `SceneGraph.new()` and `create(Node { ... })?` in parent-first order, or import an unordered list with `from_nodes`. Import copies local node data. Placement, framing and assertion rules stay with the authored scene.
- Keep handles within their originating graph. A handle contains a slot and a generation. Removal invalidates the entire subtree even if the same ID or slot is later reused. `find(id)` returns the current handle. Failed operations propagate a `Diagnostic` with a code, object and repair hint.
- `clone_node(handle, new_id)` copies one node under the same parent, including visibility, layer mask and order. `traverse(handle)` returns a depth-first snapshot, starting with the node itself, in child insertion order. Hidden nodes are included.
- `local(handle)` returns a copy. `set_local` takes translation in meters, Euler rotation in radians using the node's rotation order, and nonzero scale. World matrices are parent world × local. Shape dimensions affect geometry only.
- `attach(child, group)` and `reparent(child, group)` keep local transforms. `detach(child)` makes a root with the same local transform. This differs from Three.js `Object3D.attach`, which attempts to preserve world pose. Only groups can have children.
- `state(handle)` returns the cached world matrix, world-space bounds, version counters and display settings. Transform edits validate the changed subtree before publishing it. Bounds are recomputed from children up both affected ancestor chains. They include hidden geometry. An empty group has empty bounds. Versions count cache updates.
- `hide(handle, true)` hides descendants too. Pass `false` to restore the branch. `set_layers(handle, bits)` applies to the individual node and defaults to mask 1. `set_order(handle, value)` sets a signed order, initially 0. `report(camera, lighting, mask)` emits visible entries whose layer bits intersect the mask, sorted by order then ID. Renderer picking colors belong to that report and can change when its order changes.
- `snapshot(camera, lighting)` copies all current nodes for a fresh `resolve`. It omits runtime display settings. `report_html(report)` exports a standalone viewer for the current frame.
- Call `drain_events()` regularly to consume the queued changes and release their storage. Events record the ID, handle and operation. Creation includes bulk imports in parent-first order. A transform or hierarchy edit emits one event at the edited node. Display setters emit one event per call. `remove(handle)` emits one per removed node, children before parents. Failed edits and unchanged parent assignments emit nothing.

## Apply a transform edit in a browser

For an application that passes Blood reports to JavaScript, keep one renderer and update its model matrices between frames. Dynamic mode groups consecutive objects of the same shape. It also batches alternating pairs such as a box and sphere repeated four or more times.

```js
const renderer = makeRenderer(canvas, { ...world, dynamic: true, trackedTransforms: true })
function showPose(report) {
  const changed = renderer.updateTransforms(report)
  renderer.draw(report.camera)
  return changed
}
```

This method updates changed model matrices in place. It returns the number of changed draws. It requires the same ordered mesh IDs, geometry types and materials. Lighting stays fixed at construction. After structural edits that change the draw list, construct a renderer for the new report. Validation happens before any live matrix changes. The renderer reuses 64 bytes of staging space per mesh after the first report.

Dynamic mode accepts an uncompiled world of built-in boxes, spheres and planes. It preserves draw order and uses full geometry for both color and object IDs. Isolated shapes use ordinary draws. To force individual draws throughout, use `fast: false` on an uncompiled world.

For sparse edits, call `renderer.setMatrix(index, values, offset = 0)` before drawing. The index addresses `renderer.draws` in source order, skipping groups. The method copies 16 column-major float values starting at the given element offset. Include the object dimensions in the three basis columns, just as in `renderer.draws[index].matrix`.

With `trackedTransforms: true`, use `setMatrix` or `updateTransforms` for every change. The renderer owns a copy of the transforms and writes updates straight into a matrix buffer. Use `renderer.draws[i].matrix` to read the current pose. Material colors and picking IDs stay in a separate static buffer. Consecutive updates upload as one span per batch. Consecutive writes extend a range without updating the bitset. If a gap appears, the renderer records the previous range in the bitset and tracks scattered writes with one bit per draw. Repeated writes to one object take effect on the next draw. A full report still validates every object. If existing code writes directly to `renderer.draws[i].matrix`, omit `trackedTransforms` so the renderer scans every instance for edits.

Newly exported interactive and controls HTML uses tracked dynamic mode automatically. Regenerate existing pages to update the embedded renderer. Static compiled plans, custom surfaces and the fast path can bake transforms into geometry and require rebuilding.

## Reproduce the Three.js comparison

After [developer setup](../README.md#develop-the-package), run `npm run test:conformance`. The [Blood probe](../tools/graph_probe.blood) produces a retained report and a full resolve before and after moving a nonuniformly scaled rig and reparenting the occluder. The [reference](../tools/test-conformance.mjs) independently builds the r188 hierarchy, bounds, camera, colors and shaders. Both use the package's indexed unit box, the same 240 × 320 portrait viewport, 60° vertical field of view, fixed scene time zero and seed 188. No animation or random inputs enter the frames.

| Check | Required result |
| --- | --- |
| Retained and full reports | Identical decoded data, no diagnostics |
| Camera and world matrices, world box extrema | Absolute error at most 0.00001 per component |
| Frustum query | Exact inside, crossing or outside result |
| Opaque ID pass | Every RGBA8 byte identical, black background, no antialiasing |
| Shaded pass | At most one byte level per channel, including edges |
| Editing the graph | The rear box becomes visible without another geometry upload |

The fixed camera faces −Z, so the reference view-space normals and world-space light share axes. Both shaders write RGB tint times irradiance raised to 1/2.2. Three.js uses linear sRGB output with no further conversion. The negative controls shift the rig by 0.1 m, substitute a picking ID and remove the lighting exponent. Each must fail the relevant comparison.

Inspect `out/conformance/results.json`, `frames.json` and the paired PNGs. Red error maps show maximum absolute channel difference multiplied by 16 and clamped to 255. The `broken-*` maps intentionally show differences.

Run `npm run benchmark:conformance` to repeat the checks and then time the revealed frame separately in `out/conformance/timing.json`. This small fixture measures render submission, synchronized readback and available GPU queries. It excludes construction and graph edits. Check the recorded backend before interpreting timing, especially with software rendering. See [renderer benchmarks](../BENCHMARK.md) for larger workloads.

For installed Chrome, use `node tools/test-conformance.mjs --timing --chrome`. Its captures and timings go to `out/conformance-chrome/` so you can compare backends without overwriting the default run. A missing or disjoint GPU timer yields `null`.
