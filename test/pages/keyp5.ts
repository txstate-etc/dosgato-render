import { Page } from '@dosgato/templating'
import { genSectionDefaultHtml } from '../components/gensection.js'

/**
 * Renders its section area with default HTML that stands in for a component with an area of
 * its own (gensection), so it sets defaultContentHasAreas to get the "generate" Customize Bar.
 * The default is exactly what a freshly generated gensection renders: its default title and
 * its default inner content.
 */
export class PageTemplate5 extends Page {
  static templateKey = 'keyp5'
  static cssBlocks = new Map([
    ['blanktemplate', { css: 'main { padding: 1em; }' }],
    ['gensection', {
      css: `
        .dg-gensection { margin: 1em 0; padding: 1em; border: 1px dashed #666666; }
      `
    }]
  ])

  cssBlocks () {
    return ['blanktemplate', 'gensection']
  }

  static jsBlocks = new Map()

  render () {
    return `<!DOCTYPE html><html><head>${this.headContent}</head><body><main>${this.renderArea('section', { max: 1, defaultContent: genSectionDefaultHtml, defaultContentHasAreas: true, customizeBarOpts: { label: 'Customize Section' } })}</main></body></html>`
  }
}
