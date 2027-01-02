# Three.js r188 coverage

[Browse the matrix](r188.tsv) · [Roadmap and issue dependencies](https://github.com/RenderBr/blood3d/issues/1) · [Blood baseline](https://github.com/RenderBr/blood3d/tree/v0.1.2)

Run `npm ci` and `npm run test:parity` in the project root. Open `out/parity.html` locally to search by reference name, alias or Blood API. Filter by entry point, issue and status. `out/uncovered.tsv` lists the remaining work. The coverage workflow publishes both files as a build artifact.

## Read the results

Each row maps an exported symbol or a standalone module to an issue. The **v0.1.2** column records the initial baseline. **Status** describes the current checkout. A row represents a different amount of work depending on whether it describes a constant, a function or an entire class. Counting rows cannot estimate the fraction of applications that can be ported.

| Status | Meaning |
| --- | --- |
| shipped | The released public API covers the reference behavior and has a regression test. |
| partial | A released API supports a documented subset. |
| experimental | The named behavior is being tested in the current checkout. |
| missing | No verified public equivalent is recorded. |
| vendor | A bundled third-party dependency or decoder binary. Track integrations separately. |

Both partial and experimental rows stay on the uncovered list. For example, mapped geometry can sample a cube texture, while reflections and refractions have their own uncovered rows.

### Inventory boundaries

- The [inventory](../../tools/parity-inventory.mjs) enumerates the installed `three`, `three/webgpu` and `three/tsl` entry points. Same-name, same-value WebGPU re-exports share one core row. Distinct implementations such as the two PMREM generators keep separate rows.
- A static parser reads `examples/jsm` without executing the add-ons. `three/addons/*` and `three/examples/jsm/*` route to the same files. The alias column records names from the `three/addons` barrel, including namespace members. Side-effect-only modules and vendor files have module rows. Internal source paths, individual class methods, third-party packages and the editor are outside this export inventory.
- Helpers have their own entries under [#31](https://github.com/RenderBr/blood3d/issues/31). The [exporters](https://github.com/RenderBr/blood3d/issues/29), [loaders](https://github.com/RenderBr/blood3d/issues/28), [codecs](https://github.com/RenderBr/blood3d/issues/27) and [specialized add-ons](https://github.com/RenderBr/blood3d/issues/32) have separate work lists. Each entry points at its primary issue, which may depend on others.
- Rendering requires WebGL2. Browser and context recovery tests use Chromium. Recovery tests need `WEBGL_lose_context`. WebGPU, XR and device-specific backends require separate hardware qualification. A re-export in the WebGPU entry point says nothing about backend support.

## Maintain the matrix

Review the installed version, both manifests and the reference constant together. The checker lists added and removed identifiers and flags changed aliases. Edit the tab-separated rows explicitly and keep the original baseline column. Record a concrete API and a proof key before promoting a row. Use `-` for unavailable evidence.

| Proof | Run locally | Scope |
| --- | --- | --- |
| blood | `blood test --frozen` | Primitive topology and native invariants |
| scene | `npm run test:scene` | Resolved scenes, transforms, bounds and perspective |
| math | `npm run test:math` | Wasm math and multi-view comparisons with r188 |
| render | `npm run test:render` | Pixel, ID, geometry, batching and visibility checks |
| browser | `npm run test:browser` | Offline HTML viewer and camera controls |
| conformance | `npm run test:conformance` | Mutable graph, r188 queries, shaded and ID images |
| interactive | `npm run test:interactive` | Offline Wasm input, picking and fixed-step replay |
| geometry | `npm run test:geometry` | Custom streams, instancing and buffer patches |
| procedural | `npm run test:procedural` | [Constructor counts, bounds, attributes and images](../comparison.md) |
| drawing | `npm run test:drawing` | Screen-space marks, depth, picking and restoration |
| assets | `npm run test:assets` | Offline decoding, hosted transfers, cancellation and retries |
| textures | `npm run test:textures` | WebGL sampling, streaming, recovery and resource lifetime |
| mapping | `npm run test:mapping` | Color, UV, cube, canvas and normal map pixels against r188 |
| controls | `npm run test:controls` | Input replay, selection, transforms and teardown |
| raycast | `npm run test:raycast` | Ray intersections against r188 and visible WebGL IDs |
| gltf | `npm run test:gltf` | GLB, multi-file and embedded glTF against GLTFLoader r188 |
| targets | `npm run test:targets` | WebGL2 framebuffer attachments, MSAA, readback and restoration |
| passes | `npm run test:passes` | Stencil portal, transparent sorting, clipping, write masks and ID isolation |
| lighting | `npm run test:lighting` | Light attenuation, moving shadows, fog and environment rotation |
| post | `npm run test:post` | Effect chains, history, output conversion and target lifetime |
| animation | `npm run test:animation` | Sampled tracks, blending and browser playback |
| rigs | `npm run test:rigs` | glTF skeletons, blended animation and morph targets |
| instances | `npm run test:instances` | Instanced geometry, culling, picking and level transitions |
| backends | `npm run test:backends` | Renderer selection, readback, shared scene fixtures and recovery. Hardware requires `-- --chrome --require-hardware`. |
| xr | `npm run test:xr` | Session and stereo replay, input and optional AR capability gates. Physical headset and phone qualification remains open. |
| audio | `npm run test:audio` | Source controls, spatial transforms, synthetic signals and browser cleanup |
| loaders | `npm run test:loaders` | OBJ, MTL, STL, PLY and XYZ fixtures, cancellation and offline imports |
| exports | `npm run test:exports` | Scene archives, glTF validation and independent geometry readers |
| layers | `npm run test:layers` | CSS and SVG projection, events, focus and cleanup |
| inspector | `npm run test:inspector` | Runtime frame capture, GPU maps, overlay separation and repair replay |
| codecs | `npm run test:codecs` | Opt-in geometry and texture decoding, offline fixtures and bounded failures |
| nodes | `npm run test:nodes` | Typed shader programs, material and filter references, compute dispatch on supported devices |
| shaders | `npm run test:shaders` | GLSL inputs, shader variants, cache invalidation and disposal |
| materials | `npm run test:materials` | Shading, texture channels, optical effects and paired r188 sphere renders |
| examples | `npm run test:examples` | Public Blood demos and hosted versus embedded output |
| resources | `npm run test:resources` | Resource sharing, release, context loss and recovery |

The inventory check verifies the proof registration and test files. Run `npm test` with the [development prerequisites](../guide.md#setup) to execute the proofs. The CI inventory job alone does not certify browser behavior.
