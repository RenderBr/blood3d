# Animate a glTF character

[Pocket puppet](../examples/browser/rigs/main.blood) blends two dances and blinks on a third track. Its body and eyes share a four-joint skeleton. The [model](../examples/browser/rigs/puppet.gltf) is an original MIT fixture. Rebuild it with `node tools/generate-puppet.mjs` from a development checkout.

Run `./examples/browser/build-example.ps1 rigs` with Blood 0.0.30 and the locked dependency cached. Open `out/rigs/gallery/scene.html`, pause the dance, orbit the puppet and switch to IDs. The eyes and body keep distinct selection colors through the whole loop.

## Sample two independent instances

```blood
let model = blood3d.import_gltf("puppet.gltf",std.sys.Fs.read("puppet.gltf")?)?
let rig = blood3d.bind_rig(move model)?
let dancer = blood3d.RigInstance { actions: [
    blood3d.AnimationAction { clip: "Dance", weight: 0.65 },
    blood3d.AnimationAction { clip: "Wave", weight: 0.35 },
    blood3d.AnimationAction { clip: "Blink" }
] }
let other = dancer.clone()
other.actions[0].speed = -0.5
let a = rig.sample(dancer,0.75)?
let b = rig.sample(other,0.75)?
```

[Import](gltf.md) the bytes once. Binding validates the model, indexes clips and stores the original data in a shared `GltfRig`. Clones own their action settings. Each sample returns independent nodes, joint matrices and geometry at the requested time in seconds. An empty instance uses the imported rest pose. The sampler has no filesystem or browser dependencies.

- `clip` accepts a unique name or a stable imported ID such as `animations-0`. Use the ID if names repeat. Set `start`, `speed`, `weight`, `looping`, `cycles` and `hold` as in the [animation mixer](animation.md). Each property blends independently. Total weight below one leaves a proportion of its authored rest value. Higher totals normalize. This path accepts normal blending only.
- Translation, rotation, scale and morph weight channels support STEP, LINEAR and CUBICSPLINE. Linear rotations use spherical interpolation. Cubic channels use the original incoming and outgoing tangents scaled by the key interval. Quaternion samples are normalized. TRS channels start from `GltfNode.rest_trs`, in XYZ translation, XYZW rotation and XYZ scale order. Matrix-authored nodes may animate weights only.
- Node weights override mesh defaults. Missing weights start at zero. The sampler applies relative POSITION, NORMAL and TANGENT deltas before skinning. Tangent handedness is preserved. Skin influences normalize across paired JOINTS_n and WEIGHTS_n sets. Unbound indices, negative weights and zero sums return diagnostics. A missing inverse bind matrix accessor means identity.
- `pose.palettes[skin][joint]` is a column-major joint world matrix times its inverse bind matrix. Shared skins evaluate once per pose. Normals and tangents use the weighted linear transform and normalization. Strong nonuniform joint scaling may distort shading.

## Query and render a pose

`pose.surfaces` contains one entry per active primitive in node order. `surface.node` and `surface.primitive` retain the source indexes. Use `surface.geometry` and `surface.model` together. Skinned positions already include the joint world transforms, so their model matrix is identity. Unskinned meshes retain their animated world matrix.

```blood
let state = view.frustum(a.surfaces[0].bounds)
let hit = a.pick(ray)?
```

Bounds enclose the actual transformed vertices in world space. Use a [camera view](../src/views.blood) for each frustum check. [Picking](raycast.md) uses the current bounds and deformed triangles, with the closest hit carrying the mesh node ID. It tests geometry independently of material transparency.

For an offline page, call `blood3d.rig_html(move rig,dancer,camera,move lights,48,24)?`. The final two numbers request 48 frames at 24 fps. The native exporter samples the pose at each timestamp. The browser updates geometry buffers and model matrices before shadow, depth, color and ID rendering. It keeps one GPU allocation per draw and invalidates cached shadows on pose changes.

This experimental exporter targets short loops. It stores baked vertex samples in the page, with a limit of 16,777,216 scalar values across the sequence, 3,600 frames and 240 fps. For continuous application-controlled playback, call `rig.sample` at the desired timestamps. Retargeting between skeletons, detached bind mode, animation pointers and GPU skinning remain outside this implementation.

## Verify against Three.js r188

Run `blood test --frozen` and `npm run test:rigs`. Add `-- --chrome` to use installed Chrome. [The test](../tests/test-rigs.mjs) compares 11 timestamps, including both sides of a step key and the loop seam. It uses GLTFLoader, AnimationMixer, Skeleton and SkinnedMesh.getVertexPosition. Maximum absolute component errors measured on this fixture were 3.24 × 10⁻⁷ for joint matrices, 4.46 × 10⁻⁷ for vertices and 3.43 × 10⁻⁷ for bounds. The tolerance is 0.00002.

A narrow camera and a fixed ray catch the head moving out of view and back. The render check compares the streamed page geometry with fresh Blood3D draws of Three.js vertex positions. At 0, 0.5 and 1 seconds, Chromium and Chrome each produced zero differing ID pixels and ground shadow mask pixels. The test allows four ID and eight shadow pixels for edge differences at 320 × 240. It also checks reverse seeking, resource disposal and offline startup. See `out/rigs-test/results.json`, `pose-*.png` and `gallery/samples.json` under the same output directory.
