import { Component, type ComponentData } from '@dosgato/templating'
import { htmlEncode, isNotBlank } from 'txstate-utils'

export interface GenSectionData extends ComponentData {
  title?: string
}

export const genSectionDefaultTitle = 'Default Section Title'
export const genSectionDefaultContent = '<div class="dg-rich-text dg-gensection-default"><p>Default section content, editable in a rich text sub-component.</p></div>'

/** the section markup, shared so that keyp5's default content is identical to a freshly generated section */
export function genSectionHtml (title: string, body: string) {
  return `<section class="dg-gensection"><h2 class="dg-gensection-title">${htmlEncode(title)}</h2><div class="dg-gensection-body">${body}</div></section>`
}

/** what keyp5 shows in its section area before any gensection exists */
export const genSectionDefaultHtml = genSectionHtml(genSectionDefaultTitle, genSectionDefaultContent)

/**
 * The component the admin generates from keyp5's "generate" Customize Bars. It is created from
 * minimal data ({ templateKey, id }) without its dialog opening, so until an editor edits it, it
 * prints the same default title that keyp5's default content shows. Its inner area has the same
 * default content too, with max: 1, so it gets an ordinary Customize Bar (no generate option):
 * generating the section changes nothing visually but makes both parts customizable.
 */
export class GenSectionTemplate extends Component<GenSectionData> {
  static templateKey = 'gensection'

  render () {
    const title = isNotBlank(this.data.title) ? this.data.title : genSectionDefaultTitle
    return genSectionHtml(title, this.renderArea('content', { max: 1, defaultContent: genSectionDefaultContent, customizeBarOpts: { label: 'Customize Rich Text' } }))
  }
}
