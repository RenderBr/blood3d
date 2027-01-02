# Texture maps in Blood

Run `./examples/browser/build-example.ps1 textures` from a development checkout with Blood 0.0.30 and the locked dependency cached. Open `out/textures/gallery/scene.html` offline. The [vase example](../examples/browser/textures/main.blood) revolves a profile, generates tangents and tiles two maps around the surface.

## Export a mapped mesh

The application writes the HTML file. The library validates the geometry, texture layout and sampling options before export.

```blood
namespace gallery

pub fn main() needs { std.sys.Fs } fails { std.sys.IoError, blood3d.Diagnostic } {
    let mesh = blood3d.plane_geometry(3.0, 3.0, 1, 1)?
    let tile = blood3d.Texture {
        width: 2, height: 2, color_space: "srgb"
        wrap_s: "repeat", wrap_t: "repeat"
        data: [
            244.0,190.0,124.0,255.0, 32.0,82.0,91.0,255.0,
            32.0,82.0,91.0,255.0, 244.0,190.0,124.0,255.0
        ]
    }
    let maps = blood3d.TextureMaps {
        color: .Some(blood3d.TextureMap { texture: move tile, repeat: [4.0,4.0] })
    }
    let camera = blood3d.Camera {}
    camera.eye.y = 0.0
    camera.target.y = 0.0
    let html = blood3d.textured_html(mesh,maps,camera,blood3d.Lighting {})?
    std.sys.write_text("scene.html",html)?
}
```

## Load images

Use `texture_package` with [assets](assets.md) to keep encoded image bytes compact. Set `images` to the asset IDs and omit numeric data and image dimensions. Use six square images for a cube. Write the returned HTML and any separate files, just as with `package_scene`.

```blood
let image = blood3d.Texture {
    images: ["glaze"], color_space: "srgb", flip_y: true
    mipmaps: true, min_filter: "linear-mipmap-linear", mag_filter: "linear"
}
let maps = blood3d.TextureMaps { color: .Some(blood3d.TextureMap { texture: move image }) }
let page = blood3d.texture_package(mesh,maps,camera,light,[
    blood3d.Asset {
        id: "glaze", url: "assets/glaze.png", delivery: .Embed, kind: .Image
        data: std.sys.Fs.read("glaze.png")?
    }
])?
std.sys.write_text("scene.html",page.html)?
```

## Map coordinates and colors

- Supply `color`, `normal` or both. Each map chooses its own `uv` attribute, `center`, `repeat`, `rotation` in radians and `offset`. For a single grayscale component set `channel` to `r`, `g`, `b` or `a`. The default is `rgb` with source alpha.
- Numeric `data` is a flat vector of storage values. Use row order, then layer order for `array` or `3d`, or face order +X, −X, +Y, −Y, +Z, −Z for `cube`. Set `slice` to an integer array layer or a normalized volume coordinate. Cube lookup follows the surface normal.
- The [Texture definition](../src/texture.blood) defaults to linear RGBA8, nearest filtering and clamped edges. Set `wrap_s`, `wrap_t` or `wrap_r` to `repeat` or `mirror` for tiling. Choose `nearest` or `linear` for magnification. Mipmap filters require `mipmaps: true`. The browser checks hardware limits including `anisotropy`.
- Tag color images with `color_space: "srgb"`. Keep normals and other data linear. Texture RGB, material tint and lighting combine in linear space. Vertex colors are linear. Set `exposure` to scale the lit result, including HDR values from `rgba32f`. Output defaults to sRGB. Use `output: "linear"` for linear bytes. The final framebuffer clamps to its display range.
- Input pixels use straight alpha. With `premultiply_alpha: true`, the uploader multiplies RGB by alpha in linear space before filtering. Transparent texels are discarded in both shaded and ID passes. Partial alpha composites against the background. Depth-sorted transparency between surfaces is outside this exporter.

These maps apply to one `Geometry` with shared sampling settings across its material groups. The [WebGL2 API](textures.md) adds live canvas and video sources, subregion updates and source replacement. Use `npm run test:mapping` for paired Three.js r188 captures in `out/texture-comparison/index.html` and `npm run test:textures` for decoding, sampling, streaming and resource tests.
