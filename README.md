# blood3d

**blood3d is a Three.js alternative written in [Blood](https://github.com/anomalyco/blood).** Define meshes, materials, lights and cameras in Blood, then use `blood run` to export an interactive 3D scene as a **single HTML file**.

Open it offline, share it or host it on a static site. You don't need Node.js, npm, a local server or any JavaScript of your own.

[Live demo](https://renderbr.github.io/blood3d/) · [Starter code](browser/main.blood) · [CLI guide](GUIDE.md) · [Release notes](CHANGELOG.md)

## Build your first browser scene

With [Blood 0.0.30](https://github.com/anomalyco/blood/releases/tag/v0.0.30) installed, create an application and add the package.

```sh
blood new gallery
cd gallery
blood pkg add github:RenderBr/blood3d@v0.1.3
```

Already have a Blood project? Run just the last command. Keep your own namespace and give the calling application filesystem access to write the file.

Replace `main.blood` in the new project with [this example](browser/main.blood).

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

```sh
blood run
```

Open **`scene.html`** in a WebGL2 browser. Drag or press the arrow keys to orbit. Scroll to zoom. **Orbit** rotates the camera automatically, **Reset** restores the authored view, and **IDs** gives each mesh a distinct color.

Edit `main.blood`, rerun `blood run`, and refresh the tab. After the initial install, `blood run --offline --frozen` works without a connection. Commit `package.blood` and `package.lock` with your application.

**New in 0.1.3** — The viewer batches compatible objects and adjusts sphere detail while the camera moves. It restores full detail when you stop and always uses full detail for object IDs. Rebuild previously exported HTML files with the updated package to pick up these changes.

### What runs where

`blood3d.html(move scene)` resolves the scene in native Blood and returns HTML as a string. Your code chooses where to save it. The page includes a snapshot of your objects, an embedded Blood WebAssembly module for meshes and camera math, and the bundled JavaScript WebGL2 renderer. Nothing is fetched at runtime. The browser runs the viewer and camera controls. To change the scene itself, regenerate the file.

## Test a scene in Blood

Add a test to your Blood application to catch a placement error before you open the browser.

```blood
test "the ball rests on its base" {
    let scene = blood3d.Scene {
        nodes: [
            blood3d.Node { id: "base", shape: .Box },
            blood3d.Node { id: "ball", shape: .Sphere, radius: 0.7 }
        ]
        placements: [blood3d.center_on("ball", "base"), blood3d.place_on("ball", "base")]
        supports: [blood3d.Support { object: "ball", support: "base" }]
    }
    let report = blood3d.resolve(move scene)
    assert report.diagnostics.len() == 0
    assert report.objects.len() == 2
}
```

Run `blood test --frozen`. The placement rules move the ball onto the base. The support assertion independently checks contact within 1 mm. Remove `place_on` and rerun the test to see it catch the overlap.

## Optional JavaScript integration

Use this route if you want to control a canvas from an existing JavaScript app, customize the render loop, or use the preview and capture CLI. The companion **blood-web3d** package includes the Blood sources and compiles your scene to WebAssembly. You can skip this section for the standalone page.

**Coming from Three.js?** Port your scene definitions and rendering calls to the API below. The built-in shapes are boxes, spheres and planes. You can combine them in nested groups, use diffuse or unlit materials, and add ambient and directional lighting. The built-in API has no glTF loader, physically based materials or skeletal animation.

### Install the browser tools

Use Node.js 24, npm, Git, Blood 0.0.30, Clang with the wasm32 target, and `wasm-ld`. Visitors only need a WebGL2 browser. Install from the GitHub tag in your app directory. Skip `npm init -y` if you already have a `package.json`.

```sh
npm init -y
npm install --save-dev "github:RenderBr/blood3d#v0.1.3"
cd node_modules/blood-web3d
blood pkg fetch --frozen
cd ../..
npx blood-web3d --version
```

### Preview a scene

The CLI builds the following file inside the `blood3d` namespace, so the type names here need no prefix.

Save this as **`scene/scene.blood`**. The scene places an orange ball on a blue base. Change the base height and the ball moves with it.

```blood
namespace blood3d

pub fn scene() -> Scene {
    Scene {
        camera: Camera { eye: math.Vec3.new(3.0, 2.5, 5.0) }
        nodes: [
            Node { id: "base", shape: .Box, color: 0x4355dc,
                   size: math.Vec3.new(2.0, 0.5, 2.0) },
            Node { id: "ball", shape: .Sphere, color: 0xff7046,
                   radius: 0.7 }
        ]
        placements: [center_on("ball", "base"), place_on("ball", "base")]
        supports: [Support { object: "ball", support: "base" }]
    }
}
```

```sh
npx blood-web3d validate scene
npx blood-web3d preview scene
```

Open the printed URL. Drag to orbit, scroll to zoom, or switch to the ID view to see which pixels belong to each object. Stop the preview with Ctrl+C and restart it after editing the Blood source.

The `placements` rules position the ball. The separate `supports` assertion checks that it rests on the base within 1 mm. Run `npx blood-web3d validate scene --json` to see the measured gap.

### Add a canvas to your app

This example uses Vite to bundle the browser module. If you already have a bundler, use its public assets directory for the Wasm file. The build helper and browser module below use the file paths shipped in v0.1.3.

Create **`build.mjs`** in your app root.

```js
import { copyFileSync, mkdirSync } from 'node:fs'
import { buildRunner } from 'blood-web3d/tools/runner.mjs'

mkdirSync('public', { recursive: true })
copyFileSync(buildRunner('scene', 'report'), 'public/scene.wasm')
```

Create **`index.html`** alongside it. This moves the camera around the scene once the Wasm module loads.

```html
<!doctype html>
<canvas width="800" height="600"></canvas>
<script type="module">
  import { loadWorld, makeRenderer } from 'blood-web3d/web/world.js'

  const canvas = document.querySelector('canvas')
  const world = await loadWorld('/scene.wasm')
  const renderer = makeRenderer(canvas, world)

  function draw(time) {
    const aspect = canvas.width / canvas.height
    const pose = [time * 0.0004, 0, 1]
    renderer.draw(world.camera(aspect, pose))
    requestAnimationFrame(draw)
  }
  requestAnimationFrame(draw)
</script>
```

```sh
npm install --save-dev vite@7
node build.mjs
npx vite
```

Open the URL Vite prints. After changing the scene, rerun `node build.mjs` and reload the page. For production, run `node build.mjs` followed by `npx vite build`. Serve `dist/` from the site root with `.wasm` files served as `application/wasm`.

### Browser API

| Task | Call |
| --- | --- |
| Load the compiled scene and meshes | `await loadWorld('/scene.wasm')` |
| Create the WebGL2 renderer | `makeRenderer(canvas, world)` |
| Use the authored camera | `world.camera(width / height)` |
| Orbit and zoom | `world.camera(aspect, [yaw, pitch, distanceScale])` |
| Draw color or object IDs | `renderer.draw(camera)` or `renderer.draw(camera, true)` |
| Draw a still with full sphere detail | `renderer.draw(camera, false, true)` |
| Release resources after stopping the loop | `renderer.dispose()` and `world.dispose()` |

Use meters, radians and +Y up. When resizing, update the canvas drawing-buffer dimensions and pass the new aspect ratio to `world.camera`. See the [scene types and defaults](src/model.blood) and [browser implementation](web/world.js).

## Inspect and test scenes

```sh
npx blood-web3d inspect scene --id ball --json
npx blood-web3d describe place_on
npx blood-web3d examples
```

For automated tests, `validate` exits with code 1 when a scene assertion fails. A mesh can be inside the camera frustum and still be hidden. The [capture guide](GUIDE.md) explains how to test visibility with `render --require-visible`, export PNGs and read the object-ID map. For headless capture, install `playwright@1.66.1` as a development dependency and run `npx playwright install chromium --only-shell`. Only compile trusted scene files.

## Examples and resources

- [Still life](examples/still-life/scene.blood) combines primitives, materials and lighting.
- [Nested transforms](examples/nested/scene.blood) shows how groups affect child meshes.
- [Camera framing](examples/framed/scene.blood) fits a group with a fixed margin.
- [Agent skill](skills/blood-web3d/SKILL.md) and [JSON schema](schemas/report-v1.json) support automated scene editing.
- [Performance measurements](BENCHMARK.md#fast-path) compare the renderer with Three.js across scene sizes and include a tuned Three.js baseline.

## Develop the package

The commands below are for contributors. If you change the WebGL2 host or the Blood camera or mesh implementation, regenerate the bundled browser assets with `npm run pack:browser` and rerun `npm test`.

From a source checkout, use Node.js 20+ and the Blood toolchain above. The project installs Three.js for the comparison viewers and tests.

```sh
blood pkg fetch --frozen
npm ci
npx playwright install chromium --only-shell
npm test
npm run preview
```

See the [development plan](PLAN.md), [release guide](RELEASE.md) and [changelog](CHANGELOG.md).

## License

[MIT](LICENSE) © blood-web3d contributors.
