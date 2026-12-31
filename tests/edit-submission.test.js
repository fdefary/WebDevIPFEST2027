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
