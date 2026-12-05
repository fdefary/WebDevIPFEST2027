// Demo participant accounts let competition managers preview the participant dashboard.
// Their Team documents carry isDemo: true and are hidden from every staff list and count.
export function isDemoTeam(data) {
  return data?.isDemo === true
}

// Accepts Firestore document snapshots or plain team objects.
export function withoutDemoTeams(teams) {
  return teams.filter((team) => !isDemoTeam(typeof team?.data === 'function' ? team.data() : team))
}
