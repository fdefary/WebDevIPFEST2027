import { onAuthStateChanged, signOut } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { AUTH, FUNCTIONS } from '../../app/index.js'
import { answerLayout, submitLabel } from '../../shared/sc-question-view.js'

const LOGIN_PAGE = 'loginsc.html'
// Timed answers are sent this long before the server deadline to cover network and processing delay.
// The server rejects late answers, so raise this if slow connections still miss it.
const SUBMIT_LEAD_MS = 1500
// While a sent answer is unanswered, how often to ask which question the server is on.
const SLOW_REPLY_MS = 5000
// The functions an exam uses besides getParticipantExamState. Each starts up on its own, which can be
// slow, and an idle one can shut down again.
const WARM_FUNCTIONS = ['advanceExamQuestion', 'saveParticipantDraft', 'submitExam', 'getExamAssetUrl']
const WARM_AGAIN_MS = 5 * 60_000
// Start stays locked until the warm-up has answered, so the first answer is not sent to a function that is
// still starting. A warm-up that never answers must not lock the team out, so it is waited for this long at most.
const WARM_WAIT_MS = 15_000
const WARN_SECONDS = 10
const DANGER_SECONDS = 5
const DRAFT_IDLE_MS = 500
const DRAFT_MAX_WAIT_MS = 2000
const RETRY_FIRST_MS = 1000
const RETRY_MAX_MS = 10000
// Retrying cannot fix these.
const PERMANENT_ERRORS = ['unauthenticated', 'permission-denied', 'not-found', 'failed-precondition', 'invalid-argument']
  .map((code) => `functions/${code}`)
const byId = (id) => document.getElementById(id)
const call = (name, data = {}) => httpsCallable(FUNCTIONS, name)(data).then((result) => result.data)
let state = null
let timerId = null
let saveId = null
let reloadId = null
let advancing = false
// Changes whenever the page stops waiting for a sent answer, so a late reply to it is ignored.
let sendId = 0
let slowId = null
// Whether the team has typed in the current question's box since this page showed it.
let edited = false
let draftPendingSince = null
let retryMs = RETRY_FIRST_MS
let assetLoad = 0
let signedInEmail = ''
// The latest question the server has reported. The page can be ahead of it: see showAhead().
let confirmed = 0
let warmedAt = null
let startUnlocked = false
let starting = false
// Question images by asset path, so that one loaded early is not requested again.
const images = new Map()

function showMessage(text, kind = 'info') {
  const box = byId('exam-status')
  box.className = `alert alert-${kind}`
  box.textContent = text
}

function showFinished(message = 'Your submitted answers have been saved. You may now log out and close this page.') {
  clearInterval(timerId)
  byId('exam-note').classList.add('d-none')
  byId('exam-panel').classList.add('d-none')
  byId('exam-finished').classList.remove('d-none')
  byId('exam-finished').querySelector('.scp-finished-text').textContent = message
}

function currentResponse() {
  return byId('exam-answer-long').classList.contains('d-none')
    ? byId('exam-answer-short').value.trim()
    : byId('exam-answer-long').value.trim()
}

// An empty box nobody has typed in is not the team's answer: after a reload, the server can still
// receive a draft that this page never saw.
const isUntouched = () => !edited && !currentResponse()

// Typed text also stays in the tab, so a reload shows it again even while its draft is still being
// saved. Storage can be blocked by browser settings; the server draft still works then.
const typedKey = () => `sc-typed:${state.sessionId}:${state.questionNumber}`
function rememberTyped() {
  try { sessionStorage.setItem(typedKey(), currentResponse()) } catch {}
}
function recallTyped() {
  try { return sessionStorage.getItem(typedKey()) } catch { return null }
}

function tooManyWords(question, response) {
  return question.category === 'Short Answer' && response.split(/\s+/).filter(Boolean).length > 4
}

function setControlsDisabled(disabled) {
  for (const id of ['exam-continue', 'exam-answer-long', 'exam-answer-short']) byId(id).disabled = disabled
}

function renderAnswer(question, answer) {
  const layout = answerLayout(question.category)
  const long = byId('exam-answer-long')
  const short = byId('exam-answer-short')
  long.classList.toggle('d-none', !layout.long)
  short.classList.toggle('d-none', layout.long)
  // The type is set first: a number field discards text that is already in it.
  short.type = layout.inputType
  if (layout.inputType === 'number') short.step = 'any'
  long.value = layout.long ? answer : ''
  short.value = layout.long ? '' : answer
  byId('answer-hint').classList.toggle('d-none', !layout.listHint)
  byId('exam-continue').textContent = submitLabel(question.number, state.questionCount)
}

function questionImage(path) {
  if (!images.has(path)) {
    const loading = call('getExamAssetUrl', { path }).then(({ url }) => {
      const image = document.createElement('img')
      image.src = url
      image.alt = 'Question illustration'
      image.className = 'img-fluid rounded mb-2'
      image.style.maxHeight = '360px'
      return image
    })
    loading.catch(() => images.delete(path))
    images.set(path, loading)
  }
  return images.get(path)
}

async function loadAssets(paths, load) {
  for (const path of paths) {
    try {
      const image = await questionImage(path)
      if (load !== assetLoad) return
      byId('question-assets').append(image)
    } catch (error) { console.error('Cannot load question asset', error) }
  }
}

// A request that does nothing but start a function. One that fails is tried again at the next check.
function warmUp() {
  if (warmedAt !== null && Date.now() - warmedAt < WARM_AGAIN_MS) return
  warmedAt = Date.now()
  const warming = WARM_FUNCTIONS.map((name) => call(name, { warmup: true }).catch(() => { warmedAt = null }))
  const giveUp = new Promise((resolve) => setTimeout(resolve, WARM_WAIT_MS))
  Promise.race([Promise.all(warming), giveUp]).then(() => { startUnlocked = true; showStartButton() })
}

function showStartButton() {
  const button = byId('exam-start')
  button.disabled = starting || !startUnlocked
  button.textContent = starting ? 'Starting…' : startUnlocked ? 'Start Exam' : 'Getting ready…'
}

// The server only moves forward, so a question before its latest one, or a reopened exam, is a late
// reply. A question shown early does not count: the server may turn out to be behind it.
function isStale(next) {
  if (state?.status === 'submitted') return next.status !== 'submitted'
  if (state?.status !== 'in_progress') return false
  return next.status === 'ready' || (next.status === 'in_progress' && next.questionNumber < confirmed)
}

function renderQuestion(next) {
  if (isStale(next)) return
  const sameQuestion = state?.status === 'in_progress' && next.status === 'in_progress'
    && state.questionNumber === next.questionNumber
  // A question shown early goes on waiting for the server. Its confirmation, or another question, ends the wait.
  if (!next.provisional && (!sameQuestion || state?.provisional)) stopWaiting()
  state = next
  if (!next.provisional) {
    clearTimeout(reloadId)
    retryMs = RETRY_FIRST_MS
    if (next.status === 'in_progress') confirmed = next.questionNumber
    if (['ready', 'scheduled', 'in_progress'].includes(next.status)) warmUp()
  }
  byId('exam-account').classList.add('d-none')
  byId('exam-ready').classList.add('d-none')
  if (next.status === 'submitted') return showFinished()
  if (next.status === 'scheduled') {
    byId('exam-panel').classList.remove('d-none')
    byId('exam-question').classList.add('d-none')
    byId('exam-status').classList.remove('d-none')
    showMessage(`Your exam opens at ${new Date(next.opensAtMs).toLocaleString()}. This page will check again automatically.`)
    reloadId = setTimeout(() => loadState(false), 10000)
    return
  }
  if (next.status === 'closed') return showFinished('The session closed before an attempt could be started.')
  if (next.status === 'ready') {
    byId('exam-note').classList.remove('d-none')
    byId('exam-panel').classList.remove('d-none')
    byId('exam-question').classList.add('d-none')
    byId('exam-status').classList.add('d-none')
    byId('exam-ready').classList.remove('d-none')
    showStartButton()
    byId('exam-ready-count').textContent = String(next.questionCount)
    byId('exam-ready-closes').textContent = new Date(next.closesAtMs).toLocaleString()
    reloadId = setTimeout(() => loadState(false), 10000)
    return
  }

  byId('exam-note').classList.remove('d-none')
  byId('exam-panel').classList.remove('d-none')
  byId('exam-question').classList.remove('d-none')
  byId('exam-status').classList.add('d-none')
  byId('question-heading').textContent = `Question ${next.questionNumber} of ${next.questionCount} · ${next.question.category}`
  byId('question-text').textContent = next.question.question
  if (!sameQuestion) {
    clearTimeout(saveId)
    draftPendingSince = null
    const typed = recallTyped()
    edited = typed !== null
    renderAnswer(next.question, typed ?? next.answer ?? '')
    if (edited && typed !== (next.answer || '')) scheduleDraftSave()
  } else if (isUntouched()) {
    renderAnswer(next.question, next.answer || '')
  } else if (currentResponse() !== (next.answer || '')) {
    // What is on screen is newer than the server's draft: keep it and save it again.
    scheduleDraftSave()
  }
  const button = byId('exam-continue')
  if (next.provisional) {
    // The team can type, but the server only accepts a submit for the question it is on.
    setControlsDisabled(false)
    button.disabled = true
    button.textContent = 'Waiting for server…'
  } else if (!advancing) {
    setControlsDisabled(false)
    button.textContent = submitLabel(next.questionNumber, next.questionCount)
  }
  const formula = byId('question-formula')
  formula.replaceChildren()
  if (next.question.formulaLatex) {
    const code = document.createElement('code')
    code.textContent = next.question.formulaLatex
    formula.append(code)
  }
  startTimer(next.remainingMs)
  const paths = next.question.assets || []
  const assets = byId('question-assets')
  if (!sameQuestion || assets.children.length < paths.length) {
    assets.replaceChildren()
    loadAssets(paths, ++assetLoad)
  }
  for (const path of (next.upcoming || []).flatMap((question) => question.assets || [])) {
    questionImage(path).catch(() => {})
  }
}

// Shows the next of the questions loaded ahead, without waiting for the server. `remainingMs` must not
// be longer than the server will allow. Returns false when there is none left to show.
function showAhead(remainingMs) {
  const [ahead, ...upcoming] = state.upcoming || []
  if (!ahead) return false
  const { durationMs, ...question } = ahead
  renderQuestion({
    ...state, provisional: true, questionNumber: question.number, question, upcoming,
    answer: '', remainingMs: remainingMs ?? durationMs
  })
  return true
}

function startTimer(remainingMs) {
  clearInterval(timerId)
  const submitAt = Date.now() + remainingMs - SUBMIT_LEAD_MS
  const update = () => {
    const seconds = Math.max(0, Math.ceil((submitAt - Date.now()) / 1000))
    byId('exam-timer').textContent = String(seconds).padStart(2, '0')
    const box = byId('exam-timer-box')
    box.classList.toggle('is-warn', seconds <= WARN_SECONDS && seconds > DANGER_SECONDS)
    box.classList.toggle('is-danger', seconds <= DANGER_SECONDS)
    if (!seconds) advance(true)
  }
  // The interval must exist before the first update, so that advance() can clear it.
  timerId = setInterval(update, 250)
  update()
}

// The server will not give this account an exam, so take any question down and offer another sign-in.
function showBlocked(error) {
  clearInterval(timerId)
  clearTimeout(saveId)
  state = null
  byId('exam-note').classList.add('d-none')
  byId('exam-question').classList.add('d-none')
  byId('exam-ready').classList.add('d-none')
  // The two replies assertTeamLeader gives in functions/src/exam/service.js.
  const notATeam = error.code === 'functions/permission-denied' || error.message === 'Registered team not found.'
  const reason = notATeam ? 'This account isn’t a registered team.' : error.message
  showMessage(`${reason} Signed in as ${signedInEmail}. If this isn’t your team account, log out and sign in with it.`, 'danger')
  byId('exam-account').classList.remove('d-none')
}

async function logOut() {
  await signOut(AUTH)
  window.location.href = LOGIN_PAGE
}

// `start` is only true for the team's own press of Start Exam: a retry never starts the exam.
async function loadState(resume = true, start = false) {
  clearTimeout(reloadId)
  try {
    const next = await call('getParticipantExamState', start ? { resume, start } : { resume })
    // While an answer is being sent, a reply still on that question must not unlock it.
    if (advancing && state && next.questionNumber === confirmed) return
    renderQuestion(next)
  } catch (error) {
    if (state?.status === 'submitted') return
    byId('exam-panel').classList.remove('d-none')
    byId('exam-status').classList.remove('d-none')
    if (PERMANENT_ERRORS.includes(error?.code)) return showBlocked(error)
    // Keep a question already on screen so the team can keep typing through a short outage.
    if (state?.status !== 'in_progress') byId('exam-question').classList.add('d-none')
    showMessage(error?.message || 'Cannot load the exam. Check your connection and try again.', 'danger')
    clearTimeout(reloadId)
    reloadId = setTimeout(() => loadState(resume), retryMs)
    retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
  }
}

function scheduleDraftSave() {
  clearTimeout(saveId)
  draftPendingSince ??= Date.now()
  const maxWaitLeft = draftPendingSince + DRAFT_MAX_WAIT_MS - Date.now()
  saveId = setTimeout(saveDraft, Math.max(0, Math.min(DRAFT_IDLE_MS, maxWaitLeft)))
}

async function saveDraft() {
  draftPendingSince = null
  if (!state || state.status !== 'in_progress' || (advancing && !state.provisional)) return
  const response = currentResponse()
  if (tooManyWords(state.question, response)) return
  // The server refuses a draft until it reaches the question. The draft is saved again once it is confirmed.
  const early = state.provisional
  try {
    const result = await call('saveParticipantDraft', { questionNumber: state.questionNumber, response })
    if (!result.saved && !early) await loadState(false)
  } catch (error) { console.warn('Draft save will be retried on the next edit or refresh.', error) }
}

async function advance(byTimer = false) {
  if (!state || state.status !== 'in_progress') return
  if (state.provisional) {
    if (!byTimer) return
    clearInterval(timerId)
    // The server records its saved draft when this question's time runs out, so send it one last time.
    clearTimeout(saveId)
    if (!isUntouched()) saveDraft()
    // The server times this question from the last one's deadline, which is SUBMIT_LEAD_MS after now.
    const nextMs = state.upcoming?.[0]?.durationMs
    if (nextMs) showAhead(nextMs + SUBMIT_LEAD_MS)
    return
  }
  if (advancing) return
  const response = currentResponse()
  const tooLong = tooManyWords(state.question, response)
  if (tooLong && !byTimer) {
    return showMessage('Short answers can be at most four words. Shorten your answer, then submit.', 'warning')
  }
  const leaveOut = tooLong || isUntouched()
  advancing = true
  clearTimeout(saveId)
  clearInterval(timerId)
  setControlsDisabled(true)
  byId('exam-continue').textContent = 'Sending answer…'
  const id = ++sendId
  checkWhileSending(id)
  try {
    // A too-long or untouched empty answer is left out, so the server uses the last saved draft.
    const sent = call(state.questionNumber === state.questionCount ? 'submitExam' : 'advanceExamQuestion', {
      questionNumber: state.questionNumber, ...(leaveOut ? {} : { response })
    })
    // The server cannot start the next question before now, so its full time from now is safe to show.
    showAhead()
    const next = await sent
    if (id === sendId) renderQuestion(next)
  } catch (error) {
    if (id !== sendId) return
    showMessage(byTimer ? 'Reconnecting. The server timer will continue and advance the exam when available.' : (error?.message || 'Could not save the answer. Reconnecting…'), 'warning')
    clearTimeout(reloadId)
    reloadId = setTimeout(() => loadState(false), 1200)
  } finally {
    if (id === sendId) {
      stopWaiting()
      if (state?.status === 'in_progress' && !state.provisional) setControlsDisabled(false)
    }
  }
}

// A reply can be slow, for example while a function starts. A check that finds the server on
// another question shows it without waiting. The send is not cancelled: it may still arrive.
function checkWhileSending(id) {
  slowId = setTimeout(async () => {
    await loadState(false)
    if (id === sendId) checkWhileSending(id)
  }, SLOW_REPLY_MS)
}

function stopWaiting() {
  if (!advancing) return
  advancing = false
  sendId += 1
  clearTimeout(slowId)
  if (state?.status === 'in_progress' && !state.provisional) {
    byId('exam-continue').textContent = submitLabel(state.questionNumber, state.questionCount)
  }
}

async function startExam() {
  if (starting || !startUnlocked) return
  starting = true
  showStartButton()
  await loadState(false, true)
  starting = false
  showStartButton()
}

byId('exam-start').addEventListener('click', startExam)
byId('exam-continue').addEventListener('click', () => advance(false))
function onAnswerInput() {
  edited = true
  if (state?.status === 'in_progress') rememberTyped()
  scheduleDraftSave()
}
byId('exam-answer-long').addEventListener('input', onAnswerInput)
byId('exam-answer-short').addEventListener('input', onAnswerInput)
byId('exam-logout').addEventListener('click', logOut)
byId('exam-switch-account').addEventListener('click', logOut)
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadState(false) })
// Coming back online is a reconnection, which the server logs for the exam admin.
window.addEventListener('online', () => loadState(true))
onAuthStateChanged(AUTH, (user) => {
  if (!user) {
    localStorage.setItem('currentURL', window.location.href)
    window.location.href = LOGIN_PAGE
    return
  }
  signedInEmail = user.email
  loadState(true)
})
