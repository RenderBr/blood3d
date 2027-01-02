# Post-processing

[Neon garden](../examples/browser/post/main.blood) builds 34 animated leaves from one grid. Bright vein and rim values survive in half-float targets, so the bloom threshold can isolate highlights before the display transform. From a development checkout, run `./examples/browser/build-example.ps1 post` and open `out/post/gallery/scene.html` offline. Pause the motion, toggle **Effects** or skip one effect. **IDs** shows the original camera's exact object IDs.

## Attach an ordered chain

Add `post` to a [PassPlan](passes.md) before exporting with `passes_html` or `pass_package`. The last scene pass supplies color and depth. Earlier passes can provide textures, refraction or masks.

```blood
let chain = blood3d.PostChain {
    format: "rgba16f", output: "srgb", tone_mapping: "reinhard", exposure: 1.0
    effects: [
        blood3d.PostEffect { kind: "bloom", radius: 4.0, threshold: 0.8 },
        blood3d.PostEffect { kind: "grade", saturation: 0.8 },
        blood3d.PostEffect { kind: "fxaa" }
    ]
}
plan.post = .Some(move chain)
```

Set `enabled: false` on individual effects to bypass them. Move entries in `effects` to change order. Optionally use `mask: .Some(0)` to restrict one effect to the red channel of the first pass. Zero preserves the original color and one applies the full effect. `invert_mask: true` reverses that coverage. Render a white shape on black for a binary mask. Effects can sample across the boundary, but only write within it.

| Effect | Controls and behavior |
| --- | --- |
| `bloom` | Linear luminance above `threshold` feeds a separable 11-tap Gaussian blur. `radius` sets its scale in pixels. `strength` and `color` control additive light. |
| `outline` | Eight neighboring depth samples at `radius` pixels detect depth jumps of at least `threshold`. Set `color` and `strength` for the outline. This detects depth discontinuities throughout the scene. |
| `fxaa` | A directional luma search blends high contrast edges with bilinear taps. `strength` controls the blend. |
| `dof` | A 16-tap disc blurs pixels away from the `focus` distance. `radius` caps blur in pixels. `strength` controls the transition. Near edges may bleed across the background. |
| `grade` | Adjust `saturation` around luminance, multiply by linear `color`, apply `contrast` around 0.5, then blend with `strength`. |
| `afterimage` | Keep the per-channel maximum of the current color and the previous effect output multiplied by `decay` (0 to 1 per submitted frame). |
| `custom` | Use a GLSL ES 3.00 function returning linear RGB. Set `animate: true` for a continuously advancing clock in standalone pages. |

Perspective depth uses positive distance along the camera's forward axis in scene units. Clip-space draws use the normalized depth buffer. Post effects preserve alpha. Supply nonnegative values with a strictly positive focus. The [Blood declarations](../src/browser_post.blood) document the defaults.

```blood
blood3d.PostEffect {
    kind: "custom", animate: true
    fragment: r#"
vec3 effect(vec2 p, vec3 base) {
    float wave = sin(p.y * 32. + time);
    return mix(base, sampleRGB(p + vec2(wave * texel.x * 3., 0.)), 0.5);
}"#
}
```

Coordinates are normalized with a bottom-left origin. Use `sampleRGB(p)`, `depthAt(p)`, `texel` (reciprocal dimensions), `projection`, `time` in seconds and the numeric controls in the table. The color control is named `tint` in GLSL. Return an RGB value for every pixel. Use a mask for coverage. Only run trusted shader code.

## Storage and output

The chain sets **all scene passes** to linear output, including inputs sampled by a later pass. Background RGB24 is decoded from sRGB. Custom surface shaders must write linear colors. Keep surface `tone_mapping` at `"none"`. The chain applies exposure and one final tone curve (`none`, `reinhard` or the ACES approximation), then outputs `srgb` or `linear` to RGBA8. Bypassing effects preserves this conversion.

The default `rgba8` intermediate format clips HDR values and quantizes linear shadows. `rgba16f` requires WebGL2 with `EXT_color_buffer_float`. The renderer rejects an unsupported format. Use supported sample counts for the selected [target format](targets.md). Effect buffers follow the last pass dimensions, including explicit sizes, before the screen blit. The chain reuses up to two ping-pong targets, plus a bloom scratch target when needed and one history target per active afterimage.

## Stereo

Set `PostChain.stereo` to `parallel` (side-by-side), `barrier` (alternating columns) or `anaglyph` (left red and right cyan). The default is `off`. The final perspective scene is drawn twice with off-axis projections, using `eye_separation` (default 0.064) and `convergence` (default 5.0) in scene units. The renderer combines the views before post-processing. Depth effects use the corresponding eye for parallel and barrier views and the left eye for anaglyph. Screen-space filters may cross a stereo seam. Earlier scene passes and masks remain shared between eyes.

## Live host edits

The [WebGL host](../web/passes.js) returns a controller at `renderer.post` for plans with a post chain. The host owns the clock and must draw again after edits. Pass the current renderer time in seconds.

```js
const post = renderer.post
const steps = [...post.effects]
steps.splice(1, 0, {kind:'outline', radius:1, threshold:0.2})
post.replace(steps)
renderer.time = 0.75
renderer.draw(camera)
post.enabled = false
renderer.draw(camera)
post.enabled = true
post.reset()
renderer.dispose()
```

`replace` validates and compiles the replacement before releasing the previous list. A failed shader edit preserves the active effects and history. Call `reset()` for a cut within the same camera. Resize, view or projection changes, reverse seeks, bypass changes, replacement, ID mode and context restoration clear history automatically. Camera motion therefore suppresses trails. The chain does not reproject older frames. Disposing the pass renderer releases both eyes, all post targets and the shared shader program leases.

## Verification and coverage

Run `npm run test:post` for Chromium or `node tests/test-post.mjs --chrome` for installed Chrome. At a fixed timestamp the tests compare contrast and grayscale both individually and in both orders with Three.js r188's BrightnessContrastShader and LuminosityShader. The maximum allowed difference is one byte per channel. The other effects have behavior checks for deterministic pixels, mask coverage, stereo separation, ID isolation, bypass, history invalidation, failed replacement and resource lifetime. These are experimental implementations. Filter the [r188 inventory](parity/r188.tsv) by issue #19 for individual passes, shader utilities and remaining gaps.
