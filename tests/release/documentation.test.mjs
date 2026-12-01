/* eslint test/no-import-node-test: off -- This suite deliberately uses Node's built-in runner, with no Vitest dependency. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { releaseMetadata } from '../../scripts/release-metadata.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const read = path => readFileSync(join(root, path), 'utf8')
const manifest = JSON.parse(read('komari-theme.json'))
const RELATIVE_LINK = /\[[^\]]*\]\(([^)]+)\)/g
const files = ['README.md', 'docs/full.md', 'docs/companion.md', 'docs/full-validation.md', 'docs/return-routes.md', 'docs/releasing.md', 'docs/release-assets.md', `docs/release-notes-v${manifest.version}.md`]

test('current native and optional component versions agree with installation docs', () => {
  assert.equal(manifest.short, 'Enhanced')
  assert.equal(JSON.parse(read('companion/enhanced-route-probe/komari-plugin.json')).version, '0.4.6')
  assert.equal(JSON.parse(read('companion/helper/helper-version.json')).version, '0.4.2')
  const trafficVersion = JSON.parse(read('companion/enhanced-traffic-cycle/komari-plugin.json')).version
  assert.equal(trafficVersion, '0.1.1')
  for (const path of ['README.md', 'docs/traffic-cycles.md', `docs/release-notes-v${manifest.version}.md`])
    assert(read(path).includes(`enhanced-traffic-cycle-${trafficVersion}.zip`), path)
})
test('README prioritizes native install and separates developer and optional Full dependencies', () => {
  const text = read('README.md')
  assert(text.indexOf('## 普通主题安装') < text.indexOf('### 可选高级安装'))
  assert(text.includes('不需要额外运行 Node.js、Bun、Python'))
  assert(text.includes('不要先删除旧主题'))
  assert(text.includes('不是普通用户的必装项'))
})
test('rendered Release body leads with native ZIP and links corrected maintained documentation', () => {
  const m = releaseMetadata(root)
  assert(m.body.startsWith('## 推荐安装：原生主题 ZIP'))
  assert(m.body.includes(`Glassmorphism-Enhanced-v${m.version}.zip`))
  assert(m.body.indexOf(`Glassmorphism-Enhanced-v${m.version}.zip`) < m.body.indexOf('## 可选高级安装'))
  assert(m.body.includes('基本监控与手工线路无需伴生组件'))
  assert(m.body.includes('不宣称生产跨月自动清零'))
})
test('all new maintained relative file links resolve', () => {
  for (const file of files) {
    for (const m of read(file).matchAll(RELATIVE_LINK)) {
      const path = m[1].split('#')[0]
      if (!path || path.includes('://') || path.startsWith('mailto:'))
        continue
      assert(existsSync(resolve(root, dirname(file), decodeURIComponent(path))), `${file}: ${path}`)
    }
  }
})
test('historical tag and bundled-document limitations are explicit rather than rewritten', () => {
  for (const file of ['README.md', 'docs/full.md', 'docs/companion.md', 'docs/full-validation.md', `docs/release-notes-v${manifest.version}.md`])
    assert(read(file).includes('Tag') && (read(file).includes('不会随') || read(file).includes('不变')), file)
  assert(read('docs/full-validation.md').includes('历史 v1.2.0 记录'))
})
test('new naming keeps exactly one public ZIP, while old download links stay intact', () => {
  const text = read('docs/release-assets.md')
  assert(text.includes('Glassmorphism-Enhanced-vX.Y.Z.zip'))
  assert(text.includes('恰有一个 `.zip`'))
  assert(text.includes('/releases/download/v1.2.1/komari-theme-Glassmorphism-build-0332d5f.zip'))
  const workflowAssets = read('.github/workflows/release-on-version-bump.yml').split('          files: |').at(-1).trim().split('\n').map(x => x.trim())
  assert.deepEqual(workflowAssets.filter(x => x.endsWith('.zip')), ['test-results/release/Glassmorphism-Enhanced-v*.zip'])
  assert(workflowAssets.some(x => x.endsWith('Glassmorphism-Enhanced-Components-v*.tar.gz')))
})
