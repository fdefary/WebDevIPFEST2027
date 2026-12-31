import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// Runs the real edit handlers against a fake DOM and the Modal API of Bootstrap 5.0.0,
// the version delegates.html loads. That version has no Modal.getOrCreateInstance.
const source = readFileSync('src/pages/competition/delegates.js', 'utf8')
const handlers = source.slice(source.indexOf('function applySubmissionLock'), source.indexOf('function submissionSummary'))

function element(row) {
  const listeners = {}
  return {
    style: {}, disabled: false, innerText: '',
    addEventListener: (type, handler) => { listeners[type] = handler },
    click: () => listeners.click(),
    closest: () => row,
    querySelectorAll: () => []
  }
}

test('Edit My Submission opens the confirmation and reveals the upload form again', () => {
  const formRow = element()
  const form = element(formRow)
  const elements = {
    'del-edit-submission': element(),
    confirmEditBtn: element(),
    editConfirmModal: element(),
    'del-case-prelim-download': element(element())
  }
  const document = { getElementById: (id) => elements[id] ?? null, querySelector: () => form }

  let instance = null
  let visible = false
  class Modal {
    constructor() { instance = this }
    static getInstance() { return instance }
    show() { visible = true }
    hide() { visible = false }
  }

  const submitButton = element()
  const { applySubmissionLock } = new Function(
    'document', 'bootstrap', 'onDOMReady', 'preliminaryForm', 'prelimSubmitBtn',
    `${handlers}; return { applySubmissionLock }`
  )(document, { Modal }, (init) => init(), form, submitButton)

  applySubmissionLock(true)
  assert.equal(formRow.style.display, 'none')

  elements['del-edit-submission'].click()
  assert.equal(visible, true)
  assert.equal(formRow.style.display, 'none')

  elements.confirmEditBtn.click()
  assert.equal(visible, false)
  assert.equal(formRow.style.display, 'block')
  assert.equal(submitButton.disabled, false)
})

// A modal inside a positioned wrapper with a z-index is painted under the Bootstrap backdrop,
// which sits on <body>: it shows, but the backdrop takes every click.
test('dashboard modals sit directly in the body, outside every wrapper', () => {
  for (const file of ['public/dashboard/delegates.html', 'public/dashboard/smart-competition/delegates.html']) {
    const html = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '')
    const modals = [...html.matchAll(/<div class="modal fade" id="([^"]+)"/g)]
    assert.ok(modals.length > 0, `${file} has no modals`)
    for (const modal of modals) {
      const before = html.slice(html.indexOf('<body'), modal.index)
      const depth = before.match(/<div\b/g).length - before.match(/<\/div>/g).length
      assert.equal(depth, 0, `${file}: #${modal[1]} is nested in ${depth} open <div>`)
    }
  }
})
