import {execFileSync} from 'node:child_process'
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'

export function buildInstanceExample() {
  const path=name=>resolve('out/instance-tests',name)
  mkdirSync(path('gallery'),{recursive:true})
  cpSync('src',path('blood3d/src'),{recursive:true})
  const manifest=readFileSync('package.blood','utf8')
  const pin=manifest.match(/toolchain: "[^"]+"/)[0]
  writeFileSync(path('blood3d/package.blood'),manifest.replace(pin,''))
  writeFileSync(path('workspace.blood'),'Workspace { '+pin+', members: ["blood3d","gallery"] }')
  cpSync('package.lock',path('package.lock'))
  cpSync('examples/browser/interactive/gallery/package.blood',path('gallery/package.blood'))
  cpSync('examples/browser/gltf/assets/camera.glb',path('gallery/camera.glb'))
  cpSync('examples/browser/instances/main.blood',path('gallery/main.blood'))
  execFileSync('blood',['run','--offline','--frozen','--db',path('store')],{
    cwd:path('gallery'),windowsHide:true,stdio:'inherit'
  })
  return path('gallery/scene.html')
}
