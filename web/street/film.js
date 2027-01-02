import { programFor } from '../world.js'
import { createResources } from '../resources.js'

// Apply the same lens and film response after either renderer. A depth-independent
// optical filter keeps the original scene geometry and object silhouettes intact.
export function film(engine) {
  const gl=engine.gl
  const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight
  const shaders={
    vertexShader:`precision highp float;
      out vec2 uv;
      void main(){
        uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
        gl_Position=vec4(uv*2.-1.,0.,1.);
      }`,
    fragmentShader:`precision highp float;
      in vec2 uv;
      uniform sampler2D image;
      out vec4 pixel;
      void main(){
        vec2 px=1./vec2(textureSize(image,0));
        vec2 edge=(uv-.5)*vec2(.75,1.);
        float rad=dot(edge,edge);
        float haze=smoothstep(.16,.56,uv.y);
        vec2 spread=px*(.32+.273*haze+rad*.12);
        vec3 sum=textureLod(image,uv,0.).rgb*2.;
        for(int i=0;i<4;++i){
          vec2 offset=spread*vec2((i&1)==1?-1.:1.,(i&2)==2?-1.:1.);
          sum+=textureLod(image,uv+offset,0.).rgb;
        }
        vec3 c=sum/6.;
        vec3 soft=textureLod(image,uv,2.).rgb;
        vec3 glow=textureLod(image,uv,4.).rgb;
        c=mix(c,soft,.012+haze*.04);
        c+=max(soft-.60,0.)*.14+max(glow-.52,0.)*vec3(.056,.039,.023);
        // Warm halation around tiny emissive lights.
        vec3 glare=vec3(0.);
        for(int i=0;i<8;i++){
          float a=float(i)*.785398;
          vec2 d=vec2(cos(a),sin(a));
          vec3 source=textureLod(image,uv+d*px*2.6,1.).rgb;
          glare+=max(source-.73,0.)*.154*(1.-smoothstep(.55,.91,c.g));
        }
        c+=glare*vec3(.94,.712,.545)+vec3(.029,.023,.018)*haze*uv.x;
        c=c*(1.-rad*.32);
        c=1.-pow(1.-clamp(c,0.,1.),vec3(1.014,1.005,1.002));
        vec3 bits=fract(gl_FragCoord.xyx*vec3(.1031,.103,.0973));
        bits+=dot(bits,bits.yzx+33.33);
        float grain=fract((bits.x+bits.y)*bits.z);
        pixel=vec4(c+(grain-.5)*.026,1.);
      }`
  }
  const resources=createResources(gl,scope=>{
    const program=programFor(gl,shaders,scope)
    const texture=scope.texture()
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D,texture)
    gl.texStorage2D(gl.TEXTURE_2D,1+Math.floor(Math.log2(Math.max(width,height))),gl.RGB8,width,height)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    gl.activeTexture(gl.TEXTURE0)
    return {program,texture,image:gl.getUniformLocation(program,'image')}
  })
  const draw=engine.draw.bind(engine)
  const dispose=engine.dispose.bind(engine)
  engine.draw=c=>{
    if (draw(c)===false || resources.state==='lost') return false
    const {program,texture,image}=resources.current
    const previous=gl.getParameter(gl.CURRENT_PROGRAM)
    const active=gl.getParameter(gl.ACTIVE_TEXTURE)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D,texture)
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,width,height)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.useProgram(program)
    gl.uniform1i(image,1)
    gl.disable(gl.DEPTH_TEST)
    gl.drawArrays(gl.TRIANGLES,0,3)
    gl.enable(gl.DEPTH_TEST)
    gl.useProgram(previous)
    gl.activeTexture(active)
  }
  engine.dispose=()=>{resources.dispose();dispose()}
  return engine
}
