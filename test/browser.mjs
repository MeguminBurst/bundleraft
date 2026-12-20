import { launch } from '../scripts/chrome.mjs'
import { mkdirSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
mkdirSync('artifacts', { recursive: true })
const browser = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 980 }, offline: true })
  page.setDefaultTimeout(5000)
  const errors = [],
    requests = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) requests.push(req.url())
  })
  await page.goto(new URL('../dist/BundleRaft.html', import.meta.url).href)
  const text = (selector) => page.innerText(selector)
  assert.equal(await text('#status'), '超出预算')
  assert.match(await text('#metrics'), /9,945/)
  assert.match(await text('#detail'), /src\/weather.ts/)
  assert.match(await text('#detail'), /动态增量 → 独占静态/)
  await page.screenshot({ path: 'docs/preview.jpg', quality: 93 })
  await page.screenshot({ path: 'artifacts/preview.png' })
  await page.click('#legend-shared')
  assert.match(await text('#result'), /共享静态/)
  assert.match(await text('#rows'), /trails.ts/)
  assert.doesNotMatch(await text('#rows'), /weather.ts/)
  await page.click('#outputs')
  assert.match(await text('#rows'), /chunk-/)
  await page.click('#cancel')
  await page.click('#modules')
  await page.locator('#detail button.link').first().click()
  assert.equal(await page.getAttribute('#outputs', 'aria-pressed'), 'true')
  assert.match(await text('#detail'), /src\/weather.ts/)
  await page.click('#cancel')
  await page.selectOption('#entry', 'src/trips.ts')
  assert.equal(await text('#status'), '全部通过')
  assert.match(await text('#metrics'), /5,997/)
  await page.fill('#cap-growth', '603')
  assert.equal(await text('#status'), '超出预算')
  await page.fill('#cap-growth', 'bad')
  assert.ok(await page.isDisabled('#export'))
  await page.fill('#cap-growth', '604')
  assert.equal(await text('#status'), '全部通过')
  const pending = page.waitForEvent('download')
  await page.click('#export')
  const result = JSON.parse(readFileSync(await (await pending).path(), 'utf8'))
  assert.equal(result.entry, 'src/trips.ts')
  assert.equal(result.metrics.growth, 604)
  assert.equal(result.passed, true)
  await page.click('#import')
  await page.setInputFiles('#left', 'examples/before.json')
  const upload = (payload) =>
    page.setInputFiles('#right', {
      name: 'candidate.json',
      mimeType: 'application/json',
      buffer: Buffer.from(payload),
    })
  await upload('{broken')
  await page.click('#analyze')
  await page.waitForSelector('#error:not(:empty)')
  assert.equal(await text('#status'), '全部通过')
  await page.setInputFiles('#right', 'examples/after.json')
  await page.click('#analyze')
  await page.waitForSelector('#upload', { state: 'hidden' })
  assert.equal(await text('#status'), '未设置')
  assert.match(await text('#metrics'), /9,945/)
  await page.fill('#search', 'missing.js')
  assert.equal(await page.locator('#rows tr').count(), 0)
  await page.click('#import')
  await page.setInputFiles('#left', 'examples/before.json')
  const sample = JSON.parse(readFileSync('examples/after.json', 'utf8'))
  const needle = '<svg onload=alert(1)>.ts'
  sample.outputs['dist/guide.js'].inputs[needle] = { bytesInOutput: 1 }
  sample.outputs['dist/guide.js'].imports.push({ path: 'gone.js', kind: 'import-statement' })
  await upload(JSON.stringify(sample))
  await page.click('#analyze')
  await page.waitForSelector('#upload', { state: 'hidden' })
  assert.ok(await page.isVisible('#notice'))
  assert.match(await text('#rows'), /onload=alert/)
  assert.equal(await page.locator('#rows svg').count(), 0)
  await page.fill('#cap-growth', '5000')
  assert.equal(await text('#status'), '待核对')
  await page.click('#reset')
  for (const width of [1360, 1110, 958, 900, 730, 600, 390, 340]) {
    await page.setViewportSize({ width, height: 900 })
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      'overflow at ' + width,
    )
    await page.screenshot({ path: 'artifacts/view-' + width + '.png', fullPage: true })
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log('Offline browser passed: 8 viewports, imports, controls, navigation, export')
} finally {
  await browser.close()
}
