# Surface materials

Build the [copper sample board](../examples/browser/materials/main.blood) from the development checkout with `./examples/browser/build-example.ps1 materials`. Open `out/materials/gallery/scene.html` offline. Roughness increases from left to right. Metalness increases down the first three rows. The final row shows clearcoat, brushed metal, thin film and glass.

## Author a draw

Set `PassDraw.material` in a [render pass](passes.md). Existing draws retain their original shading when no lighting rig or material is supplied. A rig defaults to Lambert shading. An explicit `SurfaceMaterial {}` selects standard metallic-roughness shading.

```blood
let draw = blood3d.PassDraw {
    geometry: 0, code: 0x1278df
    state: blood3d.DrawState { base_color: [0.58,0.22,0.085], cull: "back" }
    material: .Some(blood3d.SurfaceMaterial {
        model: "physical", metalness: 0.7, roughness: 0.42,
        clearcoat: 0.85, clearcoat_roughness: 0.18,
        tone_mapping: "reinhard"
    })
}
```

Use the same lower-case field names in JavaScript with `makeDrawList(canvas, [{ mesh, code, material, state, maps }], { rig })`. Use [LightRig](../src/lighting.blood) for multiple lights and environment radiance. Legacy ambient and directional intensities are converted to irradiance for material draws. A light's intensity in a rig already uses the physical convention. Set a white directional light to π for a unit Lambert response at normal incidence.

## Choose a model

| Model | Behavior |
| --- | --- |
| `standard`, `physical` | Shared GGX shader. Metalness blends from dielectric to conductor. Roughness controls highlight width and environment filtering. Both accept physical extensions. |
| `lambert`, `phong`, `toon` | Diffuse, normalized Blinn–Phong with `shininess`, or stepped direct lighting. |
| `matcap` | Looks up a 2D color texture in a view-facing normal basis. Use a mesh with UVs. |
| `normal`, `depth` | View normal remapped to RGB, or one minus window depth. For numerical inspection use linear output. |
| `shadow` | Multiplies alpha by the blocked light fraction. Set `receive_shadow: true`, configure a shadow caster and use alpha blending. The ID pass retains the receiver geometry. |

Base color is the product of the geometry's sRGB tint converted to linear RGB, vertex paint, `DrawState.base_color` and the decoded color map. Set `ignore_alpha` for opaque draws, `alpha_test` for cutouts or `blend: "alpha", depth_write: false` for sorted transparency. Selection uses the same alpha cutoff and writes unblended IDs.

## Physical controls

- `roughness`, `metalness`, `specular`, `clearcoat`, `clearcoat_roughness`, `sheen`, `sheen_roughness`, `anisotropy`, `transmission`, `iridescence` and `occlusion_strength` use [0,1]. `anisotropy_rotation` is in radians. A tangent stream fixes the brush direction. Without one, the shader uses the normal-map basis or an axis perpendicular to the normal.
- Set `ior` and `iridescence_ior` to at least one. `iridescence_thickness` is in nanometers. `dispersion` separates red and blue refraction directions.
- `specular_color`, `sheen_color` and `attenuation_color` are linear RGB triples in [0,1]. `emissive` can exceed one. `thickness` and `attenuation_distance` are in meters. A zero attenuation distance disables absorption.
- For glass, use `transmission` with a cube environment or set `PassDraw.transmission_source` to an earlier pass index. Render that pass in linear color with the same camera. In JavaScript use `maps.transmission` with a 2D render target. The refracted ray samples the prior color, with environment fallback outside its bounds. Render the opaque scene in the output pass too. Transmission leaves the material's own highlights visible. Opacity controls subsequent framebuffer blending.
- [TextureMaps](mapping.md) supports `color`, tangent-space `normal`, `occlusion` (red), `metallic_roughness` (green roughness and blue metalness) and `emissive`. The latter three use straight 2D maps with default channels. Occlusion and metallic-roughness require linear data. Factor values multiply each texture, so use white emission for an unscaled emission map. `normal_scale` scales tangent-space XY.
- Exposure on the maps and on the material multiplies the linear result. `tone_mapping` selects `none`, `reinhard` or `aces` (a fitted filmic curve). Output defaults to sRGB. For linear output specify `maps.output: "linear"` in JavaScript or supply a Blood texture set with `output: "linear"` and at least one map.

## Comparison and limits

Run `npm run test:materials` or `node tests/test-materials.mjs --chrome`. The [test](../tests/test-materials.mjs) writes paired PNGs and `results.json` under `out/material-comparison/`. Three.js r188 and Blood3D share a 96 × 96 viewport, positions, normals, tangents, UVs, camera and directional lighting. The metric pools absolute RGB channel errors in 8-bit levels over pixels nonblack in either frame. The colored-background case includes the background.

| Fixture | Maximum mean | Maximum p95 |
| --- | ---: | ---: |
| Lambert | 0.2 | 1 |
| Nine roughness/metalness combinations and tangent-space normal map | 0.6 | 2 |
| Clearcoat | 0.7 | 2 |
| Glass, black background | 0.8 | 3 |
| Glass, colored background and perspective camera | 3 | 8 |

The first 13 cases use orthographic projection. The lit glass comparison uses perspective so both engines trace rays from the eye. Under orthographic projection, Blood3D keeps the rays parallel while r188 still uses the eye position for transmission. A local Chromium run with a colored background measured 3.38 levels mean error and 15 at p95 in orthographic projection. With perspective these fell to 0.68 and 2, with isolated silhouette errors up to 85. The test also checks linear HDR absorption, exposure, map channels, alpha modes, picking and resource cleanup.

The [shader](../web/materials.js) uses an analytic fit for multiple-scattering compensation, a single internal thin-film reflection, a cloth sheen lobe and a four-tap screen-space transmission filter. Refraction uses the authored thickness and one earlier image. Hidden geometry, internal bounces and overlapping refractive layers need a more complete solution. The [lighting shader](../web/lighting.js) uses a [five-level HDR cube prefilter](lighting.md#probe-environment-and-fog) on supported devices and evaluates 16 GGX samples per fragment on the fallback path. The roughness levels and sampling differ from the Three.js PMREM atlas. Small bright sources can alias. Tests check that the other physical controls affect pixels. Exact extension parity, the full set of extension textures and automatic physical shading in the glTF preview remain open.
