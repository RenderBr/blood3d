# Blood3D guides and examples

Start with the [Blood quickstart](../README.md#build-your-first-browser-scene) to export a standalone scene. This guide covers the development examples, scene tests, optional JavaScript integration and contributor setup.

## What runs where

`blood3d.html(move scene)` resolves the scene in native Blood and returns HTML as a string. Your code chooses where to save it. The page includes a snapshot of your objects, an embedded Blood WebAssembly module for meshes and camera math, and the bundled JavaScript WebGL2 renderer. Nothing is fetched at runtime. The browser runs the viewer and camera controls. To change the scene itself, regenerate the file.

After the first install, use `blood run --offline --frozen` to rebuild without a connection. Commit `package.blood` and `package.lock` with your application.

## Add motion, controls and textured meshes

The development checkout includes additional offline exporters. These APIs are newer than the v0.1.3 release.

- [Run Blood in the browser](interactive.md) with `interactive_html`. Click the moving box to reverse it. Your Blood code receives time, resize, keyboard, pointer and touch events.
- [Build a custom mesh](mesh.md) with `Geometry` and `geometry_html`. The [two-material example](../examples/browser/custom-geometry/main.blood) generates normals and tangents from indexed vertices and UVs. The [WebGL2 API](geometry.md) supports partial vertex and index updates.
- [Import glTF and GLB](gltf.md) with `import_gltf`. Edit the hierarchy in Blood and export a static, textured preview with `gltf_html`. See the [retro camera](../examples/browser/gltf/main.blood).
- [Build a product viewer](product.md) with selectable camera parts and swappable finishes.
- [Preview a WebXR scene](xr.md) in stereo and try controller input on supported devices.
- [Add spatial audio](audio.md) with scene-relative sources and a listener.
- [Load meshes and point clouds](loaders.md) or [export a scene](exports.md) for other tools.
- [Anchor HTML labels and SVG paths](layers.md) to moving objects.
- [Inspect a runtime frame](inspector.md) to check materials, joint positions and shadow maps.
- [Prepare compressed assets](codecs.md) for offline use.
- [Reconstruct a simple scene](reconstruct.md) from a local photo and measure the result after an edit.
- [Generate an island](island.md) with a seeded palm, sky, sandbar, animated ocean and streetlight.
- [Choose WebGPU or WebGL2](backends.md) for a mesh scene and inspect device capabilities and picking IDs.
- [Compose shader nodes](nodes.md) for materials, image filters and WebGPU compute.
- [Set a frame or memory budget](optimizer.md) and compare measured alternatives at fixed poses and times.
- [Animate a pearl](shaders.md) with a custom displacement shader and texture.
- [Light a copper knot](lighting.md) with a spotlight, a shadow map and fog. [Compare materials](materials.md) on a board of copper, clearcoat and glass samples.
- [Animate a glTF character](rigs.md) or [render repeated models with adaptive detail](instances.md).
- [Compose post-processing effects](post.md) and [animate named properties](animation.md) using a sampleable timeline.
- [Preview and apply a repair](repairs.md) or [connect a local MCP client](mcp.md) to inspect, edit and verify trusted scenes.
- [Query and compare scenes](queries.md) or [preview edits in a live session](session.md) before committing an override file.
- [Check visibility, coverage and spatial requirements](assertions.md) across poses, screen sizes and animation times.
- [Place objects on a shelf](constraints.md) and [measure which objects hide a subject](diagnostics.md) at a chosen time.
- [Build a stencil portal](passes.md) with multiple render passes. The [WebGL2 target API](targets.md) also supports depth textures, multiple attachments, cube faces and readback.
- [Add color and normal maps](mapping.md) to geometry, as in the [glazed vase](../examples/browser/textures/main.blood). The [WebGL2 texture API](textures.md) also accepts live canvas and video frames.
- [Pick objects with rays](raycast.md) or [enable camera and object controls](controls.md) with `controls_html`. Try dragging the coral sphere in the [controls example](../examples/browser/controls/main.blood).
- [Generate surfaces and sweep profiles](procedural.md), including a [hollow trefoil](../examples/browser/procedural/main.blood). Compare counts, bounds and images with [Three.js r188](comparison.md).
- [Draw a star chart](drawing.md) with points, billboards and pixel-sized lines, or [build text from outlines](text.md).
- [Package assets](assets.md) as embedded bytes, separate files or hosted references. The [ring example](../examples/browser/assets/main.blood) writes both embedded and hosted pages.

From the checkout, run `./examples/browser/build-example.ps1 procedural` in PowerShell. Replace `procedural` with `post`, `animation`, `product`, `shaders`, `lighting`, `materials`, `gltf`, `passes`, `textures`, `controls`, `drawing`, `text`, `assets`, `interactive` or `custom-geometry` to build another example. Open `out/<example>/gallery/scene.html`.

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

**Coming from Three.js?** Port your scene definitions and rendering calls to the Blood API below. The built-in shapes are boxes, spheres and planes. You can combine them in nested groups, use diffuse or unlit materials, and add ambient and directional lighting. For static glTF imports, see the [development guide](gltf.md).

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
| Batch moving boxes, spheres and planes | `makeRenderer(canvas, { ...world, dynamic: true, trackedTransforms: true })` |
| Move one object using a column-major matrix | `renderer.setMatrix(index, matrix)` |
| Apply [graph transform edits](graph.md) to a dynamic or direct renderer | `renderer.updateTransforms(report)` |
| Use the authored camera | `world.camera(width / height)` |
| Orbit and zoom | `world.camera(aspect, [yaw, pitch, distanceScale])` |
| Draw color or object IDs | `renderer.draw(camera)` or `renderer.draw(camera, true)` |
| Draw a still with full sphere detail | `renderer.draw(camera, false, true)` |
| Release resources after stopping the loop | `renderer.dispose()` and `world.dispose()` |

Use meters, radians and +Y up. When resizing, update the canvas drawing-buffer dimensions and pass the new aspect ratio to `world.camera`. See the [scene types and defaults](../src/model.blood) and [browser implementation](../web/world.js).

## Inspect and test scenes

```sh
npx blood-web3d inspect scene --id ball --json
npx blood-web3d describe place_on
npx blood-web3d examples
```

For automated tests, `validate` exits with code 1 when a scene assertion fails. A mesh can be inside the camera frustum and still be hidden. The [capture guide](cli.md) explains how to test visibility with `render --require-visible`, export PNGs and read the object-ID map. For headless capture, install `playwright@1.66.1` as a development dependency and run `npx playwright install chromium --only-shell`. Only compile trusted scene files.

## Examples and resources

- [Still life](../examples/still-life/scene.blood) combines primitives, materials and lighting.
- [Nested transforms](../examples/nested/scene.blood) shows how groups affect child meshes.
- [Camera framing](../examples/framed/scene.blood) fits a group with a fixed margin.
- [Agent skill](../skills/blood-web3d/SKILL.md) and [JSON schema](schemas/report-v1.json) support automated scene editing.
- [Performance measurements](benchmarks.md) compare the renderer with Three.js across scene sizes and include a tuned Three.js baseline.

## Develop the package

### Repository layout

| Directory | What lives here |
| --- | --- |
| [src](../src) | Blood package, native tests and bundled browser runtime |
| [web](../web) | WebGL2 renderer, viewer, gallery and interactive scenes |
| [examples](../examples) | CLI scenes, [browser exports](../examples/browser) and the [depth demo](../examples/depth) |
| [tests](../tests) | Integration tests, browser checks and [visibility fixtures](../tests/fixtures) |
| [bench](../bench) | Performance benchmarks, scene definitions and [AI agent trials](../bench/agents) |
| [tools](../tools) | CLI, build scripts, preview server and release checks |
| [docs](.) | API guides, [CLI schema](schemas/report-v1.json), benchmark reports and release notes |
| [skills](../skills) | Instructions for agents editing scenes |
| `out/` | Generated files and local measurements, ignored by Git |

### Setup

The [Three.js coverage matrix](parity/README.md) maps the r188 exports to Blood APIs, tests and open issues. Run `npm run test:parity` after installing the development dependencies to generate a searchable offline report in `out/parity.html`.

See [mutable scene graphs and Three.js conformance](graph.md), [camera and transform math](math.md) and [GPU resource management](resources.md) for APIs in the development checkout.

The commands below are for contributors. If you change the WebGL2 host or the Blood camera or mesh implementation, regenerate the bundled browser assets with `npm run pack:browser` and rerun `npm test`.

From a source checkout, use Node.js 20+ and Blood 0.0.30, Clang with the wasm32 target and `wasm-ld`. The project installs Three.js for the comparison viewers and tests.

```sh
blood pkg fetch --frozen
npm ci
npx playwright install chromium --only-shell
npm test
npm run preview
```

### Browse the demo site

Open the URL printed by `npm run preview`. Search the 15 interactive demos, filter them by category or download a standalone scene. The scene viewer includes the still life, nested objects, automatic framing and both pedestal examples. The viewer, Trade Winds, Golden Hour and the depth test support live switching between blood3d and Three.js.

Run `npm run benchmark:live` with Chrome installed to compare moving geometry against Three.js instancing. See [benchmark results](benchmarks.md) for the scenes, timing method and limitations.

Run `npm run benchmark:beach` or open **Trade Winds** in the gallery. Switch engines, pause the waves or scrub a 90-second simulated tide. **Run benchmark** compares both renderers at 1280 × 720 and offers a JSON download.

**Benchmarks** includes frame times, spatial math, scene graph timings and the 30 agent trials. Run a short grid benchmark in the browser or use Golden Hour’s benchmark button for the street. Saved results use local measurements when available and fall back to the recorded samples in `web/recorded.json`. Download the selected dataset as JSON. **Comparisons** includes the glTF, texture, geometry and adaptive detail reports plus the searchable API coverage matrix.

After the tests above, build and check the static GitHub Pages tree in a new folder. Replace `<BloodRoot>` with the installation directory containing Blood’s licenses.

```sh
node tools/build-pages.mjs out/site "<BloodRoot>"
node tests/test-pages.mjs out/site --quick
```

See the [development plan](plan.md), [release guide](release.md) and [changelog](changelog.md).
