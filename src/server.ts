import { createReadStream, readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { constants, brotliCompress, gzip } from 'node:zlib'
import type { APIClient, ResourceProvider, SiteInfo } from '@dosgato/templating'
import cookie from '@fastify/cookie'
import type { FastifyReply, FastifyRequest } from 'fastify'
import Server, { type FastifyTxStateOptions, HttpError } from 'fastify-txstate'
import htmldiff from 'node-htmldiff'
import { Cache, isNotBlank, rescue } from 'txstate-utils'
import { RenderingAPIClient, download } from './api.js'
import { type RegistryFile, templateRegistry } from './registry.js'
import { renderPage } from './render.js'
import { parsePath } from './util.js'
import { schemaversion } from './version.js'

function getToken (req: FastifyRequest<{ Querystring: { token?: string } }>) {
  const header = req.headers.authorization?.split(' ') ?? []
  if (header[0] === 'Bearer') return header[1]
  return req.cookies.dg_token
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- lets call sites choose their APIClient subclass without a cast
type APIClientClass = new <T extends APIClient> (published: boolean, req: FastifyRequest) => T

export interface RenderingServerOptions {
  port?: number
  templates?: any[]
  providers?: (typeof ResourceProvider)[]
  CustomAPIClient?: APIClientClass
  /**
   * The full path to a spinner HTML file that will be served at /spinner
   *
   * Remember to use new URL('./yourpath', import.meta.url).toString('utf-8')) to resolve the path
   */
  spinner?: URL
  /**
   * Opt in to serving /robots.txt. Called once per hostname (results are cached for a few
   * minutes) and should return the full robots.txt body, or undefined to respond 404.
   *
   * Not called for a hostname with no launched sites that have a published root page;
   * those always 404. Without this option, /robots.txt is always a 404, which crawlers
   * treat as allow-all.
   *
   * Regardless of this option, setting env DOSGATO_ROBOTS_DISALLOW_ALL=true serves a
   * robots.txt that disallows everything, for non-production environments.
   */
  robots?: (ctx: RobotsContext) => Promise<string | undefined>
}

export interface RobotsContext {
  /** The requested hostname, lowercased, without port. */
  hostname: string
  /** Every launched site on this hostname with a published root page, regardless of launch path. Never empty. */
  sites: SiteInfo[]
  /** An API client for anonymous, published-only queries, e.g. to fetch site settings data. */
  api: RenderingAPIClient
}

const DISALLOW_ALL = 'User-agent: *\nDisallow: /\n'

async function checkApiHealth () {
  const localApiBase = process.env.DOSGATO_LOCAL_API_BASE
  if (!localApiBase) return
  const resp = await fetch(localApiBase + '/health')
  return resp.ok ? undefined : { status: resp.status, message: await resp.text() }
}

async function proxy (resp: Response, res: FastifyReply) {
  for (const h of ['Last-Modified', 'Etag', 'Cache-Control', 'Content-Type', 'Content-Disposition', 'Content-Length', 'Location']) {
    const header = resp.headers.get(h)
    if (header) void res.header(h, header)
  }
  void res.status(resp.status)
  // stream the body through chunk by chunk instead of buffering it
  if (resp.body) return await res.send(Readable.fromWeb(resp.body as WebReadableStream))
  return await res.send()
}

async function compress (data: string) {
  const [gzipBuffer, brotliBuffer] = await Promise.all([
    new Promise<Buffer>((resolve, reject) => {
      gzip(data, (err, result) => {
        if (err) reject(err)
        else resolve(result)
      })
    }),
    new Promise<Buffer>((resolve, reject) => {
      brotliCompress(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }, (err, result) => {
        if (err) reject(err)
        else resolve(result)
      })
    })
  ])
  return { raw: data, gzip: gzipBuffer, brotli: brotliBuffer }
}

export class RenderingServer extends Server {
  private APIClient!: APIClientClass
  protected spinner?: { raw: string, gzip: Buffer, brotli: Buffer }
  protected editorJs?: { raw: string, gzip: Buffer, brotli: Buffer }
  protected editorCss?: { raw: string, gzip: Buffer, brotli: Buffer }
  protected robotsCache?: Cache<string, { body: string | undefined }, FastifyRequest>

  constructor (config?: FastifyTxStateOptions) {
    const existingCheckOrigin = config?.checkOrigin
    config ??= {}
    config.checkOrigin = (req: FastifyRequest) => {
      if (existingCheckOrigin?.(req)) return true
      if (req.routeOptions.url === '/.editing/:version/edit.js' || req.routeOptions.url === '/.edit/*') return true
      if (req.routeOptions.url === '/.resources/:version/:file') {
        return req.headers.origin === 'null'
      }
      return false
    }
    const existingCheckHealth = config?.checkHealth
    config.checkHealth = existingCheckHealth
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- checkHealth returns boolean, so `||` is intentional
      ? async () => (await existingCheckHealth()) || await checkApiHealth()
      : checkApiHealth
    super(config)

    void this.app.register(cookie)
    this.app.addHook('preHandler', async (req, res) => {
      const token: string | undefined = (req as any).query?.token
      if (token) {
        void res.setCookie('dg_token', token, { httpOnly: true, sameSite: 'strict', path: '/.edit/' })
        void res.setCookie('dg_token', token, { httpOnly: true, sameSite: 'strict', path: '/.preview/' })
        void res.setCookie('dg_token', token, { httpOnly: true, sameSite: 'strict', path: '/.compare/' })
        void res.setCookie('dg_token', token, { httpOnly: true, sameSite: 'strict', path: '/.asset/' })
        void res.setCookie('dg_token', token, { httpOnly: true, sameSite: 'strict', path: '/.page/' })
        const withoutToken = new URL(req.url, `${req.protocol}://${req.host}`)
        withoutToken.searchParams.delete('token')
        void res.redirect(withoutToken.toString(), 302)
      }
    })

    // Preview, compare and edit renders duplicate live content (or expose unlaunched sites)
    // at URLs that should never appear in search results. /.preview/public/ in particular
    // is anonymous, so its links get shared. A header instead of a robots.txt Disallow
    // so search engines drop these URLs on every host even when they find links to them,
    // while link-preview crawlers (which ignore X-Robots-Tag) can still build cards.
    this.app.addHook('onRequest', async (req, res) => {
      if (/^\/\.(preview|compare|edit)\//.test(req.routeOptions.url ?? '')) void res.header('X-Robots-Tag', 'noindex')
    })

    /**
     * Route for preview renders - no edit bars, anonymous access only when
     * :version is 'public'
     */
    this.app.get<{ Params: { '*': string, version: string }, Querystring: { token?: string } }>(
      '/.preview/:version/*',
      async (req, res) => {
        const { path, extension } = parsePath(req.params['*'])
        const published = req.params.version === 'public' ? true : undefined
        const version = published || req.params.version === 'latest' ? undefined : parseInt(req.params.version, 10)
        if (version != null && isNaN(version)) throw new HttpError(404)
        const token = getToken(req)
        if (!token && !published) return await res.redirect(`${process.env.DOSGATO_ADMIN_BASE!}/preview?url=${encodeURIComponent(`${req.protocol}://${req.host}${req.url}`)}`, 302)
        const api = new this.APIClient<RenderingAPIClient>(!!published, req)
        api.context = 'preview'
        const page = await rescue(api.getPreviewPage(token, path, schemaversion, published, version), { condition: e => e.message.includes('permitted') })
        if (!page) throw new HttpError(404)
        api.pagetreeId = page.pagetree.id
        api.siteId = page.site.id
        api.sitename = page.site.name
        return await renderPage(api, req, res, page, extension, false)
      }
    )

    /**
     * Route for a diff render that compares two versions
     */
    this.app.get<{ Params: { '*': string, fromVersion: string, toVersion: string }, Querystring: { token?: string } }>(
      '/.compare/:fromVersion/:toVersion/*',
      async (req, res) => {
        const { path, extension } = parsePath(req.params['*'])
        const token = getToken(req)
        if (!token) return await res.redirect(`${process.env.DOSGATO_ADMIN_BASE!}/preview?url=${encodeURIComponent(`${req.protocol}://${req.host}${req.url}`)}`, 302)
        const api = new this.APIClient<RenderingAPIClient>(false, req)
        api.context = 'preview'
        const fromVersionNum = parseInt(req.params.fromVersion, 10)
        const toVersionNum = parseInt(req.params.toVersion, 10)
        if (isNaN(fromVersionNum) || isNaN(toVersionNum)) throw new HttpError(404)
        const [fromPage, toPage] = await Promise.all([
          rescue(api.getPreviewPage(token, path, schemaversion, undefined, fromVersionNum), { condition: e => e.message.includes('permitted') }),
          rescue(api.getPreviewPage(token, path, schemaversion, undefined, toVersionNum), { condition: e => e.message.includes('permitted') })
        ])
        if (!fromPage || !toPage) throw new HttpError(404)
        api.pagetreeId = toPage.pagetree.id
        api.siteId = fromPage.site.id
        api.sitename = fromPage.site.name
        const [fromHTML, toHTML] = await Promise.all([
          renderPage(api, req, res, fromPage, extension, false),
          renderPage(api, req, res, toPage, extension, false)
        ])
        const ret = htmldiff(fromHTML, toHTML)
        return ret.replace(/<\/head>/, '<style>ins { background-color: lightgreen; } del { background-color: pink; }</style></head>')
      }
    )

    /**
     * Route for editing renders - has edit bars, no anonymous access
     */
    this.app.get<{ Params: { '*': string }, Querystring: { token?: string } }>(
      '/.edit/*',
      async (req, res) => {
        const token = getToken(req)
        if (!token) throw new HttpError(401)
        const { path, extension } = parsePath(req.params['*'])
        const api = new this.APIClient<RenderingAPIClient>(false, req)
        api.context = 'edit'
        const page = await api.getPreviewPage(token, path, schemaversion)
        if (!page) throw new HttpError(404)
        api.pagetreeId = page.pagetree.id
        api.siteId = page.site.id
        api.sitename = page.site.name
        return await renderPage(api, req, res, page, extension, true)
      }
    )

    /**
     * Route for fetching CSS and JS from our registered templates, anonymous OK
     */
    this.app.get<{ Params: { version: string, file: string } }>('/.resources/:version/:file', async (req, res) => {
      const [blockName, ...extensionParts] = req.params.file.split('.')
      const extension = extensionParts.join('.')
      const block = extension.includes('css')
        ? templateRegistry.cssblocks.get(blockName)
        : (
            extension.includes('js')
              ? templateRegistry.jsblocks.get(blockName)
              : templateRegistry.files.get(blockName)
          )
      if (!block) throw new HttpError(404)
      void res.header('Cache-Control', 'max-age=31536000, immutable')
      if ('css' in block && extension === 'css') {
        void res.type('text/css')
        void res.header('Content-Length', block.size)
        if (block.map?.length) void res.header('SourceMap', `/.resources/${req.params.version}/${blockName}.css.map`)
        return block.css
      } else if ('js' in block && extension === 'js') {
        void res.type('text/javascript')
        void res.header('Content-Length', block.size)
        if (block.map?.length) void res.header('SourceMap', `/.resources/${req.params.version}/${blockName}.js.map`)
        return block.js
      } else if (extension === 'css.map' && 'map' in block) {
        return block.map ?? ''
      } else if (extension === 'js.map' && 'map' in block) {
        return block.map ?? ''
      } else if (block.path) {
        const fileblock = block as RegistryFile
        const mime = fileblock.mime
        const instream = createReadStream(fileblock.path)
        void res.header('Content-Length', fileblock.size)
        void res.header('Content-Type', mime)
        return await res.send(instream)
      }
      throw new HttpError(404)
    })

    /**
     * Route for serving JS that supports the editing UI
     */
    this.app.get('/.editing/:version/edit.js', async (req, res) => {
      void res.header('Content-Type', 'application/javascript')
      void res.header('Cache-Control', 'max-age=31536000, immutable')
      if (/\bbr\b/.test(req.headers['accept-encoding'] ?? '')) {
        void res.header('Content-Encoding', 'br')
        return this.editorJs!.brotli
      }
      if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
        void res.header('Content-Encoding', 'gzip')
        return this.editorJs!.gzip
      }
      return this.editorJs!.raw
    })

    /**
     * Route for serving CSS that supports the editing UI
     */
    this.app.get('/.editing/:version/edit.css', async (req, res) => {
      void res.header('Content-Type', 'text/css')
      void res.header('Cache-Control', 'max-age=31536000, immutable')
      if (/\bbr\b/.test(req.headers['accept-encoding'] ?? '')) {
        void res.header('Content-Encoding', 'br')
        return this.editorCss!.brotli
      }
      if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
        void res.header('Content-Encoding', 'gzip')
        return this.editorCss!.gzip
      }
      return this.editorCss!.raw
    })

    /**
     * Route for serving assets with cookie authentication
     *
     * During editing and previewing, we may have images and links to assets in
     * the page that anonymous users can't see. Especially when editing sandboxes
     * or viewing archives.
     *
     * So downloading assets must be authenticated, but the API only accepts
     * bearer tokens for security reasons. This endpoint is here to translate the
     * render service's cookie into a bearer token for the API and proxy the HTTP
     * response.
     */
    this.app.get<{ Querystring: any, Params: { '*': string } }>('/.asset/*', async (req, res) => {
      const token = getToken(req)
      const query = new URLSearchParams((req.query ?? {}) as Record<string, string>)
      query.set('admin', '1')
      const resp = await download(`${process.env.DOSGATO_API_BASE!}/assets/${encodeURI(req.params['*'])}?${query.toString()}`, token, req.headers)
      return await proxy(resp, res)
    })

    this.app.get('/.editing/:version/spinner.html', async (req, res) => {
      void res.type('text/html')
      void res.header('Cache-Control', 'max-age=31536000, immutable')
      if (/\bbr\b/.test(req.headers['accept-encoding'] ?? '')) {
        void res.header('Content-Encoding', 'br')
        return this.spinner!.brotli
      }
      if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
        void res.header('Content-Encoding', 'gzip')
        return this.spinner!.gzip
      }
      return this.spinner!.raw
    })

    this.app.get<{ Querystring: any, Params: { '*': string } }>('/.page/*', async (req, res) => {
      const token = getToken(req)
      const query = new URLSearchParams((req.query ?? {}) as Record<string, string>)
      const resp = await download(`${process.env.DOSGATO_API_BASE!}/pages/${encodeURI(req.params['*'])}?${query.toString()}`, token, req.headers)
      return await proxy(resp, res)
    })

    this.app.get('/favicon.ico', async () => {
      throw new HttpError(404)
    })

    this.app.get('/robots.txt', async (req, res) => {
      const disallowAll = ['true', '1'].includes(process.env.DOSGATO_ROBOTS_DISALLOW_ALL?.toLowerCase() ?? '')
      const body = disallowAll ? DISALLOW_ALL : (await this.robotsCache?.get(req.hostname.toLocaleLowerCase(), req))?.body
      if (body == null) throw new HttpError(404)
      void res.type('text/plain; charset=utf-8')
      return body
    })

    this.app.get('/.token', async (req, res) => {
      return 'OK'
    })

    /**
     * Route to serve launched web pages to anonymous users
     */
    this.app.get<{ Params: { '*': string } }>('*', async (req, res) => {
      const { path, extension } = parsePath(req.params['*'])
      if (path && path !== '/' && !extension) return await res.redirect(`${encodeURI(path)}.html${new URL(req.url, 'http://example.com').search}`, 301)
      const api = new this.APIClient<RenderingAPIClient>(true, req)
      api.context = 'live'
      const pagePath = (path === '/.root') ? '/' : path
      const hostname = req.hostname
      let page = await api.getLaunchedPage(hostname, pagePath, schemaversion)
      let usingDefault404 = false
      if (!page) {
        const siteInfo = await api.getSiteInfoByLaunchUrl(`http://${hostname}${pagePath}`)
        if (siteInfo || !((!process.env.DOSGATO_ADMIN_REDIRECT_HOSTNAME || hostname === process.env.DOSGATO_ADMIN_REDIRECT_HOSTNAME) && (path === '' || path === '/'))) {
          void res.status(404)
          if (siteInfo) page = await api.getLaunchedPage(hostname, siteInfo.url.path + '404', schemaversion)
          if (!page && isNotBlank(process.env.DOSGATO_DEFAULT_HOSTNAME)) {
            page = await api.getLaunchedPage(process.env.DOSGATO_DEFAULT_HOSTNAME, '/404', schemaversion)
            usingDefault404 = true
          }
        } else return await res.redirect(process.env.DOSGATO_ADMIN_BASE!, 302)
      }
      if (!page) throw new HttpError(404)
      api.sitePrefix = page.site.url.prefix
      api.pagetreeId = page.pagetree.id
      api.siteId = page.site.id
      // if we don't set a sitename links will always be absolute
      // we want this if we're serving the default hostname's 404 on some other hostname
      // or else relative links will break
      if (!usingDefault404) api.sitename = page.site.name
      return await renderPage(api, req, res, page, extension, false)
    })
  }

  async start (options?: number | RenderingServerOptions) {
    const opts = typeof options === 'number' ? { port: options } : options
    this.APIClient = opts?.CustomAPIClient ?? RenderingAPIClient as APIClientClass
    const robots = opts?.robots
    if (robots) {
      this.robotsCache = new Cache(async (hostname: string, req: FastifyRequest) => {
        const api = new this.APIClient<RenderingAPIClient>(true, req)
        api.context = 'live'
        const sites = await api.getSitesByLaunchHost(hostname)
        if (!sites.length) return { body: undefined }
        return { body: await robots({ hostname, sites, api }) }
      }, { freshseconds: 300 })
    }
    for (const p of [...(opts?.providers ?? []), ...(opts?.templates ?? [])]) {
      templateRegistry.registerSass(p)
    }
    const spinnerhtml = readFileSync(opts?.spinner ?? new URL('./static/spinner.html', import.meta.url)).toString('utf-8')
    const spinnerPromise = compress(spinnerhtml)
    const editorJsPromise = compress(readFileSync(new URL('./static/editing.js', import.meta.url)).toString('utf-8'))
    const editorCssPromise = compress(readFileSync(new URL('./static/editing.css', import.meta.url)).toString('utf-8'))

    await Promise.all([
      ...(opts?.providers ?? []).map(async p => await this.addProvider(p)),
      ...(opts?.templates ?? []).map(async t => await this.addTemplate(t))
    ])

    this.spinner = await spinnerPromise
    this.editorJs = await editorJsPromise
    this.editorCss = await editorCssPromise
    await super.start(opts?.port)
  }

  async addTemplate (template: any) { await templateRegistry.addTemplate(template) }
  async addProvider (template: typeof ResourceProvider) { await templateRegistry.addProvider(template) }
}
