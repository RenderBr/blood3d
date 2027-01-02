# Animation clips in Blood

[Kinetic study](../examples/browser/animation/motion/main.blood) moves three shapes and a camera using a single clock. Two sphere paths crossfade while a cube rotates and rises. Click or tap the canvas, or focus it and press Space, to reverse playback. The **Pause** button freezes the clock.

Build the standalone example from the development checkout with the [interactive prerequisites](interactive.md).

```powershell
./examples/browser/build-example.ps1 animation
```

Open `out/animation/gallery/scene.html`. The [native exporter](../examples/browser/animation/gallery/main.blood) and the Wasm program both call `motion.sample`. The example rebuilds this small score on each tick to keep mutable replay state in the player's float slice. In an application that owns a long-lived scene, bind once and reuse the mixer.

## Sample a scene

```blood
let scene = blood3d.Scene { nodes: [blood3d.Node { id: "ball", shape: .Sphere }] }
let slide = blood3d.AnimationClip {
    name: "slide", duration: 2.0
    tracks: [blood3d.AnimationTrack {
        target: "ball", property: .Position
        times: [0.0, 2.0]
        values: [-1.0, 1.0, 0.0,  1.0, 1.0, 0.0]
    }]
}
let mixer = blood3d.AnimationMixer.bind(scene, [move slide], [])?
let action = mixer.play(blood3d.AnimationAction { clip: "slide", looping: .PingPong })?
mixer.seek(mut scene, 0.5)?
assert scene.nodes[0].position.x == -0.5
mixer.advance(mut scene, 1.5)?
let events = mixer.drain_events()
assert events.len() == 1 && events[0].action == action
mixer.release(mut scene)?
```

The [mixer](../src/animation_mixer.blood) binds stable node IDs, retains the original values of animated properties and checks node indices before publishing a pose. An invalid target, value, camera or stale binding raises a `Diagnostic`. Rebind after replacing or reordering nodes. Use `release(mut scene)` to restore the bound properties, drop clip data and invalidate action handles. Other properties remain unchanged.

## Tracks and groups

[Tracks](../src/animation_tracks.blood) store strictly increasing nonnegative `f32` times in seconds and packed `f32` keys. The clip duration must be positive and include every key. A single key holds a constant value. Direct `track.sample(seconds)?` returns a four-component vector, with unused lanes zero.

| Target | Property | Key |
| --- | --- | --- |
| Node or group | `.Position`, `.Scale` | Three local XYZ components |
| Node or group | `.Quaternion` | Unit XYZW, converted back to the node's Euler order after mixing |
| Node or group | `.Color` | Unit RGB channels, clamped and rounded to RGB24 after mixing |
| `@camera` | `.Eye`, `.Target` | Three world-space XYZ components |
| `@camera` | `.FovY` | One vertical angle in radians |

Pass a list such as `[blood3d.AnimationGroup { name: "pair", members: ["left","right"] }]` as the third argument of `bind`. Target `"pair"` to animate both nodes with one track. Groups expand to individual bindings with independent rest values. Each clip may address a property once per node. Group names must differ from node IDs, and `@camera` is reserved.

- `.Discrete` holds the previous value until the next exact key.
- `.Linear` is the default. Quaternions use shortest-path spherical interpolation.
- `.Cubic` uses nonuniform Hermite interpolation with averaged adjacent slopes and one-sided end slopes. It applies to scalar and vector tracks. For imported glTF tangent triples, use the [rig sampler](rigs.md), which reads the original tangents directly.

## Playback and mixing

`play` returns a handle local to this mixer. Supply an absolute `start` time, a signed `speed`, a nonnegative `weight`, a `looping` mode and a `blend` mode. Negative speed starts at the end of a clip. Zero speed holds its first key. A scheduled action contributes from its start time. `stop(handle)?` disables it on the next sample.

`.Once` plays one traversal. `.Repeat` restarts at the first key on the exact loop boundary. `.PingPong` alternates direction. For the latter two modes, `cycles` counts individual traversals and defaults to zero for unlimited playback. The final endpoint holds by default. Set `hold: false` to remove the contribution at completion.

Normal contributions blend against the original property when their weights sum to less than one. Higher totals normalize the weights. `.Additive` expects deltas from zero or the identity quaternion. The mixer applies these after normal blending, in action order. `mixer.crossfade(outgoing, incoming, start, duration)?` assigns opposing linear weight ramps. Each action supports one active ramp. Schedule the incoming action's start to align its local clock.

`seek` samples an absolute `f64` clock without firing events. `advance` accepts signed seconds, queues `.Loop` with the number of boundaries crossed and emits `.Finished` when the action reaches its terminal traversal. `reverse` records the sign of the clock step times playback speed. Use `time()` and `drain_events()` to inspect playback. Sampling back and forth always starts from the original bound values.

## Browser and test coverage

The [player camera extension](player.md) reads eye, target, up and vertical FOV directly from Wasm state. The original application ABI continues to work without this optional export. Interactive model updates still require complete matrices in resolved draw order. In the example, only the first three draws change and each uses a unit shape. The browser's fixed material list does not stream animated colors.

`npm run test:animation` samples 14 timestamps across eight seconds. It checks native Blood transforms against browser Wasm model records and Three.js r188, including grouped scales, quaternion rotation and a crossfade. It compares the camera view and projection matrices submitted to WebGL with native and r188 values. The maximum allowed absolute component error is 0.00002. It also checks reverse input and deterministic replay at 30 and 144 Hz. See `out/animation-test/results.json` and the [native edge tests](../src/animation_tracks_tests.blood).
