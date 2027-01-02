// Runs in a blank, offline browser page. Return straight top-left RGBA8 pixels.
export async function decodeReference({bytes,type}) {
  const data=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))
  const image=await createImageBitmap(new Blob([data],{type}))
  try {
    const surface=new OffscreenCanvas(image.width,image.height)
    const ctx=surface.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(image,0,0)
    const rgba=ctx.getImageData(0,0,image.width,image.height).data
    const chunks=[]
    for(let i=0;i<rgba.length;i+=32766) chunks.push(btoa(String.fromCharCode(...rgba.subarray(i,i+32766))))
    return {width:image.width,height:image.height,pixels:chunks.join('')}
  } finally {image.close()}
}
