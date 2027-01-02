# Camera fixture

This miniature camera is an original model by blood-web3d contributors, distributed under the repository's [MIT license](../../../../LICENSE). The model and texture do not depend on third-party assets.

- `camera.glb` contains all geometry, animation data and the texture in one binary container.
- `camera.gltf` references the same geometry and animation in `camera.bin` and the shared texture in `atlas.png`. Keep those three files together.

The model has eight nodes, including two instances of one dial, a nested lens assembly, a perspective camera and an animated shutter button. The body has two primitives with different material settings. Attributes use interleaved floats and 16-bit indices. The glass has two sparse UV overrides, including the center of the lens.

Run `node tools/generate-gltf.mjs` from the repository root to regenerate all four files from the procedural geometry and Canvas artwork. Chromium rasterization may produce slightly different PNG bytes across platforms. Run `npm run test:gltf` to compare the imported records against Three.js r188. The reference render in `out/gltf-comparison/camera.glb.png` illustrates the model. The test checks data and material bindings independently of the shaders or animation player.
