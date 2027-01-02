# Spatial audio from Blood

[Orbital chimes](../examples/browser/audio/main.blood) attaches eight synthesized notes to the colored beads of a miniature music box. Run `./examples/browser/build-example.ps1 audio` in a [development checkout](guide.md#setup), then open `out/audio/gallery/scene.html`. **Play** creates the audio context and starts the camera orbit. Drag to move the listener around the instruments. Each bead rises with the signal level of its own note. **Reset** pauses playback, seeks to zero and returns to the original camera.

The example runs offline. All the notes come from synthesized waveforms. It opens no microphone, requires no external sound files and makes no network requests.

## Attach a source

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let bell = blood3d.Node { id:"brass", shape:.Sphere, radius:0.6, color:0xffb43e }
    bell.position.x = -1.5
    bell.position.y = 1.0
    let scene = blood3d.Scene { nodes:[move bell] }
    let note = blood3d.AudioSource {
        id:"chime", node:"brass", tone_hz:440.0, steps:[0,4,7,12],
        looping:true, reference_m:4.0, pulse_m:0.35
    }
    let plan = blood3d.AudioPlan { sources:[move note], orbit_speed:0.5 }
    std.sys.write_text("scene.html",blood3d.audio_html(move scene,plan)?)?
}
```

Use 1 to 32 unique source IDs per plan. The optional `node` names a resolved mesh or group. An empty node plays globally. A plan with no `listener` ID follows the active camera. To attach the listener to an object, supply its node ID.

Each source takes one input.

| Input | How to configure it |
| --- | --- |
| Generated chime | Set `tone_hz` from 30 to 2,000 and choose increasing half-second steps 0–15 in an eight-second phrase. |
| Embedded buffer | Set `encoded:blood3d.audio_clip(std.sys.Fs.read("bell.wav")?)?`. The app reads the file at export. The page includes the bytes as Base64. |
| Fetched buffer | Set `url:"sound/bell.wav"` and host the page and audio together. |
| Stream | Set `url:"sound/song.ogg", stream:true` for an HTML media element connected to the graph. Serve a seekable asset with byte range support. |

The browser decodes buffers of up to 16 MiB of encoded data. Budget separately for decoded PCM and download memory. Use trusted assets. Media format support depends on the browser. Remote URLs require a server that permits cross-origin access. File URLs can block neighboring files, so use embedded audio for single-file distribution.

## Controls and transforms

- `gain` on the plan and each source ranges from 0 to 1. The plan defaults to 0.5 and sources default to 1. Multiple loud sources can clip. Use `looping`, an initial `offset` of 0–86,400 seconds and a playback `rate` of 0.25–4.
- `filter` accepts `allpass` (default), `lowpass`, `highpass` or `bandpass`. Set `frequency` in Hz from 10 to 20,000. `fft_size` on the plan must be a power of two from 32 to 32,768.
- `panning` accepts `equalpower` or `HRTF`. `distance_model` accepts `inverse`, `exponential` or `linear`. Set `reference_m` and `max_m` in metres from 0.001 to 1,000,000, with the maximum strictly larger. The linear model uses the maximum distance and accepts `rolloff` from 0 to 1. The other two accept 0 to 10.
- Sources point along local +Z. The listener looks down local −Z with +Y up. Use full angles in degrees with 0 ≤ `cone_inner` ≤ `cone_outer` ≤ 360. Both default to 360 for omnidirectional sound. `outer_gain` is the multiplier outside the cone, from 0 to 1.
- The exported viewer interprets `orbit_speed` in radians per second from −5 to 5. `pulse_m` on a positional source moves the attached subtree by up to 10 metres in world Y using its analyser. The renderer and panner receive the same updated world matrices. These playback effects leave the authored report and its static bounds unchanged.
- [Native validation](../src/browser_audio.blood) checks inputs before export. For example, `audio.node` identifies an unresolved attachment and `audio.spatial` flags inconsistent distances or cone angles. Sound loading and playback errors occur at runtime.

## Use a browser host

Write `blood3d.audio_module()` to `audio.js` and serialize the validated plan with `std.json.encode(plan)`. The [module](../web/audio.js) accepts the same reports as the renderer. Pass the current camera to follow manual orbit controls.

```js
import {createAudioScene} from './audio.js'

let player
playButton.onclick = async () => {
  player ??= createAudioScene(plan, {onEvent: console.log})
  await player.activate()
  player.update(report, camera)
  await player.load()
  await player.play()
}

function draw(report, camera) {
  renderer.updateTransforms(report)
  player?.update(report, camera)
  renderer.draw(camera)
}
```

Use a dedicated audio context for each independent listener. Inject `{context, destination}` to reuse an existing graph. An injected offline context accepts buffers and synthesized notes. Call `play()` before `context.startRendering()`. Streaming requires a real-time context.

- `play(id)`, `pause(id)`, `seek(seconds,id)`, `rate(value,id)`, `loop(enabled,id)` and `filter(type,hz,id)` affect all sources if the ID is omitted. `gain(value,id)` without an ID changes master gain. The viewer seek bar follows the first source and seeks all sources to the same time.
- `inspect()` reports listener and emitter poses, playback state, offsets, durations, rate, gain and errors. `analyse(id)` returns frequency bytes. `analyse(id,true)` returns waveform bytes. Omit the ID to read the master output. Supply a third argument to reuse a `Uint8Array` sized to half the FFT size for frequency data or the full FFT size for waveform data.
- `suspend()` suspends the context. Pause streams separately to stop their media clocks. Call `activate()` from a user gesture to resume. `dispose()` cancels pending requests, stops playback, detaches media and disconnects the graph. It closes only a context it created. In an exported page, use `window.blood3dAudio.player` after activation and `window.blood3dAudio.dispose()` for full scene teardown.

## Verification

Run `npm run test:audio` and `npm run test:audio -- --chrome`. The [tests](../tests/test-audio.mjs) run with muted browser output. They synthesize a mono 440 Hz WAV at 48 kHz and measure the rendered stereo samples. Chrome and Chromium produced 0.35356 RMS on the near side and less than 0.0001 on the other. Turning the listener reversed the channels. Moving from 1 to 4 metres reduced RMS by factors of 4, 16 and 2 for inverse, exponential with rolloff 2, and linear with maximum distance 7 respectively. A directional source with outer gain 0.1 measured a tenfold reduction behind it.

The suite also checks timing, looping, filtering, seeking, streaming, damaged media, context ownership, explicit activation, camera movement, animated emitter positions and offline teardown. These deterministic checks cover equal-power stereo. HRTF output and codec support need device-specific listening tests.
