import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {buildRunner} from './runner.mjs'
import {snapshotModel,checkGraph,requireData} from './export-model.mjs'
import {buildGltf,serializeGltf} from './export-gltf.mjs'
import {meshFile} from './export-mesh.mjs'

const meshFormats=['obj','ply','stl','usdz']
const formats=['archive','glb','gltf','external',...meshFormats]

export function exportScene(archive,format,{geometryOnly=false}={}) {
  requireData(formats.includes(format),'format','Choose '+formats.join(', '))
  requireData(archive?.format==='blood3d.scene' && archive.schema_version===1,'schema_version','Expected blood3d.scene version 1')
  requireData(Boolean(archive.model)!==Boolean(archive.report) &&
    (!archive.model || !archive.meshes?.length),'archive','Expected a single model or report')
  const model=archive.model ?? snapshotModel(archive)
  checkGraph(model)
  if (format==='archive') return {files:{'scene.json':Buffer.from(JSON.stringify(archive))},warnings:[]}
  const gltf=buildGltf(model)
  if (meshFormats.includes(format)) {
    requireData(geometryOnly,format,'Pass --geometry-only to discard non-geometry data')
    const warnings=['Only active scene triangles are saved in world space. Hierarchy, materials, textures, vertex attributes, cameras, lights and animation are omitted.']
    return {files:{['scene.'+format]:meshFile(model,format)},warnings}
  }
  const warnings=archive.report ? ['Static snapshot. Ambient light and background are stored in scene extras. Diffuse materials use a rough dielectric approximation.'] : []
  return {files:serializeGltf(gltf,format),warnings}
}

export function exportFiles(input,output,format,options) {
  const source=statSync(input).isDirectory()
    ? execFileSync(buildRunner(input,'archive'),[],{windowsHide:true,maxBuffer:128*1024*1024})
    : readFileSync(input)
  const archive=JSON.parse(source)
  if (archive.code) throw new Error(archive.code+' '+archive.object+' — '+archive.hint)
  const {files,warnings}=exportScene(archive,format,options)
  mkdirSync(output)
  for (const [name,data] of Object.entries(files)) writeFileSync(join(output,name),data,{flag:'wx'})
  return {format,files:Object.keys(files).map(name=>resolve(output,name)),warnings}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const [input,output,format,flag,...rest]=process.argv.slice(2)
    if (!formats.includes(format) || rest.length || (flag && flag!=='--geometry-only')) {
      throw new Error('Usage: node tools/exports.mjs <scene-folder|archive.json> <new-folder> <'+formats.join('|')+'> [--geometry-only]')
    }
    console.log(JSON.stringify(exportFiles(input,output,format,{geometryOnly:Boolean(flag)})))
  } catch (error) {
    console.error(JSON.stringify({error:error.message}))
    process.exitCode=1
  }
}
