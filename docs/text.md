# Text from polygon outlines

The [lettering example](../examples/browser/text/main.blood) defines four original glyphs and uses them to draw BLOOD. The two O characters share the same outline. The B has two holes. Two cubic Bézier segments form the rounded side of the D. A vertex attribute adds color across the whole word.

With Blood 0.0.30 and the pinned math dependency installed, run this command from the checkout in PowerShell.

```powershell
./examples/browser/build-example.ps1 text
```

Open `out/text/gallery/scene.html` in a WebGL2 browser. The [example builder](../examples/browser/build-example.ps1) uses the local sources.

## Authoring a font

- Set `OutlineFont.units_per_em` and `line_height` in the same units as the outlines. Both must be positive.
- Supply one `Glyph` per Unicode scalar. Its `codepoint` is a number and its `advance` is the horizontal distance to the next origin. Include an empty glyph with an advance for a space.
- Each `GlyphPart` contains a polygon `contour` and optional `holes`. Use multiple parts for disconnected marks such as the dot on a lowercase i. The [shape tessellator](procedural.md) validates the rings. To draw curved letters, sample the curves into points before tessellation.
- Call `blood3d.text_geometry(font, text, size)?` with the desired em size in meters. The result is an indexed [Geometry](mesh.md) in the XY plane with +Z normals. The first baseline starts at the origin. A line feed resets X and steps down by the scaled line height. UVs are the local glyph coordinates in font units.
- Repeated characters reuse their triangulation within one call. Missing glyphs and empty output produce diagnostics. Use `mesh.bounds()?` to frame the result.

This API accepts supplied polygon outlines. Font file parsing, script shaping, bidirectional layout, kerning, bevels and extruded text remain open. See the [coverage matrix](parity/r188.tsv) for the individual font, loader and geometry entries.
