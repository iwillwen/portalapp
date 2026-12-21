const { chromium, webkit } = require('playwright')
const assert = require('node:assert/strict')
const engine = process.env.WEBKIT ? webkit : chromium
const url = process.argv[2] || 'http://127.0.0.1:18831/'
;(async () => {
  const browser = await engine.launch({ executablePath: process.env.QD_BROWSER })
  try {
    const host = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1024, height: 760 } })
    const phone = await browser.newPage({ locale: 'zh-CN', isMobile: true, hasTouch: true, viewport: { width: 375, height: 760 }, colorScheme: 'dark' })
    const errors = []
    for (const p of [host, phone]) {
      p.setDefaultTimeout(10000)
      p.on('dialog', d => { errors.push(d.type()); void d.dismiss() })
      p.on('pageerror', e => errors.push(e.name))
      await p.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw Error('denied') } } }))
    }
    await Promise.all([host.goto(url), phone.goto(url)])
    await host.click('#copyInvite').catch(async e => { console.log(await host.locator('#time').textContent(), errors);throw e })
    const field = host.locator('.portal-modal textarea')
    await field.waitFor()
    assert.ok(await field.evaluate(el => el.value.startsWith(location.origin) && el.selectionStart === 0 && el.selectionEnd === el.value.length))
    await host.keyboard.press('Escape')
    await field.waitFor({ state: 'hidden' })
    await phone.fill('#target', await host.textContent('#code'))
    await phone.click('#submit')
    await host.click('#accept')
    await phone.waitForSelector('#ready:visible')
    for (const p of [host, phone]) {
      await p.focus('#end')
      await p.keyboard.press('Enter')
      await p.waitForSelector('#disconnect-cancel:focus')
      const modal = p.getByRole('alertdialog')
      assert.ok(await modal.isVisible())
      assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
      if (process.env.QD_PREVIEW) await p.screenshot({ animations: 'disabled', path: 'build/modal-' + (p === host ? 'wide' : 'phone') + '.png' })
      await p.keyboard.press('Escape')
      await modal.waitFor({ state: 'hidden' })
      assert.ok(await p.isVisible('#ready'))
      await p.waitForSelector('#end:focus')
    }
    await phone.click('#end')
    await host.click('#end')
    await host.click('#disconnect-confirm')
    await phone.waitForSelector('#idle:visible')
    assert.equal(await phone.getByRole('alertdialog').count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS', engine.name(), 'copy fallback, Escape, focus, layout and remote disconnect')
  } finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
