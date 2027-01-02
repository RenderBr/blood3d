# Run Blood code in an offline browser scene

The [example](../examples/browser/interactive) builds a page with a moving orange box. Click or tap the box to reverse its motion. After focusing the canvas, press Space to reverse it again. **Pause** stops simulation ticks while input stays active. **Reset** resets the camera.

Use a checkout containing these changes, Blood 0.0.30, LLVM's `wasm-ld` on PATH and a WebGL2 browser. You can also set `BLOOD_WASM_LD` to the linker path. The compiler needs the locked math dependency in its cache for an offline build. Run `blood pkg fetch --frozen` once from the repository root while online if needed.

## Build from a clean application

From the repository root in PowerShell, run the [build script](../examples/browser/build-example.ps1).

```powershell
./examples/browser/build-example.ps1 interactive
```

Open `out/interactive/gallery/scene.html` directly. The single file contains the application and renderer. It needs no server, Node.js, npm, JavaScript source from the user or external assets.

On a POSIX shell the equivalent steps from the repository root are

```sh
mkdir -p out/interactive/blood3d
cp -R examples/browser/interactive/. out/interactive/
cp -R src out/interactive/blood3d/
cp package.lock out/interactive/
sed '/toolchain:/d' package.blood > out/interactive/blood3d/package.blood
cd out/interactive/motion
blood build --target wasm32-unknown-unknown --emit cdylib --frozen --release -o ../gallery/motion.wasm
cd ../gallery
blood run --offline --frozen
```

The setup copies the local package into a clean [workspace](../examples/browser/interactive/workspace.blood). Its manifest pins the toolchain for all members. The application has two source files.

1. [motion/main.blood](../examples/browser/interactive/motion/main.blood) is the browser program. Blood compiles it to an import-free WebAssembly library and invokes `wasm-ld` to link it. The [package](../examples/browser/interactive/motion/package.blood) grants no filesystem or network capabilities. It lists the two exported functions explicitly.
2. [gallery/main.blood](../examples/browser/interactive/gallery/main.blood) runs natively. It reads the linked module with `std.sys.Fs.read`, passes the bytes and the authored scene to `blood3d.interactive_html(move scene, wasm)?`, and saves the returned HTML. Only this package needs filesystem access. Embed a module you trust. The exporter checks the Wasm header and the browser validates and instantiates the module.

To iterate, edit the copied files under `out/interactive` and repeat the two Blood commands in their respective directories. The setup script recopies the example sources on each run. Keep your own application outside `out/` for permanent edits. The original [static example](../examples/browser/main.blood) still uses `blood3d.html(move scene)` and needs no application module or linker.

## Write an update

`app_state_size()` returns a count of persistent f32 values. The host zeroes them on initialization and when starting a recording or replay. The example stores phase and direction. Keep simulation state in this slice for deterministic replay.

`app_step(mut state, input, mut output)` receives a tick or input event. Call `blood3d.read_input(input)` for the typed event. `e.dt` is 1/60 second on ticks and zero on other events. The browser host translates input, reads a single ID pixel on contact, and schedules rendering. Motion decisions run in Blood.

For each changed draw, call `blood3d.write_model(mut output, record, draw, matrix)`. Start at record zero and return the number of records written. A record is 68 bytes including the draw index. Supply the complete model matrix, including parent transforms and geometry dimensions. Draw indices follow the resolved object list in ascending ID order with groups omitted. A missed pick is −1. The example updates draw 0, the box, leaving the stage untouched.

The draw list and materials stay fixed. To animate the camera and blend named tracks, see [Kinetic study](animation.md). To author a different indexed mesh, see [custom geometry](mesh.md). For a detailed input table, the browser lifecycle and fixed-step replay, see [the player API](player.md).

## Verify

The developer command `npm run test:interactive` compiles the two applications, opens the exported pages with networking disabled, clicks a moving mesh and replays a recorded interaction at 30 and 144 Hz. It writes the event log and both final states to `out/interactive-test/replay.json`. The same run checks the [two-material mesh](../examples/browser/custom-geometry/main.blood) and its ID pass.
