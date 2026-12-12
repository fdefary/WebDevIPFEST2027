import { sendEmailVerification, signInWithEmailAndPassword, signOut } from 'firebase/auth'

// Delegates with a saved team may sign in without a verified email until the end of
// 13 December 2026 (WIB). Verification emails were unavailable for a while because
// the daily Firebase email quota ran out.
export const EMAIL_VERIFICATION_GRACE_END = Date.parse('2026-12-14T00:00:00+07:00')
export const EMAIL_VERIFICATION_DEADLINE_LABEL = '13 December 2026, 23:59 WIB'

// Wait between two verification emails for one account, on the dashboard and the login page.
export const RESEND_WAIT_SECONDS = 30
const VERIFICATION_SENDER = 'noreply@ipfest-2027.firebaseapp.com'

export function verificationSentMessage(email) {
  const to = email ? ` to ${email}` : ''
  return `Verification email sent${to}. Please check your Inbox and also your Spam (or Junk) folder. ` +
    `It comes from ${VERIFICATION_SENDER} and can take a few minutes to arrive. ` +
    'Open the link in the newest email to verify, then sign in again.'
}

export function verificationErrorMessage(error) {
  if (error?.code === 'auth/too-many-requests') {
    return `Too many requests for this account. Please wait ${RESEND_WAIT_SECONDS} seconds, then try again. ` +
      'An earlier email may already be in your Inbox or Spam folder, so please check there first.'
  }
  if (error?.code === 'auth/quota-exceeded' || /quota/i.test(error?.message || '')) {
    return 'The daily email limit has been reached. Please try again after 15:00 WIB or contact the committee.'
  }
  return 'Could not send the email. Please try again in a moment or contact the committee.'
}

export function emailVerificationRequired(now = new Date()) {
  return now.getTime() >= EMAIL_VERIFICATION_GRACE_END
}

// Kirim ulang email verifikasi: login sebentar (sendEmailVerification butuh user aktif), kirim, lalu sign out.
export async function resendVerificationEmail(auth, email, password) {
  try {
    const { user } = await signInWithEmailAndPassword(auth, email, password)
    try {
      if (user.emailVerified) return 'Your email is already verified. You can sign in now.'
      await sendEmailVerification(user)
      return verificationSentMessage(user.email)
    } finally {
      await signOut(auth)
    }
  } catch (err) {
    console.error('Failed to resend verification email:', err)
    throw new Error(verificationErrorMessage(err))
  }
}

// Limit resends from the dashboard so the shared daily email quota is not used up.
const RESEND_COOLDOWN_MS = RESEND_WAIT_SECONDS * 1000
const RESEND_STORAGE_KEY = 'verification-email-sent-at'

function lastResendAt() {
  try {
    return Number(localStorage.getItem(RESEND_STORAGE_KEY)) || 0
  } catch {
    return 0
  }
}

function rememberResend() {
  try {
    localStorage.setItem(RESEND_STORAGE_KEY, String(Date.now()))
  } catch {
    // Storage can be unavailable (private mode); the cooldown then lasts for this page only.
  }
}

// Show a reminder on the delegate dashboard while the account is still unverified.
export function showVerificationReminder(user) {
  if (!user || user.emailVerified || document.querySelector('[data-verify-reminder]')) return

  const banner = document.createElement('div')
  banner.dataset.verifyReminder = 'true'
  banner.className = 'alert alert-warning m-3'
  banner.setAttribute('role', 'alert')
  banner.innerHTML = `
    <strong>Please verify your email.</strong>
    <span class="d-block small mt-1">
      Your email address is not verified yet. Please verify it before ${EMAIL_VERIFICATION_DEADLINE_LABEL}.
      <a href="#" class="fw-bold" style="color: #e6c72a; text-decoration: underline;" data-verify-resend>Send verification email</a>
    </span>
    <span class="d-block small mt-1" data-verify-status></span>
  `
  const host = document.querySelector('main') || document.body
  host.prepend(banner)

  const link = banner.querySelector('[data-verify-resend]')
  const status = banner.querySelector('[data-verify-status]')
  let busy = false

  link.addEventListener('click', async (event) => {
    event.preventDefault()
    if (busy) return
    const waitMs = lastResendAt() + RESEND_COOLDOWN_MS - Date.now()
    if (waitMs > 0) {
      status.textContent = `An email was just sent. Please check your Inbox and Spam folder, or wait ${Math.ceil(waitMs / 1000)} seconds to send another one.`
      return
    }
    busy = true
    status.textContent = 'Sending...'
    try {
      await sendEmailVerification(user)
      rememberResend()
      status.textContent = verificationSentMessage(user.email)
    } catch (error) {
      console.error('Failed to send verification email:', error)
      status.textContent = verificationErrorMessage(error)
    } finally {
      busy = false
    }
  })
}
