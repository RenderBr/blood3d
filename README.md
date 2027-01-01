# blood3d

Build 3D scenes in [Blood](https://github.com/anomalyco/blood). Define meshes and groups, place objects relative to each other, fit a camera, and check the result in a unit test. For browser apps, the optional **blood-web3d** renderer draws the same scene on a WebGL2 canvas without Three.js.

[Live demo](https://renderbr.github.io/blood3d/) · [Scene examples](examples/) · [CLI guide](GUIDE.md) · [Release notes](CHANGELOG.md)

## Install with Blood

From a [Blood 0.0.30](https://github.com/anomalyco/blood/releases/tag/v0.0.30) project, run

```sh
blood pkg add github:RenderBr/blood3d@v0.1.1
```

That installs `blood3d` and its math dependency. The library needs no permission flags, Node.js or browser. Commit the updated `package.blood` and `package.lock` with your project.

## Try it in Blood

Starting from scratch? Run `blood new gallery --lib`, change into `gallery`, then run the install command above. Add this test to `lib.blood` below the existing namespace declaration.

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

## Render in a browser

The optional **blood-web3d** tools compile a standalone Blood scene to WebAssembly and draw it with WebGL2. Install them in your web app if you want a preview, a JavaScript render loop or image captures. The browser tools bundle their own copy of the library.

**Coming from Three.js?** Port your scene definitions and rendering calls to the API below. The built-in shapes are boxes, spheres and planes. You can combine them in nested groups, use diffuse or unlit materials, and add ambient and directional lighting. The built-in API has no glTF loader, physically based materials or skeletal animation.

### Install the browser tools

Use Node.js 24, npm, Git, Blood 0.0.30, Clang with the wasm32 target, and `wasm-ld`. Visitors only need a WebGL2 browser. Install from the GitHub tag in your app directory. Skip `npm init -y` if you already have a `package.json`.

```sh
npm init -y
npm install --save-dev "github:RenderBr/blood3d#v0.1.1"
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

This example uses Vite to bundle the browser module. If you already have a bundler, use its public assets directory for the Wasm file. The build helper and browser module below use the file paths shipped in v0.1.1.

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
- [Performance measurements](BENCHMARK.md) describe the Three.js comparisons and which results apply to the development build.

## Develop the package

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
