# blood-web3d

- For scene authoring and repair, use [the project skill](skills/blood-web3d/SKILL.md) and [CLI guide](docs/cli.md). Edit the requested scene source. Preserve tests and reference fixtures when solving a user scene.
- Blood 0.0.30 is pinned. The library in `src/` is host-free. Share transform, placement, framing and validation math across native and Wasm paths. Keep browser-specific work in `web/`.
- Run `blood test --frozen` during core edits. Use `npm test` for integration changes. It checks Blood, CLI reports, WebAssembly, browser rendering and repair fixtures. See [setup](README.md) for the compiler and browser prerequisites.
- Generated artifacts in `out/` are disposable. Do not edit a generated runner or use its source as the user scene. To test a new scene, use a separate folder and keep its captures separate from the baseline.
- Both interactive viewers share renderer selection. Keep the same camera, inputs, colors and object IDs across the two renderers. If changing renderer performance, check image parity before quoting new benchmark numbers.
