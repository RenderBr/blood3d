import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const read = file => readFileSync(file, 'utf8')
const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
const blood = read('package.blood')
assert.match(blood, /name:\s*"blood3d"/)
assert.doesNotMatch(blood, /\bffi\s*:/, 'The Blood dependency must install without FFI permissions')
assert(read('README.md').includes('blood pkg add github:RenderBr/blood3d@v' + pkg.version), 'Update the Blood install command')
assert.equal(pkg.name, 'blood-web3d')
assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
assert.equal(pkg.version, blood.match(/version:\s*"([^"]+)"/)?.[1])
assert.equal(pkg.version, lock.version)
for (const key of ['name', 'version', 'license', 'engines', 'devDependencies']) {
  assert.deepEqual(lock.packages[''][key], pkg[key], 'Outdated lockfile field ' + key)
}
assert.equal(pkg.license, 'MIT')
assert.match(read('LICENSE'), /^MIT License\s+Copyright \(c\) \d{4} blood-web3d contributors/)
assert(read('docs/changelog.md').includes('## ' + pkg.version + ' '), 'Missing release notes')
const cli = execFileSync(process.execPath, [pkg.bin[pkg.name], '--version'], { encoding: 'utf8' })
assert.equal(cli.trim(), pkg.name + ' ' + pkg.version)
const guides = readdirSync('docs', { recursive:true })
  .filter(file => file.endsWith('.md')).map(file => 'docs/'+file)
for (const file of ['README.md','AGENTS.md','skills/blood-web3d/SKILL.md',...guides]) {
  for (const [, link] of read(file).matchAll(/\]\(([^)#\s]+)/g)) {
    if (!/^https?:/.test(link)) assert(existsSync(resolve(dirname(file), link)), file + ' missing ' + link)
  }
}
console.log('Verified metadata, license, CLI and documentation for ' + cli.trim())
