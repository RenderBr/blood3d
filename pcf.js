// Keep the two significant bytes of RGBA8 depth readback. This format
// works with the original 16-tap comparison even without a shader variant.
export function compactDepthRG(source,width,height) {
  if (!(source instanceof Uint8Array) || !Number.isInteger(width) || width<1 ||
      !Number.isInteger(height) || height<1 || source.length!==width*height*4)
    throw Error('Expected an RGBA8 shadow map')
  const depth=new Uint8Array(width*height*2)
  for(let i=0,j=0;i<source.length;i+=4,j+=2){
    depth[j]=source[i]
    depth[j+1]=source[i+1]
  }
  return {
    data:depth,
    upload(gl,scope,unit=0){
      return scope.texture(depth,handle=>{
        const previous=gl.getParameter(gl.ACTIVE_TEXTURE)
        const alignment=gl.getParameter(gl.UNPACK_ALIGNMENT)
        try{
          gl.activeTexture(gl.TEXTURE0+unit)
          gl.bindTexture(gl.TEXTURE_2D,handle)
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
          gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
          gl.pixelStorei(gl.UNPACK_ALIGNMENT,1)
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RG8,width,height,0,gl.RG,gl.UNSIGNED_BYTE,depth)
        }finally{
          gl.pixelStorei(gl.UNPACK_ALIGNMENT,alignment)
          gl.activeTexture(previous)
        }
      })
    }
  }
}

// Unroll a 3-texel box filter with fractional endpoints. The caller rejects
// coordinates near the texture boundary and supplies the receiver plus its bias.
// The red byte is the high byte of depth. For [low,high] pass high, high-low.
function makeShadowFilter() {
  const taps=[]
  const xw=['(1.-f.x)','1.','1.','f.x']
  const yw=['(1.-f.y)','1.','1.','f.y']
  for(let y=0;y<4;y++)for(let x=0;x<4;x++){
    taps.push(`{
      vec2 rg=texelFetchOffset(depthMap,base,0,ivec2(${x-1},${y-1})).rg;
      float h=top-dot(rg,vec2(256.,1.))*(span/257.);
      count+=step(h,receiver)*${xw[x]}*${yw[y]};
    }`)
  }
  return `float bloodShadow16(sampler2D depthMap,vec2 tile,float receiver,float top,float span){
    vec2 f=fract(tile);
    ivec2 base=ivec2(floor(tile));
    float count=0.;
    ${taps.join('\n')}
    return count/9.;
  }`
}
export const shadow16GLSL=makeShadowFilter()
