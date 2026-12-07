const admin = require('firebase-admin')
const { onDocumentCreated } = require('firebase-functions/v2/firestore')
const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { onSchedule } = require('firebase-functions/v2/scheduler')
const { defineSecret } = require('firebase-functions/params')
const { authorizeStoragePath, signedReadOptions } = require('./security/storage-access')
const { assertPaymentUpdates, assertResult, assertCase, validTeamId, certificateId, validateCertificateAttendance } = require('./security/security-policy')
const { assertTeamIds, chunk, summarizeAccounts, canReadAccountStatus } = require('./security/account-status')
const examService = require('./exam/service')
const { examAssetUrl } = require('./exam/asset-url')

admin.initializeApp()
const mailgunSmtpPassword = defineSecret('MAILGUN_SMTP_PASSWORD')

exports.createPrivateDownloadUrl = onCall({ region: 'asia-southeast2' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in required.')

  const objectPath = request.data?.path
  const allowed = await authorizeStoragePath({
    uid: request.auth.uid,
    role: request.auth.token.ipfestRole,
    competition: request.auth.token.ipfestCompetition
  }, objectPath, async (uid) => {
    const snap = await admin.firestore().doc(`Team/${uid}`).get()
    return snap.exists ? snap.data() : null
  })
  if (!allowed) throw new HttpsError('permission-denied', 'You cannot access this file.')

  try {
    const [url] = await admin.storage().bucket().file(objectPath).getSignedUrl(signedReadOptions())
    return { url }
  } catch (error) {
    console.error('Cannot create private download URL', error)
    throw new HttpsError('internal', 'Could not create a file link.')
  }
})

exports.updatePaymentVerifications = onCall({ region: 'asia-southeast2' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in required.')
  if (request.auth.token.ipfestRole !== 'treasury') throw new HttpsError('permission-denied', 'Treasury role required.')
  try { assertPaymentUpdates(request.data?.updates) } catch { throw new HttpsError('invalid-argument', 'Invalid payment updates.') }
  const teams = await Promise.all(request.data.updates.map(({ teamId }) => admin.firestore().doc(`Team/${teamId}`).get()))
  if (teams.some((snap) => !snap.exists)) throw new HttpsError('not-found', 'Team not found.')
  const batch = admin.firestore().batch()
  const actor = request.auth.token.email || request.auth.uid
  const now = admin.firestore.FieldValue.serverTimestamp()
  for (const { teamId, kind, status, tier } of request.data.updates) {
    const ref = admin.firestore().doc(`Team/${teamId}`)
    const data = kind === 'final' ? {
      'final_reg.paymentStatus': status, 'final_reg.verifiedAt': now, 'final_reg.verifiedBy': actor
    } : {
      ...(status !== undefined && { payment_status: status, payment_verified_at: now, payment_verified_by: actor }),
      ...(tier !== undefined && { payment_tier: tier, payment_tier_updated_at: now, payment_tier_updated_by: actor })
    }
    batch.update(ref, data)
  }
  await batch.commit()
  return { updated: request.data.updates.length }
})

// Email verification state lives in Auth, which the staff panels cannot read from the browser.
// Delegates relation sees every team; a competition manager only the teams of their competition.
exports.listLeaderAccountStatus = onCall({ region: 'asia-southeast2' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in required.')
  const { token } = request.auth
  if (!['delegates_relation', 'competition_manager'].includes(token.ipfestRole)) throw new HttpsError('permission-denied', 'Delegates relation or manager role required.')
  const teamIds = request.data?.teamIds
  try { assertTeamIds(teamIds) } catch { throw new HttpsError('invalid-argument', 'Invalid team IDs.') }
  if (token.ipfestRole === 'competition_manager') {
    const teamSnaps = await admin.firestore().getAll(...teamIds.map((id) => admin.firestore().doc(`Team/${id}`)))
    if (!canReadAccountStatus(token, teamSnaps)) throw new HttpsError('permission-denied', 'Teams must belong to your competition.')
  }
  const results = await Promise.all(chunk(teamIds).map((ids) => admin.auth().getUsers(ids.map((uid) => ({ uid })))))
  return { accounts: summarizeAccounts(teamIds, results.flatMap((result) => result.users)) }
})

exports.updateCompetitionResult = onCall({ region: 'asia-southeast2' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in required.')
  const { ipfestRole: role, ipfestCompetition: competition } = request.auth.token
  if (role !== 'competition_manager') throw new HttpsError('permission-denied', 'Manager role required.')
  const { teamId, field, value } = request.data || {}
  if (!validTeamId(teamId)) throw new HttpsError('invalid-argument', 'Invalid team ID.')
  try { assertResult(field, value) } catch { throw new HttpsError('invalid-argument', 'Invalid result.') }
  const ref = admin.firestore().doc(`Team/${teamId}`)
  const snap = await ref.get()
  if (!snap.exists) throw new HttpsError('not-found', 'Team not found.')
  if (snap.data().competition !== competition) throw new HttpsError('permission-denied', 'Competition mismatch.')
  await ref.update({ [`sub_preliminary.${field}`]: value })
  return { updated: true }
})

exports.publishCompetitionCase = onCall({ region: 'asia-southeast2' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in required.')
  const { ipfestRole: role, ipfestCompetition: competition } = request.auth.token
  const { stage, path } = request.data || {}
  let infoId
  try { infoId = assertCase({ role, competition, stage, path }) } catch { throw new HttpsError('permission-denied', 'Case release is invalid or not open.') }
  if (!await admin.storage().bucket().file(path).exists().then(([exists]) => exists)) throw new HttpsError('not-found', 'Case file not found.')
  const release = stage === 'preliminary'
    ? { prelim_case_link: path, sent_on: admin.firestore.FieldValue.serverTimestamp(), competition_name: competition }
    : { final: { case_link: path, sent_on: admin.firestore.FieldValue.serverTimestamp() }, competition_name: competition }
  // set+merge (bukan update) supaya tetap jalan walau dokumen Information belum di-seed di project ini.
  await admin.firestore().doc(`Information/${infoId}`).set(release, { merge: true })
  return { published: true }
})

exports.issueAttendanceCertificate = onCall({ region: 'asia-southeast2' }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign-in required.')
  if (request.auth.token.ipfestRole !== 'event_staff') throw new HttpsError('permission-denied', 'Event staff role required.')
  const { event, attendeeId } = request.data || {}
  let id
  try { id = certificateId(event, attendeeId) } catch { throw new HttpsError('invalid-argument', 'Invalid attendance source.') }
  const source = await admin.firestore().doc(`${event}/${attendeeId}`).get()
  if (!source.exists) throw new HttpsError('not-found', 'Attendance record not found.')
  let attendee
  try { attendee = validateCertificateAttendance(source.data()) } catch { throw new HttpsError('failed-precondition', 'Attendance is not certificate-eligible.') }
  const ref = admin.firestore().doc(`Certificates/${id}`)
  await admin.firestore().runTransaction(async (tx) => {
    const existing = await tx.get(ref)
    if (!existing.exists) tx.create(ref, { ...attendee, event, attendeeId, status: 'queued', requestedBy: request.auth.uid })
  })
  return { queued: true, id }
})

// teamLeader: calls made by a team leader, who must have a verified email (staff accounts are exempt).
function examCall(operation, { teamLeader = false } = {}) {
  return onCall({ region: 'asia-southeast2' }, async (request) => {
    try {
      if (request.data?.warmup === true) return await examService.warmUpExam(admin.firestore(), request.auth)
      if (teamLeader) examService.assertEmailVerified(request.auth)
      return await operation(admin.firestore(), request.auth, request.data || {})
    } catch (error) {
      if (error instanceof HttpsError) throw error
      const callableCodes = ['unauthenticated', 'permission-denied', 'invalid-argument', 'not-found', 'failed-precondition', 'already-exists']
      if (callableCodes.includes(error.code)) throw new HttpsError(error.code, error.message)
      console.error('Smart Competition exam operation failed', error)
      throw new HttpsError('internal', 'Exam operation failed.')
    }
  })
}

exports.createExamPacket = examCall((db, auth, data) => examService.createExamPacket(db, auth, data))
exports.listExamPackets = examCall((db, auth) => examService.listExamPackets(db, auth))
exports.getAdminExamPacket = examCall((db, auth, data) => examService.getAdminExamPacket(db, auth, data.packetId))
exports.removeExamPacket = examCall((db, auth, data) => examService.removeExamPacket(db, auth, data.packetId))
exports.assignExamSession = examCall((db, auth, data) => examService.assignExamSession(db, auth, data))
exports.getAdminExamData = examCall((db, auth) => examService.getAdminExamData(db, auth))
exports.exportExamSubmissions = examCall((db, auth, data) => examService.exportExamSubmissions(db, auth, data))
exports.getExamAssetUrl = onCall({ region: 'asia-southeast2' }, async (request) => {
  try {
    if (request.data?.warmup === true) return await examService.warmUpExam(admin.firestore(), request.auth)
    examService.assertEmailVerified(request.auth)
    const path = await examService.authorizeExamAssetAccess(admin.firestore(), request.auth, request.data?.path)
    return { url: await examAssetUrl(admin.storage().bucket().file(path)) }
  } catch (error) {
    if (error instanceof HttpsError) throw error
    const callableCodes = ['unauthenticated', 'permission-denied', 'invalid-argument', 'not-found', 'failed-precondition']
    if (callableCodes.includes(error.code)) throw new HttpsError(error.code, error.message)
    console.error('Smart Competition exam asset link failed', error)
    throw new HttpsError('internal', 'Could not create an exam asset link.')
  }
})
const teamLeader = { teamLeader: true }
exports.getParticipantExamSchedule = examCall((db, auth) => examService.getParticipantExamSchedule(db, auth), teamLeader)
exports.getParticipantExamState = examCall((db, auth, data) => examService.getParticipantExamState(db, auth, data), teamLeader)
exports.saveParticipantDraft = examCall((db, auth, data) => examService.saveParticipantDraft(db, auth, data), teamLeader)
exports.advanceExamQuestion = examCall((db, auth, data) => examService.advanceExamQuestion(db, auth, data), teamLeader)
exports.submitExam = examCall((db, auth, data) => examService.submitExam(db, auth, data), teamLeader)
exports.finalizeSmartCompetitionExamAttempts = onSchedule({
  schedule: 'every 1 minutes', timeZone: 'Asia/Jakarta', region: 'asia-southeast2'
}, async () => examService.finalizeExpiredExamAttempts(admin.firestore()))

exports.generateCertificate = onDocumentCreated({
  document: 'Certificates/{docId}',
  region: 'asia-southeast2',
  retry: true,
  secrets: [mailgunSmtpPassword]
}, async (event) => {
   // Loaded here so the other functions do not pay for them on every cold start.
   const { PDFDocument, rgb } = require('pdf-lib')
   const { Storage } = require('@google-cloud/storage')
   const nodeMailer = require('nodemailer')
   const request = event.data.data()
   if (!request || request.status !== 'queued' || certificateId(request.event, request.attendeeId) !== event.params.docId) {
     throw new Error('Invalid certificate request')
   }
   const sourceRef = admin.firestore().doc(`${request.event}/${request.attendeeId}`)
   const source = await sourceRef.get()
   if (!source.exists) throw new Error('Certificate attendance source is missing')
   const { name, email } = validateCertificateAttendance(source.data())
   if (request.name !== name || request.email !== email) throw new Error('Certificate request no longer matches attendance')
   const safeName = String(name ?? '').replace(/[&<>"']/g, (char) => ({
     '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
   }[char]))
   const transporter = nodeMailer.createTransport({
	host:'smtp.mailgun.org',
	port: 587,
	secure: false,
	auth: {
		user: 'postmaster@ipfest25.com',
		pass: mailgunSmtpPassword.value()
	}
})

   const templateBucket = new Storage().bucket('template_sertif')
   const [templateFile] = await templateBucket.file('dummy_sertif_template.pdf').download()

   const pdfDoc = await PDFDocument.load(templateFile)
   const pages = pdfDoc.getPages()
   const firstPage = pages[0]

   firstPage.drawText(safeName, {
      x: 250,
      y: 400,
      size: 36,
      color: rgb(0, 0, 0),
      font: await pdfDoc.embedFont('Helvetica-Bold')
   })

   const pdfBytes = await pdfDoc.save()
	const mailOptions = {
		from: `"noreply" <postmaster@ipfest25.com>`,
		to: email,
		subject: 'Appreciation for Your Participation!',
		html: `
			<h1>Hi ${safeName}!</h1>
					<p>Thank you for participating in our event. As a token of our appreciation, we are pleased to present you with an Appreciation Certificate for your participation. You can download your certificate via the link below:</p>
					<br>
					<p>We hope that your experience in this event was valuable and inspiring. Looking forward to seeing you in future events!</p>
					<br>
					<p>If you have any questions or issues regarding your certificate, feel free to contact us at <strong><a href='https://www.instagram.com/ipfest25/'>our instagram</a></strong></p>
					<p>Best regards,</p>
					<p>IPFEST 2025 Team</p>
					<p>More information: <a href='https://ipfest25.com'>ipfest25.com</a></p>
				`,
		attachments: [
			{
				filename: `Certificate-${safeName}.pdf`,
				content: Buffer.from(pdfBytes),
				contentType: 'application/pdf'
			}
		]
	}

	await transporter.sendMail(mailOptions)
	await event.data.ref.update({ status: 'sent', sentAt: admin.firestore.FieldValue.serverTimestamp() })

   // await admin.firestore().collection('Attendance').add({
   //    to: email,
   //    	message: {
   //      	subject: 'Sertifikat Anda Telah Siap!',
   //      	html: `<p>Halo ${name}, terlampir sertifikat Anda.</p>`,
   //      	attachments: [{
   //        	filename: `Sertifikat-${name}.pdf`,
   //        	path: url
   //      	}]
   //    }
   // })
    
   return true
})
