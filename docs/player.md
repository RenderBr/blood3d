# Browser input and deterministic replay

The interactive offline page runs your Blood application in WebAssembly. The bundled [player](../web/interaction.js) translates browser events, keeps time and applies changed model matrices. The application owns motion and input decisions. Static exports continue to run without an application module.

## Record and replay

The interactive page exposes `window.blood3dPlayer` for inspection and tests. These optional browser console commands replay a click at two simulated refresh rates. No JavaScript is needed in the authored Blood application.

```js
const player = window.blood3dPlayer
player.pause()
player.record()
player.advance(250)
// Click a visible mesh on the canvas before running the remaining lines.
player.advance(750)
const log = player.stopRecording()
const a = player.replay(log, 1000 / 30)
const b = player.replay(log, 1000 / 144)
console.assert(JSON.stringify(a) === JSON.stringify(b))
player.resume()
```

| Player API | Behavior |
| --- | --- |
| `pause()`, `resume()` | Stop or restart animation ticks. Inputs and resize still take effect while paused. Elapsed wall time during a pause is discarded. |
| `advance(ms)` | Step a paused simulation by a nonnegative duration and return a state copy. Fractions of a tick carry across calls. |
| `tick`, `paused`, `disposed`, `state()` | Inspect completed ticks, lifecycle flags and a copy of the application's float state. |
| `record()` | Restart from the original transforms and zeroed state. Record from tick zero in the current pause mode. |
| `stopRecording()` | Return a JSON-compatible object containing initial CSS width and height, completed tick count and ordered input events. |
| `replay(log, frameDeltasMs)` | Restart, replay and leave paused at the recorded tick count. Return the final state copy. Pass a positive frame duration in milliseconds, an iterable of positive durations covering the recording, or omit for 60 Hz. |
| `dispose()` | Stop playback, detach listeners, disconnect resize observation, deliver disposal and release the Wasm allocation. Repeated disposal is safe. The host owns renderer cleanup. |

Keep all mutable simulation state in the supplied state slice and reset any external values on initialization. Live input is delivered immediately and recorded after the last completed tick. Inputs sharing a tick keep arrival order. Replay uses recorded hit IDs and viewport dimensions, so it does not rely on a second GPU readback. It draws on the current canvas. Resuming restores the live viewport if dimensions differ.

The player executes 60 simulation ticks per simulated second. The standalone player submits changed transforms during the same browser animation callback, after all ticks for that refresh. It reuses the camera while the pose, viewport aspect and camera inputs stay fixed. A live display frame consumes at most 250 ms after a stall. Replay and manual stepping have no stall cap. A slow display may present several ticks together, while a fast display may have frames without a tick. Each tick sees the same simulation time and step size in all three modes.

## Optional animated camera

A module can export `app_camera_offset() -> u32` in its [manifest](../examples/browser/animation/motion/package.blood). Return the first of ten consecutive floats in the application state. The layout is eye XYZ, target XYZ, up XYZ and vertical FOV in radians. Call `blood3d.write_camera(mut state, app_camera_offset(), camera)` during initialization and whenever the camera changes. The helper returns false for an invalid camera or insufficient state. Near and far planes stay fixed. Leave automatic framing disabled when authoring camera motion.

A custom host must provide `camera(values)` when this export exists. Copy the ten values immediately because the view belongs to the application. Updates can change the camera with zero model records. Applications without the export use the original model-only ABI. See [Kinetic study](animation.md) for an example.

## Input contract

Each call receives 11 `f32` values in the following order.

| Offset | Field | Meaning |
| --- | --- | --- |
| 0 | kind | Event number below |
| 1 | time | Completed simulation ticks divided by 60, in seconds |
| 2 | dt | 1/60 second on ticks, zero for every other event |
| 3–4 | x, y | Canvas-relative coordinates with top left (0, 0) and bottom right (1, 1). Captured drags can extend outside the canvas. |
| 5–6 | width, height | Canvas layout size in CSS pixels |
| 7 | picked | Zero-based draw index at pointer down or touch start. −1 for a miss or other events. |
| 8 | pointerId | Browser PointerEvent ID |
| 9 | code | Pointer button or numeric keyboard keyCode |
| 10 | buttons | Browser pointer button bit mask |

| Kind | Event |
| --- | --- |
| 0 | Fixed simulation tick |
| 1 | Initial size or subsequent resize |
| 2, 3, 4, 5 | Pointer down, move, up, cancel for mouse or pen |
| 6, 7, 8, 9 | Touch start, move, end, cancel from touch PointerEvents |
| 10, 11 | Key down, key up while canvas has focus |
| 12, 13 | Initialize, dispose |

Initialization precedes the first resize. Both receive the initial dimensions. Pointer down focuses the canvas. Keep a custom canvas focusable and use `touch-action: none` for touch gestures.

## Host and Wasm interface

The built-in page handles this wiring. Custom hosts can call `createPlayer(canvas, instance, hooks)` with a fresh import-free Wasm instance. Provide `count` for the number of draws, `pick(x,y)` for normalized hit testing, `update(index,matrix)` to copy a changed model matrix, and `draw()` to repaint. Provide `reset()` to restore authored transforms on restart if the application's initialization does not write them all. Use `status(paused, disposed)` to synchronize optional controls at startup, on pause or resume, and after disposal. An optional `fail(error)` receives asynchronous failures after cleanup.

The host invokes the optional Wasm constructors, then calls `app_state_size()` for the state length in floats. It uses the Blood allocator to reserve the state, input and output slices together. The exported `app_step(statePtr, stateLength, inputPtr, inputLength, outputPtr, outputLength)` receives byte addresses and lengths in floats. It returns the number of changed draws. Each output record contains a zero-based draw index followed by 16 column-major floats for its complete model matrix. The output capacity is one record per draw. Returning zero leaves the matrices untouched. The host validates the count, indices and finite values before applying the batch. A matrix view is borrowed only during its update callback.

The [host tests](../tests/test-player.mjs) exercise scheduling, memory growth, replay, disposal and malformed application output. Run `node --test tests/test-player.mjs` in a development checkout.
