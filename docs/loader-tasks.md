# Loader implementation tasks

These 48 tasks cover all 103 references assigned to [issue #28](https://github.com/RenderBr/blood3d/issues/28) in the [r188 inventory](parity/r188.tsv). A task can include several symbols when a format has its own parser, composer or utility functions. See [readers](loaders.md) for what runs today.

For each task, use the shared asset manager. Ship a small sample with licensing information and a malformed case. Compare output with pinned Three.js where applicable, including units, hierarchy, bounds, material assignments and metadata. Report unsupported or lossy transformations and check cancellation and cleanup on failure.

## OBJ

- [ ] Add independent smoothing groups, non-convex polygons and line primitives. Compare a shared seam with mixed normals and reject self-intersections.

`OBJLoader`

## MTL

- [ ] Resolve diffuse maps through the manifest and convert opacity and illumination. Check an offset texture and a missing image.

`MTLLoader`

## FBX

- [ ] Read ASCII and binary node tables, global units, axes, pivots, skin clusters and animation curves. Match a rigged centimeter scene and reject invalid node offsets.

`FBXLoader`

## PLY

- [ ] Preserve custom scalar fields, face UVs and alpha on indexed geometry. Compare a textured scan and reject inconsistent list lengths.

`PLYLoader`

## STL

- [ ] Support multiple named ASCII solids, recomputed zero normals and explicit binary color conventions. Check adjacent solids and a short attribute field.

`STLLoader`

## SVG

- [ ] Resolve inherited paint, viewBox units, nested transforms, winding and stroke joins. Render a clipped path with holes and reject cyclic references.

`SVGLoader`

## USD

- [ ] Parse USDA and USDC, compose prim paths and references, convert up axis and metersPerUnit. Compare a nested mesh across encodings and reject invalid crate sections.

`USDLoader`, `USDAParser`, `USDCParser`, `SpecType`, `USDComposer`

## USDZ

- [ ] Resolve the root USD layer and relative textures inside bounded archives. Check a textured asset and reject escaping paths and truncated members.

`USDZLoader`

## Collada

- [ ] Read DAE sources, accessor strides, scene instances, transforms and materials. Match a Z-up centimeter hierarchy and flag missing IDs.

`ColladaLoader`, `ColladaComposer`, `ColladaParser`, `getElementsByTagName`, `parseFloats`, `parseId`, `parseInts`,
`parseStrings`

## Font

- [ ] Parse typeface JSON into OutlineFont glyphs with advances, contours, holes and fallback. Match a multiline label and reject invalid contour commands.

`Font`, `FontLoader`

## TTF

- [ ] Convert TrueType units, cmap, metrics and compound outlines. Check a composite glyph and reject cyclic components.

`TTFLoader`

## XYZ

- [ ] Add explicit column selection and intensity streams. Check a four-field scan and reject inconsistent records.

`XYZLoader`

## PCD

- [ ] Read ASCII, binary and compressed fields with organized scan dimensions. Verify packed colors and viewpoint and reject false decompressed sizes.

`PCDLoader`

## GaussianSplatPLY

- [ ] Decode opacity, covariance and harmonic coefficients from splat properties. Compare one rotated kernel and reject incomplete coefficient sets.

`GaussianSplatPLYLoader`

## SPLAT

- [ ] Read fixed-size packed centers, scales, colors and quaternions. Compare two kernels and reject partial records.

`SPLATLoader`

## KSPLAT

- [ ] Decode sections, quantization ranges and compressed buckets. Compare a multi-section file and reject out-of-range bucket IDs.

`KSPLATLoader`

## SPZ

- [ ] Bound decompression and recover quantized covariance and harmonics. Check a tiny cloud and reject mismatched point counts.

`SPZLoader`

## 3DM

- [ ] Integrate a licensed Rhino reader, preserving layers, model units, instances and tessellation. Compare repeated blocks and reject broken references.

`Rhino3dmLoader`

## 3MF

- [ ] Resolve build components, unit scales and base materials. Check a two-component print and reject cyclic component IDs.

`ThreeMFLoader`

## AMF

- [ ] Import object vertices, colored volumes and constellation transforms. Compare inch conversion and reject out-of-range triangle indices.

`AMFLoader`

## GCode

- [ ] Track absolute and relative axes, extrusion and travel moves. Compare a unit change with two layers and reject an invalid axis operand.

`GCodeLoader`

## LDraw

- [ ] Resolve part libraries, BFC winding, colors and conditional edges. Match mirrored subparts and reject recursive includes.

`LDrawLoader`

## KMZ

- [ ] Resolve KML placemarks and their Collada models inside a bounded archive. Check orientation and missing model paths.

`KMZLoader`

## LWO

- [ ] Walk IFF chunks for LWO2 and LWO3, resolve layers, polygons and surface bindings. Compare a layered asset and reject invalid chunk sizes.

`LWOLoader`, `IFFParser`, `LWO2Parser`, `LWO3Parser`

## TDS

- [ ] Parse 3DS mesh and material chunks with local pivots. Check texture coordinates and reject invalid chunk boundaries.

`TDSLoader`

## VRML

- [ ] Resolve DEF and USE nodes, transform stacks and indexed sets. Compare a reused shape and reject dangling references.

`VRMLLoader`

## NRRD

- [ ] Read volume dimensions, byte order, spatial direction and origin. Check an anisotropic grid and reject a truncated payload.

`NRRDLoader`

## PDB

- [ ] Preserve atom identity, coordinates in angstroms, elements and connectivity. Compare water and reject invalid atom references.

`PDBLoader`

## VTK

- [ ] Handle legacy and XML polygon datasets, point attributes and connectivity. Match a scalar field and reject nonmonotonic offsets.

`VTKLoader`

## VOX

- [ ] Decode palette, scene chunks and voxel coordinates into mesh and volume views. Compare a two-color grid and reject invalid voxel bounds.

`VOXData3DTexture`, `VOXLoader`, `VOXMesh`, `buildData3DTexture`, `buildMesh`

## BVH

- [ ] Map joint offsets, channel order, frame count and time units. Compare a moving child joint and reject short motion rows.

`BVHLoader`

## MD2

- [ ] Decode frame scales, normals, texture indices and named morph clips. Compare two poses and reject invalid section offsets.

`MD2Loader`

## MDD

- [ ] Read big-endian sample times and per-frame vertex positions. Compare interpolation at midpoint and reject inconsistent counts.

`MDDLoader`

## BufferGeometry

- [ ] Map JSON typed arrays, index ranges, groups and morph attributes. Compare a grouped mesh and reject invalid buffer references.

`BufferGeometryLoader`

## Material

- [ ] Resolve material JSON fields and texture UUIDs. Check alpha and color conversion and reject unknown texture references.

`MaterialLoader`

## Object

- [ ] Read scene JSON object graphs with shared assets and tracks. Compare instanced children and reject duplicate UUIDs.

`ObjectLoader`

## MaterialX

- [ ] Parse XML and archives, resolve node definitions and compile typed graphs and surface mappings. Compare textured standard and unlit materials and reject cycles.

`MaterialXLoader`, `createArchiveResolver`, `isZipBuffer`, `readMtlxArchive`, `MaterialXDocument`, `mxHextileComputeBlendWeights`, `mxHextileCoord`,
`createStrictInterfaceValidator`, `MaterialXLog`, `MaterialXLogCodes`, `getNodeDefNames`, `resolveNodeDef`, `default`, `MtlXLibrary`,
`MaterialXSurfaceMappings`, `applyDisplacement`, `applyGltfPbrSurface`, `applyOpenPbrSurface`, `applyStandardSurface`, `applySurfaceUnlit`, `getSupportedSurfaceCategories`,
`getSurfaceMapper`, `mappedGltfPbrInputs`, `mappedOpenPbrInputs`, `mappedStandardSurfaceInputs`, `surfaceMapperRegistry`, `TEXTURE_ADDRESS_MODE_WRAPPING`, `getComponentCountForType`,
`isBooleanNode`, `normalizeSpaceName`, `resolveTextureAddressMode`, `toBooleanNode`, `toVec3Channels`, `compileNodeFromRegistry`, `createMaterialXCompileRegistry`,
`parseMaterialXNodeTree`, `parseMaterialXText`

## Texture

- [ ] Promote a decoded image to a managed texture with explicit color space and sampling defaults. Compare oriented corners and reject corrupt image bytes.

`TextureLoader`

## CubeTexture

- [ ] Validate six face sizes, orientation and color space. Check labeled faces and release decoded siblings if one fails.

`CubeTextureLoader`

## DataTexture

- [ ] Define typed scalar layout, channel packing, row alignment and mip ownership. Check an odd-width image and reject short rows.

`DataTextureLoader`

## CompressedTexture

- [ ] Validate block sizes, cubemap faces and mip levels before upload. Match mip colors and reject a truncated final level.

`CompressedTextureLoader`

## TGA

- [ ] Handle indexed, raw and RLE pixels and image origin bits. Compare opposite origins and reject overrunning runs.

`TGALoader`

## TIFF

- [ ] Resolve byte order, strips, samples and orientation. Compare a multi-strip image and reject out-of-range tag offsets.

`TIFFLoader`

## JXL

- [ ] Integrate a licensed JPEG XL decoder with explicit color and alpha handling. Check transparent pixels and reject a short codestream.

`JXLLoader`

## IES

- [ ] Parse photometric angles, luminous intensity and multipliers. Check a symmetric lamp and reject inconsistent angle counts.

`IESLoader`

## LUT3dl

- [ ] Parse grid spacing, integer sample depth and channel order. Check an identity grid and reject missing samples.

`LUT3dlLoader`

## LUTCube

- [ ] Read .cube size and domain metadata and normalize RGB tables. Test a tinted ramp and reject mismatched dimensions.

`LUTCubeLoader`

## LUTImage

- [ ] Unpack image strips with explicit orientation and interpolation settings. Compare axis colors and reject noncubic layouts.

`LUTImageLoader`
