# Programmable draws

Set `PassDraw.shader` to run GLSL ES 3.00 in a [render pass](passes.md). The [Tidal pearl example](../examples/browser/shaders/main.blood) exports a self-contained page from Blood. Its vertex shader animates a radial displacement field. The fragment shader looks up a gradient texture, uses the displaced normal for highlights and reads a uniform block for the key light.

```blood
let effect = blood3d.Shader {
    animate: true
    vertex: r#"
uniform float amplitude;
void main() {
  vec3 p = position + normal * amplitude * sin(time + position.y * 8.);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p,1.);
}"#
    fragment: "void main() { pixel = vec4(baseColor * tint,opacity); }"
    uniforms: [blood3d.ShaderUniform { name: "amplitude", values: [0.12] }]
}
let draw = blood3d.PassDraw { geometry: 0, code: 0x28d7ad, shader: .Some(move effect) }
```

Use a mesh with `position` and `normal` for this snippet. `passes_html` supplies Orbit, IDs and Pause for animated pages. The shared clock advances in seconds with a 100 ms cap per frame. Pause freezes displacement across camera and ID changes.

## Inputs

The host adds the WebGL2 version directive. A leading `#version 300 es` line is also accepted. Write a `void main()` for each stage. With the default `raw: false`, the host declares the following inputs.

| Stage | Declarations |
| --- | --- |
| Both | High precision float and int, `mat4 modelMatrix, viewMatrix, projectionMatrix` and `float time` |
| Vertex | Present geometry attributes named `position`, `normal`, `tangent`, `color`, `offset`, `uv` or `uvN` |
| Fragment | `vec3 tint, baseColor, towardLight`, `vec2 intensity` (ambient, directional), `float opacity, alphaTest`, `bool ignoreAlpha`, `int planeCount`, `vec4 planes[6]`, and `out vec4 pixel` |

Use `raw: true` to write the precision, attribute, uniform and fragment output declarations yourself. Declared built-ins still receive their values. Set `output: "fragColor"` to use that name for a location-zero RGBA output in either mode. Declare any additional vertex inputs by [attribute name](geometry.md). The linker checks widths, signedness, integer formats and missing streams. The vertex shader applies instance offsets and transforms explicitly.

## Bindings

| Blood descriptor | Contract |
| --- | --- |
| `ShaderDefine { name: "WAVES", value: "6.0" }` | A single-line macro in both stages. The value defaults to `"1"`. |
| `ShaderUniform { name: "phase", values: [0.0], rate: [0.4] }` | Before each draw, bind the values plus the optional component-wise rate times elapsed seconds. Rates need floating point uniforms. |
| `ShaderBlock { name: "Studio", data: [0.0,1.0,0.0,0.5] }` | A named `layout(std140) uniform Studio { vec4 key; };` block. Supply the full reflected byte size as float32 values including padding. |
| `ShaderSampler { name: "maps", textures: [move a,move b] }` | Binds two textures to `uniform sampler2D maps[2];`. Use one for a scalar sampler. The host also supports cube, 3D and 2D-array textures. |

Ordinary uniforms accept scalar and vector float, signed and unsigned integer, bool (0 or 1), and float matrices. Flatten arrays in element order and matrices in column order. Bind every active custom uniform or block exactly once. Optimized-away names fail validation. Names must be unique identifiers outside the built-ins and the `gl_` and `blood3d` prefixes. Use [texture descriptors](textures.md) and `pass_package` for image assets. The shader owns its shading, clipping, alpha testing and output encoding. Keep `material`, `maps`, `source`, `transmission_source` and `receive_shadow` unset.

## Visibility and depth

The host runs the same vertex and fragment functions for every submission. An ID draw replaces the surviving output with the draw's exact RGB24 code after the fragment function returns. Use `discard` for cutouts. Alpha zero alone still writes depth and IDs. A shadow-casting draw with `cast_shadow: true` uses the lamp matrices and the same functions on the depth target, including any `gl_FragDepth` writes. Enable automatic shadow updates for animated vertices or invalidate the light rig explicitly with `list.updateShadows()`. The built-in shadow receiver belongs to surface materials. A depth-only draw can disable all four color-mask channels and leave depth writes enabled.

## Host hooks and edits

JavaScript hosts can pass the same `shader` descriptor and optional callbacks to `makeDrawList`. Supply [JS texture descriptors](textures.md) for direct host use. Exported Blood pages translate their portable descriptors automatically.

```js
const list = makeDrawList(canvas, [{
  mesh, code: 42, shader,
  beforeDraw({renderer, time}) {
    renderer.setUniform('amplitude', [0.1 + 0.02 * Math.cos(time)])
  },
  afterDraw({code, pass}) { console.debug(code, pass) }
}])
list.submit(camera, false, seconds)
list.submit(camera, true, seconds)
list.dispose()
```

Each hook receives `{renderer, camera, code, time, pass}` per object submission, including `shadow`, `color` and `id`. Use identical deformation inputs for the three passes. For a pass renderer set `renderer.time` before `draw`. Set uniform and block values with `setUniform(name, values)` and `setBlock(name, data)`. The draw keeps its own values even when sharing a program. Call `list.draws[i].renderer.replaceShader(next)` between submissions to change sources, defines or bindings. The renderer builds the replacement before releasing the old resources. This preserves the previous draw on failure and retains any patched geometry.

Programs are shared per context by complete generated source, including the attribute declarations and sorted defines. Uniform values, texture contents and object IDs can change without recompilation. Disposing the last owner releases shared resources. Compiler errors include the object code, stage, driver message and numbered source. Link failures show both stages. Binding failures identify the draw and rejected input. See the [broken fragment fixture](../tests/fixtures/shaders/broken.frag) and run `npm run test:shaders` for the WebGL checks.
