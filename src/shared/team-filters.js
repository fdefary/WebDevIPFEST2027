import { teamSearchText, matchesSearch } from './team-search.js'

// Payment status of a registration, collapsed to the three states the filters offer.
export function paymentState(raw) {
  const v = String(raw ?? '').trim().toLowerCase()
  if (v === 'verified' || v === 'paid' || v === 'accepted') return 'verified'
  if (v === 'rejected' || v === 'failed' || v === 'declined') return 'rejected'
  return 'pending'
}

// Leader account status from listLeaderAccountStatus; null while it is still loading.
export function emailState(status) {
  if (!status) return null
  if (!status.exists) return 'no-account'
  return status.emailVerified ? 'verified' : 'unverified'
}

// Registration time in milliseconds (join_on), or null when the team has none.
export function registeredAt(team) {
  const ts = team?.join_on
  if (!ts) return null
  const date = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts?.seconds ? ts.seconds * 1000 : ts)
  const ms = date.getTime()
  return Number.isNaN(ms) ? null : ms
}

const byName = (a, b) => String(a.teamName ?? '').localeCompare(String(b.teamName ?? ''), 'id', { sensitivity: 'base' })

// order: 'name' (A-Z), 'oldest' (registered first) or 'newest' (registered last).
// Teams without a registration time always go last; ties fall back to team name.
export function sortTeams(teams, order = 'name') {
  if (order !== 'oldest' && order !== 'newest') return [...teams].sort(byName)
  const direction = order === 'oldest' ? 1 : -1
  return [...teams].sort((a, b) => {
    const ta = registeredAt(a)
    const tb = registeredAt(b)
    if (ta === null || tb === null) return ta === tb ? byName(a, b) : ta === null ? 1 : -1
    return (ta - tb) * direction || byName(a, b)
  })
}

// criteria: { query, payment, email }; empty values match everything.
// emailStatusOf(team) returns the team's listLeaderAccountStatus entry.
export function filterTeams(teams, { query = '', payment = '', email = '' } = {}, emailStatusOf = () => null) {
  return teams.filter((team) =>
    matchesSearch(teamSearchText(team), query)
    && (!payment || paymentState(team.payment_status) === payment)
    && (!email || emailState(emailStatusOf(team)) === email))
}
