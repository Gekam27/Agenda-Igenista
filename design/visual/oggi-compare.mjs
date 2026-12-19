import { readFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'

// Tavole a scala 1:1, create dai PNG già acquisiti. Nessuna risorsa remota.
export async function makeBoards(browser, root, devices) {
  const page = await browser.newPage()
  const labels = { alba: 'Alba', a: 'A · Nordic Editorial', b: 'B · Nordic Precision', c: 'C · Nordic Clinical' }
  await mkdir(root + '/confronto', { recursive: true })
  for (const [device, width, height] of devices)
    for (const theme of ['light', 'dark']) {
      const file = device + '-' + theme + '.png'
      const hasAlba = existsSync(root + '/alba/' + file)
      const images = {}
      for (const key of hasAlba ? ['alba', 'a', 'b', 'c'] : ['a', 'b', 'c']) {
        const png = await readFile(root + '/' + key + '/' + file)
        images[key] =
          '<section><header>' +
          labels[key] +
          '<small>' +
          width +
          ' × ' +
          height +
          '</small></header><img src="data:image/png;base64,' +
          png.toString('base64') +
          '"></section>'
      }
      const colors =
        theme === 'light' ? 'background:#e5e8e4;color:#1c2928' : 'background:#0b1111;color:#edf1ea'
      for (const group of hasAlba ? ['ab', 'alba', 'abc'] : ['ab', 'abc']) {
        const keys = group === 'abc' ? ['a', 'b', 'c'] : group === 'alba' ? ['alba', 'a', 'b'] : ['a', 'b']
        await page.setViewportSize({ width: keys.length * (width + 24) + 24, height: height + 88 })
        await page.setContent(
          '<style>body{display:flex;gap:24px;margin:0 24px;font:600 18px system-ui;' +
            colors +
            '}header{height:64px;display:flex;align-items:center;justify-content:space-between}small{font:14px system-ui}img{display:block}</style>' +
            keys.map((k) => images[k]).join(''),
        )
        const correct = await page.evaluate(
          async ([w, h]) => {
            const imgs = Array.from(document.images)
            await Promise.all(imgs.map((img) => img.decode()))
            return imgs.every((img) => img.naturalWidth === w && img.naturalHeight === h)
          },
          [width, height],
        )
        assert.ok(correct, file)
        await page.screenshot({ path: root + '/confronto/' + (group === 'ab' ? '' : group + '-') + file })
      }
    }
  await page.close()
}
