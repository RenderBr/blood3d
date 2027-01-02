# Lighting a scene in Blood

The [copper knot](../examples/browser/lighting/main.blood) combines a warm spotlight, a blue rim, hemisphere fill and a directional light. Orbit the scene to inspect the shadows, then switch to IDs. The pedestal, knot and spheres keep their selection colors.

Run `./examples/browser/build-example.ps1 lighting` in PowerShell from a development checkout with Blood 0.0.30 and the locked dependency cached. Open `out/lighting/gallery/scene.html` offline. The example uses the [multipass API](passes.md) with one render pass. These APIs are newer than the v0.1.3 package.

## Create a rig

Set `RenderPass.rig` to `.Some(LightRig { … })`. Set `PassDraw.cast_shadow` and `PassDraw.receive_shadow` independently on the objects that participate. Both default to false.

```blood
let rig = blood3d.LightRig {
    lights: [
        blood3d.Light {type: "ambient", intensity: 0.35},
        blood3d.Light {
            type: "spot", intensity: 80.0
            position: [2.0,4.0,1.0], target: [0.0,0.0,0.0]
            angle: 0.64, penumbra: 0.3
            shadow: .Some(blood3d.ShadowMap {size: 1024, near: 0.5, far: 12.0})
        }
    ]
    fog: .Some(blood3d.Fog {mode: "exp2", density: 0.04, color: [0.1,0.2,0.3]})
}
```

A rig replaces the pass's legacy ambient and directional terms. It affects each lit draw. Without an explicit surface material the rig uses Lambert shading. Unlit draws and copies of earlier color passes bypass rig shading and fog. Existing scenes that omit both rig and surface material keep their original shader.

Each pass accepts up to eight lights. Use world coordinates in meters with +Y up, radians for angles and nonnegative linear RGB triples for `color` and `ground`. The renderer multiplies each light's color by its intensity. Under a white directional light, a white Lambert surface facing the light reaches unit linear brightness at intensity π.

| Light type | Controls |
| --- | --- |
| `ambient` | Uniform diffuse irradiance. |
| `hemisphere` | Blends `ground` and `color` by normal direction. The sky pole points from target toward position. |
| `directional` | Parallel rays from position toward target, independent of distance. |
| `point` | Radiates from position. `decay` defaults to 2 for inverse-square falloff. Positive `distance` adds a smooth cutoff, zero leaves the range unlimited. |
| `spot` | Point falloff inside a cone aimed at target. Set `angle` to the outer half-angle in (0, π/2) and `penumbra` to the soft fraction from 0 to 1. |
| `rect` | A one-sided rectangle centered on position and facing target. Set width, height and roll around its local Z axis. A 4 × 4 grid integrates radiance over the emitter. Close surfaces and glossy highlights can reveal the finite sampling grid. |

## Shadows and updates

Use up to four shadow maps across directional and spot lights. Each shadow camera looks from the light's position to its target. `roll` rotates the camera about its local Z axis. `near` and `far` are positive distances. A directional camera covers a square of width `span` in meters. A spot camera uses its cone. Areas outside the camera frustum receive light.

Each depth target has `size` × `size` texels, limited to 1–4096 and the device limit. The default size is 512. Use `filter: "hard"` for one comparison or `"pcf"` for nine comparisons. Positive `bias` subtracts from the normalized receiver depth. `normal_bias` offsets the receiver in meters along the shading normal. Increase either cautiously to avoid separating shadows from objects. Casters use both faces with the draw's clipping planes and alpha cutout. Transparent materials that pass the cutout cast opaque shadows.

The [WebGL2 draw list](../web/passes.js) accepts the same rig fields. Update the retained rig between submissions. Moving a light, rotating the environment or changing a model matrix does not recompile the shaders.

```js
const list = makeDrawList(canvas, entries, {rig})
list.rig.lights[1].position[0] = 1.25
list.updateShadows()
list.submit(camera)
```

With `auto_update: true` the renderer redraws the map before each color submission. Disable it on static lights to reuse the first map. Call `list.updateShadows()` after editing the light or casters when automatic updates are disabled. Context restoration also invalidates cached maps. ID submissions skip lighting and shadow updates. Recreate the list to change light count, shadow allocations, probe layout or environment texture. Call `list.dispose()` to release the targets and shared resources.

| Shadow feature | Status |
| --- | --- |
| Directional | Orthographic depth map, hard and PCF filtering |
| Spot | Perspective depth map, hard and PCF filtering |
| Point | Open. Requires six shadow views and radial depth comparisons. |
| Variance | Open. Requires moment storage and blur passes. |
| Cascades | Open. Requires view-dependent splits and stabilization. |

## Probe, environment and fog

- `probe` takes nine linear RGB spherical harmonic coefficients in Three.js order. The shader evaluates cosine-weighted irradiance at the world normal. This is a single distant probe.
- `environment` accepts a [cube texture](mapping.md) with six square faces in +X, −X, +Y, −Y, +Z, −Z order. Use `rgb8`, `rgba8` or linear `rgba32f`. Package image references through `pass_package`. Set `sky: true` for a visible background. `rotation` rotates the cube around Y, and `environment_intensity` scales its radiance. The sky outputs sRGB. Solid backgrounds remain available on the pass.
- Reflections use a deterministic 16-sample GGX approximation. Smooth reflections and the sky sample the source cube directly. For faces at least four pixels wide on devices with `EXT_color_buffer_float`, the first shaded draw prefilters five roughness levels from 0.2 to 1 into an RGBA16F cube (64² to 4² per face, about 256 KiB per rig). Later frames reuse it across draws, rotations and intensity changes. Restoration rebuilds it. Recreate the list after changing source texels. Smaller cubes and other devices filter at shading time. Small bright sources can alias.
- Fog uses positive camera-space depth, with `linear` smoothstep interpolation between near and far or `exp2` based on density squared times depth squared. Fog mixes scene-linear colors before exposure and tone mapping.

## Verification

Run `blood test --frozen` for validation and `npm run test:lighting` for the [paired renderer checks](../tests/test-lighting.mjs). Add `-- --chrome` to use installed Chrome. Each of the 96 × 96 comparisons allows one RGB step out of 255 per channel. The hard shadow cases allow up to 40 pixels to exceed that tolerance for rasterization differences. The suite compares point falloff, mixed lights and probe irradiance, both fog modes, moving shadows, sky rotation and mirror rotation against r188. It also checks area-light orientation, spot PCF, manual cache invalidation, restoration after context loss, exact ID stability, rejected settings and resource disposal.
