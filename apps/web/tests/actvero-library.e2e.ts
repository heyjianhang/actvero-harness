/** Real ACTVERO seats with a recorded present turn and local website/image fixtures. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium, type Browser } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, seedSession, watchConsole } from './scaffold.ts'
import { newEnglishPage, writeComposerDraft, ZH_BROWSER_LOCALE } from './support.ts'

it('finds delivered files, saves personal marks, previews the source and continues its conversation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'actvero-library-'))
  let scaffold: Awaited<ReturnType<typeof launchWebScaffold>> | undefined
  let browser: Browser | undefined
  try {
    const overlay = join(root, 'library.patch.yml')
    await writeFile(overlay, '- id: actvero-capability-ui\n  disabled: false\n')
    scaffold = await launchWebScaffold({ extraOverlayPath: overlay, developerTools: true })
    const cwd = scaffold.workspaceCwd
    const seed = await readFile(new URL('../../../snapshots/web/present/session.v3.jsonl', import.meta.url), 'utf8')
    await writeFile(join(cwd, 'report.txt'), 'CURRENT_LIBRARY_TEXT')
    await writeFile(join(cwd, '说明.txt'), 'Second document')
    await writeFile(join(cwd, '销售订单.csv'), '订单号,客户,商品名称,金额\nORD-2026-001,乙工作室,无线鼠标,128\nORD-2026-002,甲公司,机械键盘,289\n')
    await writeFile(join(cwd, 'orders.html'), '<h1>Sales orders</h1><p>Monthly totals</p><script>parent.postMessage("library-site-script", "*")</script>')
    await writeFile(join(cwd, 'workflow.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="90"><rect width="160" height="80" fill="teal" /></svg>')
    const uploaded = await scaffold.ctx.attachments.saveFile({ name: 'Budget.xlsx', data: Buffer.from('test upload') })
    const photo = await scaffold.ctx.attachments.saveImage({
      data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC', 'base64'),
      mediaType: 'image/png', name: 'Blue.png',
    })
    const recording = seed.split('\n').map((line) => {
      if (line.includes('"type":"user/message"')) {
        const message = JSON.parse(line) as { data: { content: unknown[] } }
        message.data.content.push({ type: 'file', attachment: uploaded }, { type: 'image', attachment: photo })
        return JSON.stringify(message)
      }
      if (!line.includes('"type":"deliverables/presented"')) return line
      const event = JSON.parse(line) as { data: { files: { path: string }[] } }
      event.data.files.push({ path: 'orders.html' }, { path: 'workflow.svg' }, { path: '销售订单.csv' })
      return JSON.stringify(event)
    }).join('\n')
    await seedSession(scaffold, recording, 'actvero-library-delivery')
    browser = await chromium.launch()
    const page = await newEnglishPage(browser, 815)
    page.setDefaultTimeout(12_000)
    const log = watchConsole(page)
    await page.setViewportSize({ width: 1180, height: 815 })
    await page.goto(scaffold.authenticatedUrl)
    const launch = page.locator('[data-navigation-column] nav').getByRole('button', { name: 'Library', exact: true })
    const library = page.getByRole('region', { name: 'Library', exact: true })
    const button = (name: string) => library.getByRole('button', { name, exact: true })
    const menu = async (name: string) => page.getByRole('menuitem', { name, exact: true }).click()
    await launch.click()
    await button('report.txt').waitFor()
    expect(await library.locator('[data-kind] button[title]').evaluateAll(nodes => nodes.map(node => node.getAttribute('title')))).toMatchInlineSnapshot(`
      [
        "report.txt",
        "说明.txt",
        "orders.html",
        "workflow.svg",
        "销售订单.csv",
        "Budget.xlsx",
        "Blue.png",
      ]
    `)
    const search = library.getByRole('searchbox')
    await search.fill('uploaded by me')
    await button('Budget.xlsx').waitFor()
    await search.fill('delivered note')
    await expect.poll(() => library.locator('[data-kind]').count()).toBe(1)
    await search.fill('')
    await button('Documents').click()
    await expect.poll(() => library.locator('[data-kind]').count()).toBe(4)
    await button('report.txt').hover()
    await expect.poll(() => button('More actions · report').evaluate((element) => {
      let node: Element | null = element
      while (node && !node.hasAttribute('data-kind')) {
        if (getComputedStyle(node).opacity === '0') return false
        node = node.parentElement
      }
      return true
    })).toBe(true)
    await button('More actions · report').click()
    await menu('Add to favorites')
    await button('Favorites').click()
    await expect.poll(() => library.locator('[data-kind]').count()).toBe(1)
    await page.reload()
    await launch.click()
    await button('Favorites').click()
    await button('report.txt').hover()
    await button('More actions · report').click()
    await menu('Move to trash')
    await library.getByText('No favorites yet').waitFor()
    await button('Trash').click()
    await button('report.txt').hover()
    await button('More actions · report').click()
    await menu('Restore')
    expect(await readFile(join(cwd, 'report.txt'), 'utf8')).toBe('CURRENT_LIBRARY_TEXT')
    await button('All').click()
    await button('Images').click()
    await expect.poll(() => library.locator('img').evaluateAll(images => images.map(img => (img as HTMLImageElement).naturalWidth))).toEqual([180, 1])
    await button('Blue.png').click()
    const fullImage = page.getByRole('dialog', { name: 'Blue.png' }).getByRole('img')
    await expect.poll(() => fullImage.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(1)
    await page.keyboard.press('Escape')
    await button('Sites').click()
    await library.getByText('Sales orders', { exact: true }).waitFor()
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(() => document.body.hasAttribute('data-ds-dark-theme'))
    await button('List view').click()
    await button('orders.html').hover()
    await button('More actions · orders').focus()
    await page.keyboard.press('Enter')
    await page.getByRole('menuitem', { name: 'Open preview' }).waitFor()
    await page.keyboard.press('Escape')
    await button('orders.html').click()
    await page.frameLocator('[data-html-preview]').getByRole('heading', { name: 'Sales orders' }).waitFor()
    const back = page.locator('[data-document-page]').getByRole('button', { name: 'Back', exact: true })
    expect(await library.isVisible()).toBe(false)
    expect(await page.locator('[data-sidebar-right-open]:visible').count()).toBe(0)
    await back.click()
    expect(await button('Sites').getAttribute('aria-current')).toBe('page')
    await library.getByText('Recently opened').waitFor()
    await page.setViewportSize({ width: 620, height: 720 })
    await button('Documents').click()
    expect(await library.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await button('report.txt').click()
    await page.getByRole('region', { name: 'report.txt' }).getByText('CURRENT_LIBRARY_TEXT', { exact: true }).first().waitFor()
    await back.click()
    await button('销售订单.csv').waitFor()
    await page.setViewportSize({ width: 1180, height: 815 })
    const columns = await library.locator('[data-kind]').first().evaluate((row) => {
      const header = row.parentElement?.previousElementSibling
      const label = row.querySelector('time')
      if (!header?.lastElementChild || !label) throw new Error('Missing list columns')
      return Math.abs(header.lastElementChild.getBoundingClientRect().left - label.getBoundingClientRect().left)
    })
    expect(columns).toBeLessThan(1)
    await search.fill('销售订单')
    await button('销售订单.csv').hover()
    await button('More actions · 销售订单').click()
    await menu('Open preview')
    const excel = page.locator('[data-excel-preview]')
    await expect.poll(() => excel.locator('.fortune-fx-input').innerText()).toBe('订单号')
    expect(await page.locator('[data-sidebar-right-open]:visible').count()).toBe(0)
    expect(await library.isVisible()).toBe(false)
    await back.click()
    expect(await search.inputValue()).toBe('销售订单')
    expect(await button('Documents').getAttribute('aria-current')).toBe('page')
    expect(await page.locator('[data-composer-input]:visible').count()).toBe(0)
    await search.fill('')
    await button('report.txt').click()
    await page.getByText('CURRENT_LIBRARY_TEXT', { exact: true }).first().waitFor()
    await page.locator('[data-window-history] button').first().click()
    await button('report.txt').hover()
    await button('More actions · report').click()
    await menu('View conversation')
    const composer = page.locator('[data-composer-input]').first()
    await writeComposerDraft(page, composer, 'Keep this draft')
    await launch.click()
    await button('Documents').click()
    await button('report.txt').hover()
    await button('More actions · report').click()
    await menu('Ask AI')
    await expect.poll(() => composer.textContent()).toContain('report.txt')
    expect(await composer.textContent()).toContain('Keep this draft')
    const zh = await browser.newPage({ viewport: { width: 1070, height: 720 }, locale: ZH_BROWSER_LOCALE })
    zh.setDefaultTimeout(8000)
    await zh.goto(scaffold.authenticatedUrl)
    await zh.locator('[data-navigation-column] nav').getByRole('button', { name: '资料库', exact: true }).click()
    const personal = zh.getByRole('region', { name: '资料库', exact: true })
    await personal.getByText('我上传的').first().waitFor()
    await personal.getByRole('button', { name: '销售订单.csv', exact: true }).click()
    await zh.locator('[data-excel-preview] canvas').first().waitFor()
    expect(await personal.isVisible()).toBe(false)
    const header = zh.locator('[data-document-page]')
    const returnArrow = header.getByRole('button', { name: '返回', exact: true })
    expect(await returnArrow.textContent()).toBe('')
    expect(await returnArrow.locator('svg').isVisible()).toBe(true)
    expect(await header.locator('[data-textpreview-tool="reload"]').count()).toBe(0)
    const fileIcon = header.getByRole('button', { name: '打开方式' })
    const title = header.getByText('销售订单', { exact: true })
    const iconBox = await fileIcon.locator('svg').boundingBox()
    const titleBox = await title.boundingBox()
    expect(iconBox && titleBox && iconBox.x + iconBox.width < titleBox.x).toBe(true)
    expect(await header.getByText('表格', { exact: true }).count()).toBe(0)
    await fileIcon.click()
    await zh.getByRole('menuitem', { name: '纯文本', exact: true }).click()
    await zh.getByText('订单号,客户,商品名称,金额', { exact: true }).first().waitFor()
    expect(await zh.locator('[data-sidebar-right-open]:visible').count()).toBe(0)
    await returnArrow.click()
    await zh.setViewportSize({ width: 390, height: 780 })
    expect(await personal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await personal.getByRole('button', { name: '销售订单.csv', exact: true }).click()
    await zh.locator('[data-excel-preview] canvas').first().waitFor()
    expect(await header.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await returnArrow.press('Enter')
    await personal.getByRole('button', { name: '销售订单.csv', exact: true }).waitFor()
    await zh.close()
    expect(log.pageErrors).toEqual([])
  } finally {
    try { await browser?.close() } finally {
      try { await scaffold?.close() } finally { await rm(root, { recursive: true, force: true }) }
    }
  }
}, 145_000)
