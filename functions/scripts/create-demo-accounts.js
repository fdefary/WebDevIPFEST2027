// Creates one demo participant account per competition so competition managers can preview
// the participant dashboard. Each account is email-verified and owns a Team document flagged
// isDemo: true, which every staff dashboard hides from its lists and counts.
//
// Dry run:  DEMO_PASSWORD=... node scripts/create-demo-accounts.js
// Apply:    DEMO_PASSWORD=... node scripts/create-demo-accounts.js --apply --confirm-production-demo
//
// Re-running is safe: existing accounts get their password reset and their Team document rewritten.
const admin = require('firebase-admin')
const { STAFF } = require('../src/auth/role-assignments')

const DEMO_DOMAIN = 'ipfest2027.test' // reserved TLD: these addresses can never belong to anyone
const apply = process.argv.includes('--apply')
const password = process.env.DEMO_PASSWORD || ''

const competitions = Object.entries(STAFF)
  .filter(([, [role]]) => role === 'competition_manager')
  .map(([email, [, competition]]) => ({ code: email.split('.')[0], competition }))

function person(first, email) {
  return {
    firstName: first, lastName: 'Demo', email, major: 'Petroleum Engineering', gender: 'Male',
    batch: '2025', university: 'Universitas Demo IPFEST', phoneNo: '080000000000', idCard: '', studentId: 'DEMO0001'
  }
}

function demoTeam(code, competition, email) {
  return {
    competition,
    teamName: `[DEMO] ${code.toUpperCase()} Preview Team`,
    leader: person('Leader', email),
    members: [person('Member', `member.${email}`)],
    join_on: admin.firestore.FieldValue.serverTimestamp(),
    status: 'pending',
    payment_status: 'verified',
    payment_amount: 0,
    isDemo: true
  }
}

async function upsertUser(email, displayName) {
  try {
    const user = await admin.auth().getUserByEmail(email)
    if (apply) await admin.auth().updateUser(user.uid, { password, emailVerified: true, disabled: false })
    return { uid: user.uid, created: false }
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error
    if (!apply) return { uid: '(new)', created: true }
    const user = await admin.auth().createUser({ email, password, emailVerified: true, displayName })
    return { uid: user.uid, created: true }
  }
}

async function main() {
  if (password.length < 6) throw new Error('Set DEMO_PASSWORD (at least 6 characters).')
  if (apply && !process.argv.includes('--confirm-production-demo')) {
    throw new Error('Pass --confirm-production-demo with --apply to create live demo accounts.')
  }
  admin.initializeApp()

  for (const { code, competition } of competitions) {
    const email = `demo.${code}@${DEMO_DOMAIN}`
    const { uid, created } = await upsertUser(email, `Demo ${code.toUpperCase()}`)
    if (apply) {
      const ref = admin.firestore().doc(`Team/${uid}`)
      const existing = await ref.get()
      if (existing.exists && existing.data().isDemo !== true) throw new Error(`Team/${uid} exists and is not a demo team.`)
      await ref.set(demoTeam(code, competition, email))
    }
    console.log(`${apply ? (created ? 'Created' : 'Updated') : (created ? 'Would create' : 'Would update')} ${email} -> ${competition}`)
  }
}

main().catch((error) => { console.error(error.message || error); process.exitCode = 1 })
