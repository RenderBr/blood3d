# Build a glTF product viewer with Blood

[Camera studio](../examples/browser/product/main.blood) exports a single HTML file with six selectable camera parts. Orbit by dragging, zoom with the wheel or pinch, and pan with two fingers. Tap a dial, choose **Champagne**, then tap the other dial. Both use the same mesh, but only one changes finish. **Focus** frames a selection. **Reset** restores the authored camera and initial selection. Pick **Original** to restore a part's textures.

## Build offline

Use this checkout with Blood 0.0.30 and the locked math package cached. This API is newer than v0.1.3. From the repository root, run the PowerShell helper to create a separate consumer workspace and build it.

```powershell
./examples/browser/build-example.ps1 product
```

Open `out/product/gallery/scene.html` in a WebGL2 browser. The HTML contains the mesh, atlas, light parameters, controls and Blood WebAssembly runtime. You can move it to another machine. Building the consumer and viewing the file require neither Node.js nor npm.

Edit the [example source](../examples/browser/product/main.blood) and rerun the helper to try another finish. For a separate application, use the [gallery manifest](../examples/browser/interactive/gallery/package.blood), copy [camera.glb](../examples/browser/gltf/assets/camera.glb) next to your entry point and depend on the development version of blood3d. Only the app needs filesystem access. Run `blood run --offline --frozen` in the app directory once its dependencies are cached.

## Migrate a Three.js configurator

| Three.js r188 | Blood |
| --- | --- |
| `GLTFLoader.loadAsync` | Read bytes with `std.sys.Fs.read`, then call [`import_gltf`](gltf.md). |
| `PerspectiveCamera` and `OrbitControls` | Set `Camera.eye`, `target` and `fov_y` in radians. Adjust `ProductViewer.sensitivity` for orbit and `margin` for focus. |
| `Raycaster` and parent traversal | Each active mesh node gets one RGB24 pick code. Set `selected` to the node ID, such as `"node-1"`. Names only label the list. |
| `scene.environment` and shadow lights | Set a numeric cube texture on [`LightRig`](lighting.md) and a `ShadowMap` on a directional or spot light. All product draws cast and receive shadows. |
| Mesh material assignment | Supply named `ProductFinish` entries with linear RGB and [`SurfaceMaterial`](materials.md). Each choice replaces the selected node's primitives with an opaque finish. |
| Renderer, events and application loop | Write the result of `blood3d.product_html(move model,camera,move viewer)?` to disk. Rendering is demand-driven. |

Imported materials retain their metallic and roughness factors, emissive color, alpha mode, sidedness and texture transforms. The exporter treats base color and emissive maps as sRGB, and normal, occlusion and metallic-roughness data as linear. Unlit materials use base color only. This viewer displays the imported static pose. It does not play animation clips or deform skins. A finish change rebuilds the product pass. Orbit and zoom reuse the current pass.

## Reproduce the comparison

After [contributor setup](guide.md#setup), run `npm run test:product`. The test harness removes Node and npm directories from the consumer's PATH before compiling a fresh project and the original starter. It opens both HTML files offline, checks the starter controls, replays mouse and touch input, and verifies that finish changes are reversible and local to one instance.

The reference uses the pinned Three.js r188 loader, the same binary model, camera, environment, two lights and shadow settings. The test compares six independent raycasts with Blood's ID readbacks and checks the two camera matrices, silhouette and mean absolute RGB difference over covered pixels. Filtering and shading can differ. Open `out/product-comparison/index.html` to compare the 800 × 600 captures with a draggable divider and switch between the original and Lagoon finishes.

| Original finish | Lagoon finish |
| --- | --- |
| `blood.png` | `blood-lagoon.png` |
| `three.png` | `three-lagoon.png` |

`results.json` records the sampled coordinates, node IDs, matrix error, coverage mismatch, color difference and external request count.

The [camera model and texture](../examples/browser/gltf/assets/README.md) are original work by blood-web3d contributors under the [MIT license](../LICENSE). The example generates its studio cube map in Blood. The comparison uses Three.js only in the contributor test.
