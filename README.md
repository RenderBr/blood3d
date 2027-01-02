# blood3d

**blood3d is a high-performance, AI-native alternative to Three.js written in [Blood](https://github.com/anomalyco/blood).** Build a 3D scene and export it as **one interactive HTML file** with `blood run`. Open it offline, share it, or host it on a static site. You don’t need Node.js, npm, or any JavaScript of your own.

[Explore the demos](https://renderbr.github.io/blood3d/) · [Compare with Three.js](https://renderbr.github.io/blood3d/benchmarks/) · [Read the guides](docs/guide.md)

[![Trade Winds, a tropical beach with waves washing up beneath swaying palms](web/media/beach.jpg)](https://renderbr.github.io/blood3d/beach/)

[Play Trade Winds](https://renderbr.github.io/blood3d/beach/) or [ride through Golden Hour](https://renderbr.github.io/blood3d/street/). Switch between blood3d and Three.js without losing your place.

## Why blood3d?

- **Give AI agents a way to check their work.** In the [pedestal example](examples/pedestal/scene.blood), the [CLI](docs/cli.md) reports a 10 cm overlap in JSON. An agent can [fix it with `place_on`](examples/pedestal-fixed/scene.blood), verify the gap is zero, and count visible pixels to confirm the ball is in view.
- **Make scene edits predictable.** Named objects, placement rules, and camera helpers let agents change one part of a scene while preserving the rest. [Get the agent skill](skills/blood-web3d/SKILL.md).
- **Update thousands of objects efficiently.** The renderer batches compatible meshes and uploads changed transforms together.

## Benchmarks

### AI scene editing

Both groups received Blood source and color previews. The second also received measurements, diagnostics, per-object pixel counts, and helper references.

| Tasks passed on the first attempt | Source + previews | With structured feedback |
| --- | ---: | ---: |
| Build, repair, reveal, and recolor | 12/12 | 12/12 |
| Frame a group in portrait and landscape | 1/3 | **3/3** |
| **Total** | **13/15** | **15/15** |

These [30 trials](docs/agent-benchmark.md) compare feedback within blood3d. The [matched Three.js comparison](docs/paired-agents.md) has offline controls and a dry run. Cross-engine agent results are pending.

### Rendering vs. Three.js

Median synchronized frame time in milliseconds on a Radeon 780M with Chrome 159, using the development build. Lower is better.

| Scene | blood3d | Three.js r188 |
| --- | ---: | ---: |
| 16 moving boxes | 0.465 | 0.500 |
| 256 alternating boxes and planes | 0.485 | 0.505 |
| 256 alternating boxes and spheres | 0.690 | 0.760 |
| 4,096 moving boxes | 0.660 | 0.670 |
| 4,096 boxes, one edit | 0.580 | 0.595 |
| 4,096 boxes, camera only | 0.575 | 0.585 |
| [Trade Winds](https://renderbr.github.io/blood3d/beach/), 660,204 triangles | 3.600 | 3.835 |

The [six live workloads](docs/benchmarks.md#dense-transform-updates) summarize five runs at 640 × 480. [Trade Winds](docs/benchmarks.md#trade-winds-beach) used one run at 1280 × 720. Timings include a blocking pixel readback. The small lead for 4,096 moving boxes reversed in a separate three-way test. [See CPU, GPU, and p95 timings](docs/benchmarks.md).

## Build your first browser scene

Install [Blood 0.0.30](https://github.com/anomalyco/blood/releases/tag/v0.0.30), then create a project and add blood3d.

```sh
blood new gallery
cd gallery
blood pkg add github:RenderBr/blood3d@v0.1.3
```

Replace `main.blood` with this [example](examples/browser/main.blood).

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError } {
    let camera = blood3d.Camera {}
    camera.eye.x = 3.0
    camera.eye.y = 3.2
    let scene = blood3d.Scene {
        camera: camera
        nodes: [
            blood3d.Node { id: "display" },
            blood3d.Node { id: "base", parent: "display", shape: .Box, color: 0x5364ed },
            blood3d.Node { id: "ball", parent: "display", shape: .Sphere,
                           radius: 0.45, color: 0xff7849 }
        ]
        placements: [blood3d.center_on("ball", "base"), blood3d.place_on("ball", "base")]
        framing: .Some(blood3d.frame("display", 0.16))
    }
    std.sys.write_text("scene.html", blood3d.html(move scene))?
}
```

Use `blood run` to create **scene.html**, then open it in a WebGL2 browser. Drag to orbit, scroll to zoom, or select **IDs** to see each object's picking color.

## Develop the package

The gallery runs on `main`. [Animation and input](docs/interactive.md), [glTF imports](docs/gltf.md), [textures](docs/mapping.md), and [object controls](docs/controls.md) are newer than v0.1.3.

[Contributor setup](docs/guide.md#develop-the-package) · [JavaScript integration](docs/guide.md#optional-javascript-integration) · [Three.js coverage](docs/parity/README.md) · [Release notes](docs/changelog.md) · [MIT license](LICENSE)
