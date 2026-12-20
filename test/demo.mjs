import { launch } from '../scripts/chrome.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// Run each real emitted entry and its dynamic imports via offline route fulfillment.
const browser = await launch()
try {
  for (const version of ['before', 'after']) {
    const dir = 'artifacts/' + version + '/'
    const allowed = new Set([
      ...Object.keys(JSON.parse(readFileSync('examples/' + version + '.json', 'utf8')).outputs),
      'dist/guide.html',
      'dist/trips.html',
    ])
    const page = await browser.newPage({ offline: true })
    page.setDefaultTimeout(2800)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url()),
        path = url.pathname.slice(1)
      if (url.hostname !== 'offline.invalid' || !allowed.has(path)) return route.abort()
      return route.fulfill({ path: dir + path })
    })
    for (const entry of ['guide', 'trips']) {
      await page.goto('https://offline.invalid/dist/' + entry + '.html')
      const guide = entry === 'guide'
      const count = await page.locator(guide ? 'h3' : 'h2').count()
      assert.equal(count, guide ? (version === 'before' ? 64 : 72) : 4)
      const click = (label) => page.getByRole('button', { name: label, exact: true }).first().click()
      if (guide && version === 'after') {
        assert.equal(await page.locator('p').count(), 72)
        await click('沿途观测')
        await page.getByText('m 处可见').first().waitFor()
      } else await click('天气')
      await page.getByText('日出').first().waitFor()
      await click(guide ? '生成计划' : '行程')
      await page.getByText('出发 ·').first().waitFor()
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Both builds: guide, trips, forecasts and lazy modules executed offline')
} finally {
  await browser.close()
}
