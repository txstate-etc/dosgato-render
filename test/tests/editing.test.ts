import { expect, test, type Page } from '@playwright/test'
import { aboutQuoteV1, aboutQuoteV2, adminBase, authHeaders, extractResourceVersion, token } from './common.js'

// Preview, compare and edit renders, plus the static resource and proxy routes.

test('serves anonymous public previews without edit bars', async ({ request }) => {
  const resp = await request.get('/.preview/public/site1/about.html')
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  expect(html).toContain(aboutQuoteV2)
  expect(html).not.toContain('dg-edit-bar')
  // public previews are anonymous duplicates of live pages; keep them out of search indexes
  expect(resp.headers()['x-robots-tag']).toBe('noindex')
})

test('does not send X-Robots-Tag on live pages', async ({ request }) => {
  const resp = await request.get('/about.html')
  expect(resp.status()).toBe(200)
  expect(resp.headers()['x-robots-tag']).toBeUndefined()
})

test('redirects unauthenticated preview requests to the admin preview launcher', async ({ request }) => {
  const resp = await request.get('/.preview/latest/site1/about.html', { maxRedirects: 0 })
  expect(resp.status()).toBe(302)
  expect(resp.headers().location).toContain(`${adminBase}/preview?url=`)
})

test('previews specific page versions when authenticated', async ({ request }) => {
  const v1 = await request.get('/.preview/1/site1/about.html', { headers: authHeaders })
  expect(v1.status()).toBe(200)
  expect(await v1.text()).toContain(aboutQuoteV1)

  const v2 = await request.get('/.preview/2/site1/about.html', { headers: authHeaders })
  expect(v2.status()).toBe(200)
  expect(await v2.text()).toContain(aboutQuoteV2)
})

test('rejects unauthenticated edit requests', async ({ request }) => {
  const resp = await request.get('/.edit/site1/about.html')
  expect(resp.status()).toBe(401)
})

test('exchanges a token query param for a cookie and redirects', async ({ request }) => {
  const resp = await request.get(`/.edit/site1/about.html?token=${token}`, { maxRedirects: 0 })
  expect(resp.status()).toBe(302)
  expect(resp.headers().location).not.toContain('token=')
  expect(resp.headers()['set-cookie']).toContain('dg_token=')
})

test('renders edit mode with edit bars, inherit bars and the editing includes', async ({ request }) => {
  const resp = await request.get('/.edit/site1/about.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  // the page's own quote component is editable
  expect(html).toContain('<dg-edit-bar')
  expect(html).toContain('<dg-new-bar')
  // components inherited from the root page get inherit bars instead
  expect(html).toContain('<dg-inherit-bar')
  // editing support assets are linked
  expect(html).toContain('/edit.js')
  expect(html).toContain('/edit.css')
  expect(html).toContain('window.dgEditingBlocks')
})

test('serves registered css, js and file resources with immutable caching', async ({ request }) => {
  const page = await request.get('/.edit/site1/about.html', { headers: authHeaders })
  const html = await page.text()
  const version = extractResourceVersion(html)

  const css = await request.get(`/.resources/${version}/blanktemplate.css`)
  expect(css.status()).toBe(200)
  expect(css.headers()['content-type']).toContain('text/css')
  expect(css.headers()['cache-control']).toContain('immutable')
  // css blocks are served minified
  expect(await css.text()).toContain('main,aside{padding:1em}')

  // keyp1 only includes this js block in edit mode
  const js = await request.get(`/.resources/${version}/blanktemplate_admin.js`)
  expect(js.status()).toBe(200)
  expect(js.headers()['content-type']).toContain('javascript')
  expect(await js.text()).toContain('pagebar')

  // the quote template registers woff2 font files, referenced by its css as url(roboto400)
  const font = await request.get(`/.resources/${version}/roboto400`)
  expect(font.status()).toBe(200)
  expect((await font.body()).length).toBeGreaterThan(1000)
})

test('compiles sass css blocks with scss includes', async ({ request }) => {
  const page = await request.get('/')
  const html = await page.text()
  const version = extractResourceVersion(html)

  // richtext's block is authored in sass using the sr-only and center includes
  const css = await request.get(`/.resources/${version}/richtext.css`)
  expect(css.status()).toBe(200)
  const body = await css.text()
  expect(body).toContain('.dg-rich-text')
  // @include sr.sr-only() expanded
  expect(body).toContain('.sr-only')
  expect(body).toContain('clip')
})

test('serves the editing js, css and spinner', async ({ request }) => {
  const page = await request.get('/.edit/site1/about.html', { headers: authHeaders })
  const version = extractResourceVersion(await page.text())

  const js = await request.get(`/.editing/${version}/edit.js`)
  expect(js.status()).toBe(200)
  expect(js.headers()['content-type']).toContain('javascript')

  const css = await request.get(`/.editing/${version}/edit.css`)
  expect(css.status()).toBe(200)
  expect(css.headers()['content-type']).toContain('text/css')

  const spinner = await request.get(`/.editing/${version}/spinner.html`)
  expect(spinner.status()).toBe(200)
  expect(spinner.headers()['content-type']).toContain('text/html')
})

test('renders a diff of two page versions', async ({ request }) => {
  const resp = await request.get('/.compare/1/2/site1/about.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  // htmldiff marks removed and inserted text and the route injects diff styling
  expect(html).toContain('<del')
  expect(html).toContain('<ins')
  expect(html).toContain('lightgreen')
})

test('proxies asset downloads to the api with translated auth', async ({ request }) => {
  const resp = await request.get('/.asset/a2/report.pdf', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  expect(resp.headers()['content-type']).toContain('application/pdf')
  expect(await resp.text()).toBe('MOCKBYTES:a2')
})

test('proxies page downloads to the api', async ({ request }) => {
  const resp = await request.get('/.page/site1/about?published=1', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const body = await resp.json()
  expect(body.ok).toBe(true)
  expect(body.path).toBe('/pages/site1/about')
  expect(body.query.published).toBe('1')
})

test('responds to the token check route', async ({ request }) => {
  const resp = await request.get('/.token')
  expect(resp.status()).toBe(200)
  expect(await resp.text()).toBe('OK')
})

// Customize bars: keyp1 renders its links area with defaultContent and max: 1; keyp3 renders
// main with defaultContent and no max.

const linksDefault = '<ul class="default-links"><li><a href="#">Default Link</a></li></ul>'
const mainDefault = '<p class="default-main">This page has no content yet.</p>'

test('renders a customize bar and default content in an empty max 1 area', async ({ request }) => {
  const resp = await request.get('/.edit/site1/about.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  const bar = /<dg-customize-bar[^>]*>/.exec(html)?.[0]
  expect(bar).toBeDefined()
  expect(bar).toContain('data-path="areas.links"')
  expect(bar).toContain('label="Customize links"')
  expect(bar).not.toContain(' customized')
  expect(html).toContain(linksDefault)
  // the customize bar replaces the new bar
  expect(html).not.toMatch(/<dg-new-bar[^>]*data-path="areas\.links"/)
  expect(html).not.toMatch(/<dg-area-full[^>]*data-path="areas\.links"/)
})

test('renders a customized customize bar in place of the component edit bar', async ({ request }) => {
  const resp = await request.get('/.edit/site1/customized.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  const bar = /<dg-customize-bar[^>]*>/.exec(html)?.[0]
  expect(bar).toBeDefined()
  expect(bar).toContain('data-path="areas.links.0"')
  expect(bar).toContain(' customized')
  // the label names the component type that replaced the default
  expect(bar).toContain('label="Customize links: Link"')
  expect(bar).not.toContain('hide-edit')
  // the customizing component's output follows the bar, and the default is gone
  expect(html).toContain('class="dg-link">Custom Link</a>')
  expect(html).not.toContain(linksDefault)
  expect(html).not.toMatch(/<dg-edit-bar[^>]*data-path="areas\.links\.0"/)
  expect(html).not.toMatch(/<dg-new-bar[^>]*data-path="areas\.links"/)
  expect(html).not.toContain('Maximum Reached')
  // the area-full marker still blocks drops and pastes into the area
  expect(html).toMatch(/<dg-area-full[^>]*data-path="areas\.links"/)
})

test('renders default content alongside the new bar when the area has no max', async ({ request }) => {
  const resp = await request.get('/.edit/site1/empty.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  expect(html).toContain(mainDefault)
  expect(html).toMatch(/<dg-new-bar[^>]*data-path="areas\.main"/)
  expect(html).not.toContain('<dg-customize-bar')
})

test('does not render default content when the area has components', async ({ request }) => {
  const resp = await request.get('/.edit/site1/components.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  expect(html).toContain('Panel Title')
  expect(html).not.toContain(mainDefault)
  expect(html).toMatch(/<dg-new-bar[^>]*data-path="areas\.main"/)
})

test('shows default content without bars in public previews', async ({ request }) => {
  const resp = await request.get('/.preview/public/site1/about.html')
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  expect(html).toContain(linksDefault)
  expect(html).not.toContain('dg-customize-bar')
  expect(html).not.toContain('dg-new-bar')
  expect(html).not.toContain('dg-area-full')
})

test('swaps the own edit bar of a renderIncludesEditBar component for a customize bar in place', async ({ request }) => {
  const resp = await request.get('/.edit/site1/ownbar.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  // the component's bar stays inside its own markup, now as a customized customize bar
  expect(html).toMatch(/<div class="dg-ownbar-header"><dg-customize-bar[^>]*data-path="areas\.links\.0"[^>]* customized/)
  expect(html.match(/<dg-customize-bar/g)).toHaveLength(1)
  expect(html).toMatch(/<dg-customize-bar[^>]*label="Customize links: Own Bar"/)
  expect(html).not.toMatch(/<dg-edit-bar[^>]*data-path="areas\.links\.0"/)
  expect(html).toContain('Own Bar Link')
  expect(html).not.toContain('class="default-links"')
  expect(html).toMatch(/<dg-area-full[^>]*data-path="areas\.links"/)
  // outside customize mode the same component keeps its normal edit bar
  expect(html).toMatch(/<div class="dg-ownbar-header"><dg-edit-bar[^>]*data-path="areas\.main\.0"/)
})

// Generate customize bars: keyp5 renders its section area with defaultContent, max: 1 and
// customizeBarOpts: { generate: true } because the default represents a component with areas.

// The default is the exact markup a gensection renders from its own defaults (see
// test/components/gensection.ts), so generating the section changes nothing but the bars.
const generatedDefault = '<div class="dg-rich-text dg-gensection-default"><p>Default section content, editable in a rich text sub-component.</p></div>'
const sectionTitleDefault = '<h2 class="dg-gensection-title">Default Section Title</h2>'
const sectionDefault = `<section class="dg-gensection">${sectionTitleDefault}<div class="dg-gensection-body">${generatedDefault}</div></section>`

test('renders the generate attribute on the customize bar of an empty opted-in area', async ({ request }) => {
  const resp = await request.get('/.edit/site1/section.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  // the section area's bar is the only one: the default's inner content is plain HTML
  expect(html.match(/<dg-customize-bar/g)).toHaveLength(1)
  expect(html.match(/<dg-customize-bar[^>]* generate>/g)).toHaveLength(1)
  const bar = /<dg-customize-bar[^>]*data-path="areas\.section"[^>]*>/.exec(html)?.[0]
  expect(bar).toContain('data-path="areas.section"')
  expect(bar).toMatch(/ generate>$/)
  expect(bar).not.toContain(' customized')
  expect(html).toContain(sectionDefault)
})

test('does not render the generate attribute once the opted-in area is customized', async ({ request }) => {
  const resp = await request.get('/.edit/site1/sectioncustom.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  expect(html.match(/<dg-customize-bar/g)).toHaveLength(1)
  expect(html).not.toMatch(/<dg-customize-bar[^>]* generate>/)
  const bar = /<dg-customize-bar[^>]*data-path="areas\.section[".][^>]*>/.exec(html)?.[0]
  expect(bar).toContain('data-path="areas.section.0"')
  expect(bar).toContain(' customized')
  expect(bar).not.toContain('generate')
  expect(html).toContain('Custom Section')
  expect(html).not.toContain(sectionDefault)
})

test('leaves ordinary customize bars without the generate attribute', async ({ request }) => {
  const empty = await (await request.get('/.edit/site1/about.html', { headers: authHeaders })).text()
  // byte for byte what was emitted before the generate option existed
  expect(empty).toContain('<dg-customize-bar class="" data-path="areas.links" label="Customize links"></dg-customize-bar>')
  const customized = await (await request.get('/.edit/site1/customized.html', { headers: authHeaders })).text()
  expect(customized).toContain('<dg-customize-bar class="" data-path="areas.links.0" label="Customize links: Link" customized></dg-customize-bar>')
  expect(empty + customized).not.toContain(' generate')
})

test('does not render generate customize bars outside edit mode', async ({ request }) => {
  const resp = await request.get('/.preview/public/site1/section.html')
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  expect(html).toContain(sectionDefault)
  expect(html).not.toContain('dg-customize-bar')
})

// The remaining tests load the edit render in a browser to exercise src/static/editing.js.
// Outside the admin's iframe window.top is the page itself, so the messages the bars post
// to the admin can be recorded with a message listener.

async function openEditPage (page: Page, path: string) {
  await page.setExtraHTTPHeaders(authHeaders)
  await page.addInitScript(() => {
    const w = window as any
    w.dgMessages = []
    window.addEventListener('message', e => { if (typeof e.data?.action === 'string') w.dgMessages.push(e.data) })
  })
  await page.goto(path)
  await page.waitForFunction(() => window.customElements.get('dg-customize-bar') != null)
}

async function messages (page: Page, action: string) {
  return await page.evaluate(action => (window as any).dgMessages.filter((m: any) => m.action === action), action)
}

test('generate customize bar shows the add icon and flags its select and create messages', async ({ page }) => {
  await openEditPage(page, '/.edit/site1/section.html')
  await expect(page.locator('dg-customize-bar[generate]')).toHaveCount(1)
  const sectionBar = page.locator('dg-customize-bar[generate][data-path="areas.section"]')
  const button = sectionBar.locator('button')
  await expect(button).toHaveCount(1)
  await expect(button.locator('.dg-customize-bar-label')).toHaveText(/^Customize /)
  await expect(button.locator('svg')).toHaveCount(1)
  await expect(button.locator('svg title')).toHaveText('Add')

  // focusing the bar selects it
  await button.focus()
  await expect.poll(async () => await messages(page, 'select')).toEqual([
    { action: 'select', path: 'areas.section', label: await sectionBar.getAttribute('label'), maxreached: false, mayDelete: false, mayEdit: true, customize: true, customized: false, generate: true }
  ])

  // keyboard activation and clicks both go through create()
  await page.keyboard.press('Enter')
  await expect.poll(async () => await messages(page, 'create')).toEqual([
    { action: 'create', path: 'areas.section', disableAddToTop: false, generate: true }
  ])
  await button.click()
  await expect.poll(async () => await messages(page, 'create')).toHaveLength(2)
  expect((await messages(page, 'create'))[1]).toEqual({ action: 'create', path: 'areas.section', disableAddToTop: false, generate: true })
})

test('ordinary customize bar keeps the edit icon and its messages are unchanged', async ({ page }) => {
  await openEditPage(page, '/.edit/site1/about.html')
  const button = page.locator('dg-customize-bar button')
  await expect(button).toHaveCount(1)
  await expect(button.locator('svg title')).toHaveText('Edit')

  await button.focus()
  await expect.poll(async () => await messages(page, 'select')).toEqual([
    { action: 'select', path: 'areas.links', label: 'Customize links', maxreached: false, mayDelete: false, mayEdit: true, customize: true, customized: false }
  ])
  await page.keyboard.press('Enter')
  await expect.poll(async () => await messages(page, 'create')).toEqual([
    { action: 'create', path: 'areas.links', disableAddToTop: false }
  ])
})

test('customized bar in an opted-in area is not a generate bar', async ({ page }) => {
  await openEditPage(page, '/.edit/site1/sectioncustom.html')
  const bar = page.locator('dg-customize-bar[data-path="areas.section.0"]')
  await expect(bar).toHaveCount(1)
  await expect(bar.locator('.dg-edit-bar-buttons button')).toHaveCount(2)
  await bar.locator('.dg-edit-bar-buttons button').first().focus()
  await expect.poll(async () => await messages(page, 'select')).toHaveLength(1)
  const [select] = await messages(page, 'select')
  expect(select).toMatchObject({ path: 'areas.section.0', customize: true, customized: true })
  expect(select).not.toHaveProperty('generate')
})

// Once the admin generates the component, keyp5's section holds a gensection that has only
// { templateKey, id } for data, so it prints its default title. Its inner content area has the
// same defaultContent and max: 1 without the generate option, so the page looks the same as
// before but the inner default becomes customizable with an ordinary bar.

test('renders a generated section with a customized bar and an ordinary customize bar on its inner area', async ({ request }) => {
  const resp = await request.get('/.edit/site1/sectiongenerated.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  // same title and inner default as before it was generated
  expect(html).toContain(`<section class="dg-gensection">${sectionTitleDefault}<div class="dg-gensection-body">`)

  // the section area's bar now targets the component and is no longer a generate bar
  const outer = /<dg-customize-bar[^>]*data-path="areas\.section\.0"[^>]*>/.exec(html)?.[0]
  expect(outer).toContain(' customized')
  expect(outer).not.toContain('generate')

  // the inner area renders its default with an ordinary, uncustomized bar
  const inner = /<dg-customize-bar[^>]*data-path="areas\.section\.0\.areas\.content"[^>]*>/.exec(html)?.[0]
  expect(inner).toBeDefined()
  expect(inner).not.toContain('customized')
  expect(inner).not.toContain('generate')
  expect(html).toContain(generatedDefault)
  expect(html.indexOf(outer!)).toBeLessThan(html.indexOf(inner!))

  expect(html.match(/<dg-customize-bar/g)).toHaveLength(2)
  expect(html).not.toMatch(/<dg-customize-bar[^>]* generate>/)

  // and outside edit mode it is identical to the page's default content
  const preview = await (await request.get('/.preview/public/site1/sectiongenerated.html')).text()
  expect(preview).toContain(sectionDefault)
  expect(preview).not.toContain('dg-customize-bar')
})

test('inner customize bar of a generated section opens the chooser like any ordinary customize bar', async ({ page }) => {
  await openEditPage(page, '/.edit/site1/sectiongenerated.html')
  const button = page.locator('dg-customize-bar[data-path="areas.section.0.areas.content"] button')
  await expect(button).toHaveCount(1)
  await expect(button.locator('svg title')).toHaveText('Edit')
  await button.click()
  await expect.poll(async () => await messages(page, 'create')).toEqual([
    { action: 'create', path: 'areas.section.0.areas.content', disableAddToTop: false }
  ])
})

// Once the editor gives the section a title and customizes its inner area, both replace the defaults.

test('renders the custom title and custom inner content of a customized generated section', async ({ request }) => {
  const resp = await request.get('/.edit/site1/sectionedited.html', { headers: authHeaders })
  expect(resp.status()).toBe(200)
  const html = await resp.text()
  expect(html).toContain('<h2 class="dg-gensection-title">My &amp; Custom Section</h2>')
  expect(html).toContain('<p>My custom section text.</p>')
  expect(html).not.toContain(sectionTitleDefault)
  expect(html).not.toContain(generatedDefault)

  // both bars are now customized bars targeting the components
  expect(html.match(/<dg-customize-bar/g)).toHaveLength(2)
  expect(html.match(/<dg-customize-bar[^>]* customized>/g)).toHaveLength(2)
  expect(html).toMatch(/<dg-customize-bar[^>]*data-path="areas\.section\.0"[^>]* customized>/)
  expect(html).toMatch(/<dg-customize-bar[^>]*data-path="areas\.section\.0\.areas\.content\.0"[^>]* customized>/)

  const preview = await (await request.get('/.preview/public/site1/sectionedited.html')).text()
  expect(preview).toContain('<h2 class="dg-gensection-title">My &amp; Custom Section</h2>')
  expect(preview).toContain('<p>My custom section text.</p>')
  expect(preview).not.toContain(generatedDefault)
  expect(preview).not.toContain('dg-customize-bar')
})
