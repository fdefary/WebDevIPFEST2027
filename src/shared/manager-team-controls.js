import { httpsCallable } from 'firebase/functions'
import { FUNCTIONS } from '../app/index.js'
import { filterTeams, sortTeams, emailState, paymentState, registeredAt } from './team-filters.js'

const MAX_LOOKUP = 1000

// Search, filter and sort controls of a competition manager's Database tab.
// onChange() must re-render the tab; it is called when a control or the email status changes.
export function setupManagerTeamControls(onChange) {
  const $ = (id) => document.getElementById(id)
  const els = {
    search: $('db-search'), payment: $('db-filter-payment'), email: $('db-filter-email'),
    sort: $('db-sort'), reset: $('db-filter-reset'), count: $('db-filter-count')
  }
  const listLeaderAccountStatus = httpsCallable(FUNCTIONS, 'listLeaderAccountStatus')
  const accountStatus = new Map()
  let latestTeams = []
  let statusLoading = false
  let statusFailed = false

  async function loadAccountStatus() {
    if (statusLoading || statusFailed) return
    const missing = latestTeams.map((team) => team.id).filter((id) => !accountStatus.has(id))
    if (missing.length === 0) return
    statusLoading = true
    try {
      const batch = missing.slice(0, MAX_LOOKUP)
      const { data } = await listLeaderAccountStatus({ teamIds: batch })
      // Stop on an incomplete answer, so the function is not called again and again.
      if (!batch.every((id) => data?.accounts?.[id])) throw new Error('Incomplete account status response')
      batch.forEach((id) => accountStatus.set(id, data.accounts[id]))
    } catch (error) {
      console.error('Cannot load leader email verification status', error)
      statusFailed = true
    } finally {
      statusLoading = false
    }
    onChange()
  }

  ;[els.search, els.payment, els.email, els.sort].forEach((el) => {
    el?.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', onChange)
  })
  els.reset?.addEventListener('click', () => {
    ;[els.search, els.payment, els.email].forEach((el) => { if (el) el.value = '' })
    if (els.sort) els.sort.value = 'name'
    onChange()
  })

  return {
    // Returns the teams to show, in display order, and updates the result count.
    apply(allTeams) {
      latestTeams = allTeams
      loadAccountStatus()
      const criteria = { query: els.search?.value ?? '', payment: els.payment?.value ?? '', email: els.email?.value ?? '' }
      const teams = sortTeams(filterTeams(allTeams, criteria, (team) => accountStatus.get(team.id)), els.sort?.value || 'name')
      if (els.count) {
        const waiting = criteria.email && !statusFailed && accountStatus.size < allTeams.length ? ' · Loading email status...' : ''
        const failed = criteria.email && statusFailed ? ' · Email status could not be loaded' : ''
        els.count.textContent = allTeams.length === 0 ? ''
          : teams.length === allTeams.length ? `Showing all ${allTeams.length} teams${waiting}${failed}`
            : `Showing ${teams.length} of ${allTeams.length} teams (Download only includes these teams)${waiting}${failed}`
      }
      return teams
    },

    emailCell(team) {
      const state = emailState(accountStatus.get(team.id))
      if (state === null) return statusFailed ? '-' : '<span class="cm-sub">Loading...</span>'
      if (state === 'no-account') return '<span class="badge-ipfest bg-danger text-white">No account</span>'
      return state === 'verified'
        ? '<span class="badge-ipfest bg-success text-white">Verified</span>'
        : '<span class="badge-ipfest cm-badge-pending">Not verified</span>'
    },

    paymentCell(team) {
      const state = paymentState(team.payment_status)
      if (state === 'verified') return '<span class="badge-ipfest bg-success text-white">Verified</span>'
      if (state === 'rejected') return '<span class="badge-ipfest bg-danger text-white">Rejected</span>'
      return '<span class="badge-ipfest cm-badge-pending">Pending</span>'
    },

    registeredCell(team) {
      const ms = registeredAt(team)
      if (ms === null) return '-'
      const date = new Date(ms)
      const opts = { timeZone: 'Asia/Jakarta' }
      return `<div>${date.toLocaleDateString('id-ID', { ...opts, day: '2-digit', month: 'short', year: 'numeric' })}</div>
        <div class="cm-sub">${date.toLocaleTimeString('id-ID', { ...opts, hour: '2-digit', minute: '2-digit' })} WIB</div>`
    }
  }
}
