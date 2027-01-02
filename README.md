# blood3d

**blood3d is a Three.js alternative written in [Blood](https://github.com/anomalyco/blood).** Build a 3D scene and export it as **one interactive HTML file** with `blood run`. Open it offline, share it, or host it on a static site. You don’t need Node.js, npm, or any JavaScript of your own.

[Explore 15 demos](https://renderbr.github.io/blood3d/) · [Compare with Three.js](https://renderbr.github.io/blood3d/benchmarks/) · [Read the guides](docs/guide.md)

[![Trade Winds, a tropical beach with waves washing up beneath swaying palms](web/media/beach.jpg)](https://renderbr.github.io/blood3d/beach/)

[Play Trade Winds](https://renderbr.github.io/blood3d/beach/) or [ride through Golden Hour](https://renderbr.github.io/blood3d/street/). Switch between blood3d and Three.js without losing your place.

## Why blood3d?

- **Describe how objects fit together.** Place a ball on a box and frame them as a group. Resize the box and the ball stays on top.
- **Test your scene.** Check placement, camera framing, and [which objects are visible](GUIDE.md). Named objects and JSON diagnostics make these checks useful for AI agents, too.
- **Keep large scenes responsive.** The renderer batches compatible objects. In a [benchmark with 4,096 moving boxes](BENCHMARK.md#dense-transform-updates) on a Radeon 780M, median CPU submission took 0.120 ms for blood3d on `main` and 0.135 ms for Three.js.

## Build your first browser scene

Install [Blood 0.0.30](https://github.com/anomalyco/blood/releases/tag/v0.0.30), then create a project and add blood3d.

```sh
blood new gallery
cd gallery
blood pkg add github:RenderBr/blood3d@v0.1.3
```

Replace `main.blood` with this [example](browser/main.blood).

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

[Contributor setup](docs/guide.md#develop-the-package) · [JavaScript integration](docs/guide.md#optional-javascript-integration) · [Three.js coverage](docs/parity/README.md) · [Release notes](CHANGELOG.md) · [MIT license](LICENSE)
