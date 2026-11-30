/* eslint-disable no-undef */
window.dgEditing = {
  target (el) { return el.getRootNode().host },
  path (el) {
    return this.barPath(this.target(el))
  },
  label (el) {
    return this.barLabel(this.target(el))
  },
  send (action, e) {
    const path = this.path(e.target)
    window.top.postMessage({ action, path }, '*')
  },
  _select (barTarget) {
    const bars = document.querySelectorAll('[data-path].selected')
    for (const bar of bars) bar.classList.remove('selected')
    barTarget.classList.add('selected')
    const customize = this.isCustomizeBar(barTarget)
    window.top.postMessage({
      action: 'select',
      path: this.barPath(barTarget),
      label: this.barLabel(barTarget),
      maxreached: barTarget.hasAttribute('disabled') || this.isMaxReached(barTarget),
      mayDelete: !customize && !barTarget.hasAttribute('disable-delete'),
      mayEdit: !barTarget.hasAttribute('hide-edit'),
      ...(customize ? { customize: true, customized: barTarget.hasAttribute('customized') } : {}),
      ...(this.isGenerateBar(barTarget) ? { generate: true } : {})
    }, '*')
  },
  select (e) {
    e.stopPropagation()
    this._select(this.target(e.target))
  },
  deselect (e) {
    window.top.postMessage({ action: 'deselect' }, '*')
    const bars = document.querySelectorAll('[data-path].selected')
    for (const bar of bars) bar.classList.remove('selected')
  },
  edit (e) {
    e.stopPropagation()
    this.send('edit', e)
  },
  create (e) {
    e.stopPropagation()
    const disableAddToTop = e.target.closest('button').getAttribute('data-disableaddtotop') === 'true'
    const generate = this.isGenerateBar(this.target(e.target))
    window.top.postMessage({ action: 'create', path: this.path(e.target), disableAddToTop, ...(generate ? { generate: true } : {}) }, '*')
  },
  move (e) {
    this.send('move', e)
  },
  del (e) {
    this.send('del', e)
  },
  restore (e) {
    e.stopPropagation()
    this.send('restore', e)
  },
  jump (pageId) {
    window.top.postMessage({ action: 'jump', pageId }, '*')
  },
  barPath (bar) {
    return bar.getAttribute('data-path')
  },
  barLabel (bar) {
    return bar.getAttribute('label')
  },
  newBarPaths () {
    return Array.from(document.querySelectorAll('dg-new-bar[data-path]')).map(bar => ({
      path: this.barPath(bar),
      maxreached: bar.hasAttribute('disabled') || this.isMaxReached(bar)
    }))
  },
  isDroppable (bar, dragging) {
    return !bar.hasAttribute('disabled') && (
      !this.isMaxReached(bar) || this.barAreaPath(bar) === dragging.split('.').slice(0, -1).join('.')
    )
  },
  enter (e) {
    const target = this.target(e.target)
    const path = this.barPath(target)
    target.dragEnterCount = (target.dragEnterCount ?? 0) + 1
    if (this.droppable[path]) target.classList.add('dg-edit-over')
  },
  focus (e) {
    this._select(this.target(e.target))
  },
  keydown (e) {
    // customize bars can't be moved and don't accept pastes, so skip cut/copy/paste for them
    const noClipboard = this.isCustomizeBar(this.target(e.target))
    if (e.ctrlKey || e.metaKey) {
      if (noClipboard && ['x', 'c', 'v'].includes(e.key)) {
        // ignore
      } else if (e.key === 'x') {
        this.send('cut', e)
      } else if (e.key === 'c') {
        this.send('copy', e)
      } else if (e.key === 'v') {
        this.send('paste', e)
      } else if (e.key === 'm') {
        e.preventDefault()
        e.stopPropagation()
        this.send('menu', e)
      }
    } else if (e.key === 'Escape') {
      this.send('cancelCopy', e)
    }
    if (e.ctrlKey || e.altKey || e.metaKey || e.key === 'Insert') return
    if (e.key === 'Escape') {
      this.deselect()
      document.activeElement.blur()
      this.send('menu', e)
    }
  },
  leave (e) {
    const target = this.target(e.target)
    target.dragEnterCount = Math.max(0, (target.dragEnterCount ?? 0) - 1)
    if (target.dragEnterCount === 0) target.classList.remove('dg-edit-over')
  },
  drag (e) {
    this.droppable = {}
    const target = this.target(e.target)
    this._select(target)
    const path = this.barPath(target)
    this.dragging = path
    const bars = Array.from(document.querySelectorAll('[data-path]'))
    const allpaths = bars.filter(b => !this.isCustomizeBar(b)).map(this.barPath)
    window.top.postMessage({ action: 'drag', path, allpaths }, '*')
    for (const bar of bars) bar.dragEnterCount = 0
  },
  dragend (e) {
    this.dragging = undefined
    const bars = Array.from(document.querySelectorAll('[data-path]'))
    for (const bar of bars) bar.classList.remove('dg-yes-drop', 'dg-no-drop', 'dg-dragging', 'dg-dragging-below')
  },
  drop (e) {
    const target = this.target(e.target)
    const path = this.barPath(target)
    target.classList.remove('dg-edit-over')
    if (this.droppable[path]) {
      e.preventDefault()
      window.top.postMessage({ action: 'drop', from: this.dragging, to: path }, '*')
    }
  },
  over (e) {
    const path = this.path(e.target)
    if (this.droppable[path]) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
    }
  },
  init () {
    const bars = Array.from(document.querySelectorAll('[data-path]'))
    const allpaths = bars.filter(b => !this.isCustomizeBar(b)).map(this.barPath)
    const editbarpaths = bars.filter(b => b.tagName === 'DG-EDIT-BAR').map(this.barPath)
    window.top.postMessage({ action: 'maymove', allpaths, editbarpaths }, '*')
    window.top.postMessage({ action: 'maypaste', newbarpaths: this.newBarPaths() }, '*')
  },
  message (e) {
    if (typeof e.data !== 'object') return // in case we receive non-dosgato events from an iframe embedded in the page being edited
    if ('validdrops' in e.data && this.dragging) {
      const { validdrops } = e.data
      const bars = Array.from(document.querySelectorAll('[data-path]'))
      const barByPath = bars.reduce((barByPath, bar) => {
        barByPath[this.barPath(bar)] = bar
        return barByPath
      }, {})
      const paths = Object.keys(barByPath)
      for (const path of paths) {
        // customize bars are never drop targets
        this.droppable[path] = !this.isCustomizeBar(barByPath[path]) && validdrops.has(path) && this.isDroppable(barByPath[path], this.dragging)
      }
      const belowDragging = this.dragging.replace(/\.(\d+)$/, (_, idx) => `.${parseInt(idx) + 1}`)
      for (const path of paths) {
        if (path === belowDragging) barByPath[path].classList.add('dg-dragging-below')
        if (path === this.dragging) barByPath[path].classList.add('dg-dragging')
        else if (!this.droppable[path]) barByPath[path].classList.add('dg-no-drop')
        else barByPath[path].classList.add('dg-yes-drop')
      }
    } else if ('scrollTop' in e.data) {
      this.state = e.data.state
      for (const cb of this.stateCallbacks) {
        try {
          cb(this.state)
        } catch (e) {
          console.error(e)
        }
      }
      this.stateCallbacks = undefined
      window.scrollTo({ top: e.data.scrollTop })
      let bar = document.querySelector(`[data-path="${e.data.selectedPath}"]`)
      if (!bar) {
        /* The max warning might be hidden in an area that has the maximum number of
          components and in that case, there will be no bar. */
        const barsInArea = Array.from(document.querySelectorAll(`[data-path^="${e.data.selectedPath}."]`)).filter(b => {
          const path = b.dataset.path.replace(e.data.selectedPath, '')
          return path.match(/^\.\d+$/)
        })
        if (barsInArea.length && barsInArea.some(b => this.isMaxReached(b))) {
          bar = barsInArea[barsInArea.length - 1]
        } else return
      }
      this._select(bar)
      bar.scrollIntoView({ block: 'nearest' })
      const button = bar.shadowRoot.querySelector('button')
      if (button) {
        if (!button.disabled) {
          button.focus()
        } else {
          /* They added a new component and the maximum number of components for the area has been
            reached. Focus on the last component in the area. */
          const barsInArea = document.querySelectorAll(`[data-path^="${e.data.selectedPath}."]`)
          barsInArea[barsInArea.length - 1].shadowRoot.querySelector('button')?.focus()
        }
      }
    } else if ('focus' in e.data) {
      const bar = document.querySelector(`[data-path="${e.data.focus}"]`)
      bar.shadowRoot.querySelector('button')?.focus()
    } else if ('movablePaths' in e.data) {
      this.movablePaths = e.data.movablePaths
      const bars = Array.from(document.querySelectorAll('[data-path]'))
      for (const bar of bars) {
        bar.setAttribute('draggable', !this.isCustomizeBar(bar) && this.movablePaths.has(this.barPath(bar)))
      }
    } else if ('action' in e.data && e.data.action === 'clipboardactive') {
      // need to send back a list of all the new bars
      window.top.postMessage({ action: 'maypaste', newbarpaths: this.newBarPaths() }, '*')
    } else if ('action' in e.data && e.data.action === 'cancelcopy') {
      const newbars = Array.from(document.querySelectorAll('dg-new-bar[data-path]'))
      for (const bar of newbars) {
        bar.setAttribute('pasteallowed', false)
      }
    } else if ('validPastePaths' in e.data) {
      const newbars = Array.from(document.querySelectorAll('dg-new-bar[data-path]'))
      for (const bar of newbars) {
        bar.setAttribute('pasteallowed', e.data.validPastePaths.has(this.barPath(bar)))
      }
    }
  },
  saveState (key, val) {
    this.state = { ...this.state, [key]: val }
    window.top.postMessage({ action: 'save', state: this.state }, '*')
  },
  stateCallbacks: [],
  onStateLoaded (cb) {
    if (this.stateCallbacks == null) cb(this.state)
    else this.stateCallbacks.push(cb)
  },
  pagebarFocus (buttonIndex) {
    window.top.postMessage({ action: 'pagebarFocus', buttonIndex }, '*')
  },
  pasteAtPath (event) {
    const path = this.path(event.target)
    window.top.postMessage({ action: 'pasteAtPath', path }, '*')
  },
  areaIsFull (areaPath) {
    return !!document.querySelector(`dg-area-full[data-path="${areaPath}"]`)
  },
  barAreaPath (bar) {
    const path = this.barPath(bar)
    // a new bar's path is the area path, as is a customize bar's before the area is customized;
    // a component's bar (including a customized customize bar) is <areapath>.<index>
    const isAreaBar = bar.tagName === 'DG-NEW-BAR' || (this.isCustomizeBar(bar) && !bar.hasAttribute('customized'))
    return isAreaBar ? path : path.split('.').slice(0, -1).join('.')
  },
  isCustomizeBar (bar) {
    return bar?.tagName === 'DG-CUSTOMIZE-BAR'
  },
  isGenerateBar (bar) {
    // an uncustomized customize bar whose default content represents a component with areas;
    // the admin confirms and creates that component without opening its dialog
    return this.isCustomizeBar(bar) && bar.hasAttribute('generate') && !bar.hasAttribute('customized')
  },
  isMaxReached (bar) {
    return bar.getAttribute('data-maxreached') === 'true' || this.areaIsFull(this.barAreaPath(bar))
  }
}

window.addEventListener('message', e => {
  window.dgEditing.message(e)
})

window.addEventListener('scroll', () => {
  window.top.postMessage({ action: 'scroll', scrollTop: document.scrollingElement.scrollTop }, '*')
})

window.addEventListener('click', () => window.dgEditing.deselect())

/**
 * Prevent any links from navigating the iframe away
 */
function stopNav (e) {
  e.preventDefault()
}
function stopLinks () {
  const links = document.querySelectorAll('a[href]')
  for (const link of links) {
    link.removeEventListener('click', stopNav)
    link.addEventListener('click', stopNav)
  }
}
const mutationobserver = new window.MutationObserver(stopLinks)
mutationobserver.observe(document.body, {
  subtree: true,
  childList: true,
  attributes: false,
  characterData: false
})
stopLinks()

function randomid (length = 10) {
  return String.fromCharCode(97 + Math.floor(Math.random() * 26)) + Math.random().toString(36).slice(2, length + 1)
}
const currentUrl = import.meta.url
const currentVersion = currentUrl.match(/\/.editing\/(.*?)\/edit\.js/)[1]
const editingCss = currentUrl.replace(/\.js$/, '.css')
const addIcon = '<svg version="2.0" aria-hidden="true" viewbox="0 0 256 256"><title>Add</title><path fill="currentColor" d="M222 128a6 6 0 0 1-6 6h-82v82a6 6 0 0 1-12 0v-82H40a6 6 0 0 1 0-12h82V40a6 6 0 0 1 12 0v82h82a6 6 0 0 1 6 6Z"/></svg>'
const editIcon = '<svg version="2.0" aria-hidden="true" viewbox="0 0 256 256"><title>Edit</title><path fill="currentColor" d="m222.6 78.1l-44.7-44.7a14 14 0 0 0-19.8 0l-120 120a14.3 14.3 0 0 0-4.1 9.9V208a14 14 0 0 0 14 14h44.7a14.3 14.3 0 0 0 9.9-4.1l120-120a14.1 14.1 0 0 0 0-19.8ZM48.5 160L136 72.5L155.5 92L68 179.5ZM46 208v-33.5L81.5 210H48a2 2 0 0 1-2-2Zm50-.5L76.5 188l87.5-87.5l19.5 19.5ZM214.1 89.4L192 111.5L144.5 64l22.1-22.1a1.9 1.9 0 0 1 2.8 0l44.7 44.7a1.9 1.9 0 0 1 0 2.8Z"/></svg>'
const eraserIcon = '<svg version="2.0" aria-hidden="true" viewbox="0 0 256 256"><title>Restore Default</title><path fill="currentColor" d="m223.57 81.81l-41.38-41.38a22 22 0 0 0-31.12 0L32.43 159.07a22 22 0 0 0 0 31.11l30.07 30.06a6 6 0 0 0 4.24 1.76H216a6 6 0 0 0 0-12h-89.51l97.08-97.08a22 22 0 0 0 0-31.11M109.51 210H69.22l-28.3-28.3a10 10 0 0 1 0-14.15L96 112.48L151.52 168Zm105.57-105.56L160 159.51L104.48 104l55.08-55.07a10 10 0 0 1 14.14 0l41.38 41.37a10 10 0 0 1 0 14.14"/></svg>'
const moveIcon = '<svg version="2.0" aria-hidden="true" viewbox="0 0 256 256"><title>Move</title><path fill="currentColor" d="M160.5 199.5a5.9 5.9 0 0 1 0 8.5l-28.3 28.2a5.8 5.8 0 0 1-8.4 0L95.5 208a6 6 0 0 1 8.5-8.5l18 18V160a6 6 0 0 1 12 0v57.5l18-18a5.9 5.9 0 0 1 8.5 0ZM104 56.5l18-18V96a6 6 0 0 0 12 0V38.5l18 18a6 6 0 0 0 4.3 1.8a5.8 5.8 0 0 0 4.2-1.8a5.9 5.9 0 0 0 0-8.5l-28.3-28.2a5.8 5.8 0 0 0-8.4 0L95.5 48a6 6 0 0 0 8.5 8.5ZM38.5 134H96a6 6 0 0 0 0-12H38.5l18-18a6 6 0 0 0-8.5-8.5l-28.2 28.3a5.8 5.8 0 0 0 0 8.4L48 160.5a6 6 0 0 0 4.3 1.8a5.8 5.8 0 0 0 4.2-1.8a5.9 5.9 0 0 0 0-8.5Zm197.7-10.2L208 95.5a6 6 0 0 0-8.5 8.5l18 18H160a6 6 0 0 0 0 12h57.5l-18 18a5.9 5.9 0 0 0 0 8.5a5.8 5.8 0 0 0 4.2 1.8a6 6 0 0 0 4.3-1.8l28.2-28.3a5.8 5.8 0 0 0 0-8.4Z"/></svg>'
const trashIcon = '<svg version="2.0" aria-hidden="true" viewbox="0 0 256 256"><title>Delete</title><path fill="currentColor" d="M216 50h-42V40a22.1 22.1 0 0 0-22-22h-48a22.1 22.1 0 0 0-22 22v10H40a6 6 0 0 0 0 12h10v146a14 14 0 0 0 14 14h128a14 14 0 0 0 14-14V62h10a6 6 0 0 0 0-12ZM94 40a10 10 0 0 1 10-10h48a10 10 0 0 1 10 10v10H94Zm100 168a2 2 0 0 1-2 2H64a2 2 0 0 1-2-2V62h132Zm-84-104v64a6 6 0 0 1-12 0v-64a6 6 0 0 1 12 0Zm48 0v64a6 6 0 0 1-12 0v-64a6 6 0 0 1 12 0Z"/></svg>'
const pasteIcon = '<svg version="2.0" aria-hidden="true" viewbox="0 0 256 256"><title>Paste</title><path fill="currentColor" d="M168 152a8 8 0 0 1-8 8H96a8 8 0 0 1 0-16h64a8 8 0 0 1 8 8Zm-8-40H96a8 8 0 0 0 0 16h64a8 8 0 0 0 0-16Zm56-64v168a16 16 0 0 1-16 16H56a16 16 0 0 1-16-16V48a16 16 0 0 1 16-16h36.26a47.92 47.92 0 0 1 71.48 0H200a16 16 0 0 1 16 16ZM96 64h64a32 32 0 0 0-64 0Zm104-16h-26.75A47.93 47.93 0 0 1 176 64v8a8 8 0 0 1-8 8H88a8 8 0 0 1-8-8v-8a47.93 47.93 0 0 1 2.75-16H56v168h144Z"></path></svg>'

class SharedBar extends HTMLElement {
  copyAttribute (el, attr) {
    if (this.hasAttribute(attr)) el.setAttribute(attr, this.getAttribute(attr))
    else el.removeAttribute(attr)
  }

  setClass (baseClass) {
    const classes = this.getAttribute('class')?.split(' ').filter(Boolean)
    this.bar.setAttribute('class', baseClass)
    if (classes?.length) this.bar.classList.add(...classes)
  }

  installCss () {
    const style = document.createElement('style')
    style.innerHTML = `@import url(${editingCss});` + window.dgEditingBlocks.map(block => `@import url(/.resources/${currentVersion}/${block}.css);`).join('')
    this.tmpl.appendChild(style)
  }

  connectedCallback () {
    if (this.initialized) return
    this.initialized = true
    this.attachShadow({ mode: 'open' })
    this.init()
  }
}

const editBar = document.createElement('template')
editBar.innerHTML = `
<div tabindex="-1" draggable="true" onclick="dgEditing.select(event)" ondragstart="dgEditing.drag(event)" ondragend="dgEditing.dragend(event)" ondragenter="dgEditing.enter(event)" ondragleave="dgEditing.leave(event)" ondragover="dgEditing.over(event)" ondrop="dgEditing.drop(event)" onkeydown="dgEditing.keydown(event)">
  <span class="dg-edit-bar-label"></span>
  <div class="dg-edit-bar-buttons">
    <span class="dg-edit-bar-move">${moveIcon}</span>
  </div>
</div>`
class EditBar extends SharedBar {
  static get observedAttributes () { return ['class', 'disable-delete', 'draggable'] }

  attributeChangedCallback () {
    if (!this.bar) return
    this.setClass('dg-edit-bar')
    this.trash.disabled = this.hasAttribute('disable-delete')
    this.bar.setAttribute('draggable', this.trash.disabled || this.getAttribute('draggable'))
  }

  init () {
    this.tmpl = editBar.content.cloneNode(true)
    this.bar = this.tmpl.querySelector('div')
    this.buttons = this.tmpl.querySelector('.dg-edit-bar-buttons')
    this.installCss()
    const label = this.bar.querySelector('.dg-edit-bar-label')
    const labelText = this.getAttribute('label')
    const id = randomid()
    label.setAttribute('id', id)
    label.innerText = labelText

    if (!this.hasAttribute('hide-edit')) {
      this.editButton = document.createElement('button')
      this.editButton.addEventListener('click', e => window.dgEditing.edit(e))
      this.editButton.addEventListener('focus', e => window.dgEditing.focus(e))
      this.editButton.innerHTML = `${editIcon}<span class="visuallyhidden">Edit ${labelText}</span>`
      this.buttons.appendChild(this.editButton)
    }

    this.trash = document.createElement('button')
    this.trash.disabled = this.hasAttribute('disable-delete')
    this.trash.addEventListener('click', e => window.dgEditing.del(e))
    this.trash.addEventListener('focus', e => window.dgEditing.focus(e))
    this.trash.innerHTML = `${trashIcon}<span class="visuallyhidden">Delete ${labelText}</span>`
    this.buttons.appendChild(this.trash)

    this.attributeChangedCallback()
    this.shadowRoot.appendChild(this.tmpl)
  }
}
window.customElements.define('dg-edit-bar', EditBar)

const newBar = document.createElement('template')
newBar.innerHTML = `
<div class="new-bar-container">
  <button onclick="dgEditing.create(event)" ondragenter="dgEditing.enter(event)" ondragleave="dgEditing.leave(event)" ondragover="dgEditing.over(event)" ondrop="dgEditing.drop(event)" onfocus="dgEditing.focus(event)" onkeydown="dgEditing.keydown(event)">
    ${addIcon}<span class="dg-new-bar-label"></span>
  </button>
  <button class="dg-area-paste" onclick="dgEditing.pasteAtPath(event)">
    ${pasteIcon}<span class="visuallyhidden">Paste Copied Component</span>
  </button>
</div>
`
class NewBar extends SharedBar {
  static get observedAttributes () { return ['class', 'disabled', 'pasteallowed'] }

  attributeChangedCallback () {
    if (!this.bar) return
    this.copyAttribute(this.bar, 'disabled')
    this.setClass('dg-new-bar')
    this.pasteButton.setAttribute('pasteallowed', this.getAttribute('pasteallowed'))
  }

  init () {
    this.tmpl = newBar.content.cloneNode(true)
    this.bar = this.tmpl.querySelector('button')
    this.pasteButton = this.tmpl.querySelector('button.dg-area-paste')
    this.installCss()
    const label = this.bar.querySelector('.dg-new-bar-label')
    label.innerText = this.getAttribute('label')
    this.attributeChangedCallback()
    this.copyAttribute(this.bar, 'data-disableaddtotop')
    this.shadowRoot.appendChild(this.tmpl)
  }
}
window.customElements.define('dg-new-bar', NewBar)

/**
 * Customize bars appear in areas rendered with defaultContent and max: 1. Before the area
 * is customized the bar targets the area and works like a new bar; once customized it targets
 * the component and offers edit and restore default. Never draggable, never a drop target,
 * no paste.
 *
 * With the generate attribute (only present before the area is customized) the bar shows a +
 * instead of the pencil and flags its create and select messages with generate: true.
 */
const customizeBarButton = icon => `
<button onclick="dgEditing.create(event)" onfocus="dgEditing.focus(event)" onkeydown="dgEditing.keydown(event)">
  <span class="dg-customize-bar-label"></span>${icon}
</button>`
const customizeBarDefault = document.createElement('template')
customizeBarDefault.innerHTML = customizeBarButton(editIcon)
const customizeBarGenerate = document.createElement('template')
customizeBarGenerate.innerHTML = customizeBarButton(addIcon)
const customizeBarCustomized = document.createElement('template')
customizeBarCustomized.innerHTML = `
<div tabindex="-1" onclick="dgEditing.select(event)" onkeydown="dgEditing.keydown(event)">
  <span class="dg-edit-bar-label"><span class="dg-customize-bar-label"></span> <span class="dg-customize-bar-hint">(Customized)</span></span>
  <div class="dg-edit-bar-buttons"></div>
</div>`
class CustomizeBar extends SharedBar {
  static get observedAttributes () { return ['class'] }

  attributeChangedCallback () {
    if (!this.bar) return
    this.setClass('dg-customize-bar')
  }

  init () {
    const customized = this.hasAttribute('customized')
    const generate = !customized && this.hasAttribute('generate')
    this.tmpl = (customized ? customizeBarCustomized : generate ? customizeBarGenerate : customizeBarDefault).content.cloneNode(true)
    this.bar = this.tmpl.querySelector(customized ? 'div' : 'button')
    this.installCss()
    const labelText = this.getAttribute('label')
    const label = this.bar.querySelector('.dg-customize-bar-label')
    label.innerText = labelText

    if (customized) {
      const buttons = this.bar.querySelector('.dg-edit-bar-buttons')
      if (!this.hasAttribute('hide-edit')) {
        const editButton = document.createElement('button')
        editButton.addEventListener('click', e => window.dgEditing.edit(e))
        editButton.addEventListener('focus', e => window.dgEditing.focus(e))
        editButton.innerHTML = `${editIcon}<span class="visuallyhidden">Edit ${labelText}</span>`
        buttons.appendChild(editButton)
      }
      const restoreButton = document.createElement('button')
      restoreButton.addEventListener('click', e => window.dgEditing.restore(e))
      restoreButton.addEventListener('focus', e => window.dgEditing.focus(e))
      restoreButton.innerHTML = `${eraserIcon}<span class="visuallyhidden">Restore Default ${labelText}</span>`
      buttons.appendChild(restoreButton)
    }

    this.attributeChangedCallback()
    this.shadowRoot.appendChild(this.tmpl)
  }
}
window.customElements.define('dg-customize-bar', CustomizeBar)

const inheritBar = document.createElement('template')
inheritBar.innerHTML = `
<div>
  <span class="dg-edit-bar-label"></span>
  <button role="link" class="jump-to-original">Jump to Original</button>
</div>`
class InheritBar extends SharedBar {
  static get observedAttributes () { return ['class'] }

  attributeChangedCallback () {
    if (!this.bar) return
    this.setClass('dg-edit-bar dg-edit-bar-inherited')
  }

  init () {
    this.tmpl = inheritBar.content.cloneNode(true)
    this.bar = this.tmpl.querySelector('div')
    this.installCss()
    const label = this.bar.querySelector('.dg-edit-bar-label')
    const id = randomid()
    label.setAttribute('id', id)
    label.innerText = this.getAttribute('label')

    const button = this.bar.querySelector('button')
    button.setAttribute('aria-describedby', id)
    button.addEventListener('click', e => dgEditing.jump(this.getAttribute('inherited-from')))

    this.attributeChangedCallback()
    this.shadowRoot.appendChild(this.tmpl)
  }
}
window.customElements.define('dg-inherit-bar', InheritBar)

document.addEventListener('DOMContentLoaded', () => dgEditing.init())
