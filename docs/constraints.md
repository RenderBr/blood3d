# Spatial constraints

Use the `placements` field of a [Blood scene](../src/model.blood) to describe how objects should fit together. The [shelf example](../examples/shelf/scene.blood) spaces books of different sizes, aligns their fronts, rests them on a shelf and points a wooden bird at a green sphere. The books share a rotated, nonuniformly scaled parent.

```blood
placements: [
    face_target("bird", "finial"),
    relative_to("finial", "red", .Right, 0.1),
    place_on("finial", "shelf"),
    align_edge("red", "shelf", .Front),
    align_edge("gold", "red", .Front),
    align_edge("blue", "gold", .Front),
    place_on("red", "shelf"), place_on("blue", "shelf"), place_on("gold", "shelf"),
    distribute(["red", "blue", "gold"], "shelf", .X, 0.12)
]
```

## Choose a rule

Node transforms are authored relative to the parent. Placement rules use **world-space axis-aligned bounds** after those transforms, including the bounds of all descendants of a group. Distances are finite nonnegative meters. Directions are independent of the camera.

| Axis | Negative side | Positive side |
| --- | --- | --- |
| `.X` | `.Left` | `.Right` |
| `.Y` | `.Below` | `.Above` |
| `.Z` | `.Behind` | `.Front` |

- `relative_to("keyboard", "mouse", .Left, 0.08)` sets the keyboard’s maximum X to the mouse’s minimum X minus 8 cm. Only X changes. A zero gap brings the two bounds into contact along that axis.
- `align_edge("keyboard", "mouse", .Front)` matches the maximum Z of both bounds. Use `.Behind` for minimum Z.
- `distribute(["a", "b", "c"], "shelf", .X, 0.12)` places the listed objects in order of increasing X. It reserves 12 cm at each end and divides the remaining space after subtracting the object widths into equal interior gaps. Supply at least two distinct, nonoverlapping subtrees. For equal widths or identical starting coordinates, the list order still wins.
- `face_target("bird", "finial")` rotates the bird’s whole subtree around its world origin. Its transformed local +Z points at the center of the finial’s world bounds. The shortest rotation retains the existing scale and shear. For a half turn, the axis is world Y projected perpendicular to the forward direction, or world X when the absolute Y component is at least 0.99.
- `center_on("ball", "base")` centers the X and Z bounds. `place_on("ball", "base")` sets the bottom Y to the top of an axis-aligned box or plane. Add a separate `Support` check to verify the center lies over the base. A relative gap alone does not test support or mesh collisions.

## Resolution and diagnostics

`resolve` computes the hierarchy, applies the placements, then fits the camera and runs assertions. Movement affects the entire subtree and recomputes ancestor bounds. A reference cannot contain the moving object or be its descendant. Both must have nonempty bounds.

The [solver](../src/constraints.blood) follows dependencies before applying a rule. In the example, distribution moves the red book first, then the sphere moves relative to the book and the bird turns to face the sphere. Independent rules use declaration order as the tie breaker. Each node can have one writer per world axis and one facing target. `center_on` occupies both X and Z. The solver checks the final relationships and rejects incompatible changes instead of returning a partially resolved scene. For example, rotating a nonspherical object after aligning it can change the aligned edge. Keep the support geometry fixed and aim a child independently in that case.

Read `diagnostics[].object`, `related_ids` and `hint` in the [CLI output](cli.md).

| Code | Suggested fix |
| --- | --- |
| `node.not_found` | Correct the missing moving or reference ID. |
| `placement.invalid` | Check the number of objects, subtree relationships, bounds and distances. |
| `placement.cycle` | Break the indicated dependency cycle by anchoring one member. |
| `placement.conflict` | Remove competing rules, separate overlapping subtrees or isolate a rotation. |
| `placement.no_space` | Increase the span, shrink the objects or reduce the inset. |
| `placement.coincident` | Separate the facing origin and the target center. |
| `support.unsupported` | Use an axis-aligned box or plane for `place_on`. |

## Try it

```sh
node tools/cli.mjs describe distribute --json
node tools/cli.mjs validate examples/shelf --json
node tools/cli.mjs render examples/shelf --pose front --require-visible red --out out/shelf --json
```

Run `blood test --frozen` for the [native tests](../src/constraints_tests.blood) and `npm run test:constraints` for the [cross-target checks](../tests/test-constraints.mjs). These compare native and WebAssembly matrices and bounds to within 0.00001, then check the same relationships after resizing and rotating the books’ parent. The original shelf stays fixed.
