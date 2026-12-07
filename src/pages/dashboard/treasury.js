import { onAuthStateChanged, signOut } from 'firebase/auth'
import { onSnapshot, collection } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'

import { DB, AUTH, FUNCTIONS } from '../../app/index.js'
import { privateStorageLink } from '../../shared/private-download.js'
import { getRoleClaims } from '../../shared/role-claims.js'
import { withoutDemoTeams } from '../../shared/demo-team.js'
import { teamSearchText, matchesSearch } from '../../shared/team-search.js'
import { REGISTRATION_TIERS, registrationTierAt } from '../../shared/registration-pricing.js'

// =====================================================================
//   IPFEST 2027 CONFIG — cek dan isi bagian bertanda TODO
// =====================================================================

// TODO: kurs untuk pembayaran Paypal (USD) agar bisa dijumlah dalam Rupiah
const USD_TO_IDR = 16000

// Harga final per orang — SALINAN dari PRICE_TABLE di src/pages/competition/delegates.js.
// Kalau harga di delegates.js berubah, ubah juga di sini.
const FINAL_PRICE_TABLE = {
    'Full Hospitality':        { 'Bank Mandiri': 700000, 'Bank BCA': 700000, 'Gopay': 700000, 'Paypal': 55 },
    'Excluding Accommodation': { 'Bank Mandiri': 400000, 'Bank BCA': 400000, 'Gopay': 400000, 'Paypal': 30 }
}

// Pilihan status di dropdown
// Registrasi: nilai sama dengan yang dipakai versi lama dan halaman lain
const REG_STATUSES = [
    { value: 'pending_verification', label: 'Pending' },
    { value: 'verified',             label: 'Verified' }
]
const FINAL_STATUSES = [
    { value: 'pending',               label: 'Pending' },
    { value: 'verified',              label: 'Verified' }
]
// Kloter registrasi yang bisa dipilih Treasury (harga dari registration-pricing.js)
const TIER_OPTIONS = Object.entries(REGISTRATION_TIERS).map(([value, t]) => ({
    value, label: t.tier.replace(' Registration', ''), amount: t.amount
}))

// =====================================================================
//   HELPERS
// =====================================================================
const esc = (value) => {
    if (value === undefined || value === null || value === '') return '-'
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
}

const linkCell = (value, label = 'View') => {
    return privateStorageLink(value, label) || '-'
}
const memberNames = (team) => {
    const members = Array.isArray(team.members) ? team.members : []
    if (members.length === 0) return '-'
    return members.map((m, i) => `<div>${i + 1}. ${esc(fullName(m))}</div>`).join('')
}

const toDate = (ts) => {
    if (!ts) return null
    const dt = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts)
    return isNaN(dt) ? null : dt
}

const formatDate = (ts) => {
    const dt = toDate(ts)
    return dt ? dt.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-'
}

const rupiah = (n) => Math.round(n).toLocaleString('id-ID')

const fullName = (p) => [p?.firstName, p?.lastName].filter(Boolean).join(' ') || '-'

// Field registrasi di dokumen Team (sama dengan treasury.js versi 2026):
//   join_on            : Timestamp tanggal daftar
//   payment.proofUrl   : link bukti bayar registrasi
//   payment.uploadedAt : waktu bukti diunggah
//   payment_status     : "pending_verification" | "verified"
const joinedAtOf = (t) => t.join_on ?? t.createdAt ?? null
const regProofOf = (t) => t.payment?.proofUrl ?? null
const regStatusOf = (t) => String(t.payment_status ?? 'pending_verification').toLowerCase()

const CompetitionFullName = {
    'business case': 'Business Case Competition',
    'geothermal development plan': 'Geothermal Development Plan Competition',
    'paper and poster': 'Paper and Poster Competition',
    'oil rig design': 'Oil Rig Design Competition',
    'smart competition': 'Smart Competition',
    'mud inovation': 'Mud Innovation Competition',
    'plan of development': 'Plan of Development Competition',
    'well design': 'Well Design Competition',
    'hackaton': 'Hackathon Competition'
}
const competitionName = (t) => {
    const key = String(t.competition ?? '').trim().toLowerCase()
    return CompetitionFullName[key] ?? t.competition ?? '-'
}
const finalStatusOf = (t) => String(t.final_reg?.paymentStatus ?? 'pending').toLowerCase()

// Kloter yang dibayar tim:
// 1. payment_tier yang dipilih Treasury di tab Verification, kalau ada;
// 2. kalau belum pernah dipilih, kloter sesuai tanggal daftar (join_on);
// 3. cadangan terakhir: payment_amount yang tercatat saat registrasi.
const tierFromAmount = (amount) =>
    Object.keys(REGISTRATION_TIERS).find(k => REGISTRATION_TIERS[k].amount === amount) ?? null

const tierOf = (t) => {
    if (REGISTRATION_TIERS[t.payment_tier]) return t.payment_tier
    return registrationTierAt(toDate(joinedAtOf(t))) ?? tierFromAmount(t.payment_amount)
}

const isEarlyBird = (t) => {
    const tier = tierOf(t)
    return tier ? tier === 'early_bird' : null
}

const regFeeOf = (t) => {
    const tier = tierOf(t)
    if (tier) return REGISTRATION_TIERS[tier].amount
    if (typeof t.payment_amount === 'number') return t.payment_amount
    return null
}

// Uang final yang sudah DIVERIFIKASI untuk satu tim (IDR).
// - verified : harga tiap orang
const finalPersonPrice = (person) => {
    const raw = FINAL_PRICE_TABLE[person?.hospitality]?.[person?.paymentMethod]
    if (typeof raw !== 'number') return 0
    return person.paymentMethod === 'Paypal' ? raw * USD_TO_IDR : raw
}

const finalFeeOf = (t) => {
    const fr = t.final_reg
    if (!fr || finalStatusOf(t) !== 'verified') return 0
    const people = [fr.leader, ...(Array.isArray(fr.members) ? fr.members : [])].filter(Boolean)
    return people.reduce((sum, p) => sum + finalPersonPrice(p), 0)
}

const tierLabel = (tier) => TIER_OPTIONS.find(o => o.value === tier)?.label ?? '-'

const tierSelect = (t, current) => `
    <select class="form-select form-select-sm tr-tier-select" data-team-id="${esc(t.id)}" data-kind="tier" aria-label="Kloter registrasi ${esc(t.teamName)}">
        ${current ? '' : '<option value="" selected disabled>Pilih</option>'}
        ${TIER_OPTIONS.map(o => `<option value="${o.value}" ${o.value === current ? 'selected' : ''}>${o.label} (Rp ${rupiah(o.amount)})</option>`).join('')}
    </select>
`

const regStatusClass = (v) => v === 'verified' ? 'bg-success' : v === 'rejected' ? 'bg-danger' : 'bg-warning'
const finalStatusClass = (v) => v === 'verified' ? 'bg-success' : 'bg-warning'

const statusSelect = (options, current, extraAttrs, clsFn) => `
    <select class="form-select form-select-sm ${clsFn(current)}" ${extraAttrs}>
        ${options.map(o => `<option value="${o.value}" ${o.value === current ? 'selected' : ''}>${o.label}</option>`).join('')}
    </select>
`

const showTableMessage = (tbody, colspan, message) => {
    if (!tbody) return
    tbody.innerHTML = `<tr><td colspan="${colspan}" class="text-center py-4">${esc(message)}</td></tr>`
}

const setText = (el, text) => { if (el) el.textContent = text }

const sortByJoined = (a, b) => {
    const da = toDate(joinedAtOf(a))?.getTime() ?? Infinity
    const db = toDate(joinedAtOf(b))?.getTime() ?? Infinity
    return da - db
}

// Tim tanpa tanggal daftar selalu di paling bawah, apa pun arah urutannya
const sortByJoinedDesc = (a, b) => {
    const da = toDate(joinedAtOf(a))?.getTime() ?? -Infinity
    const db = toDate(joinedAtOf(b))?.getTime() ?? -Infinity
    return db - da
}
const pendingFirst = (a, b) => (regStatusOf(a) === 'verified') - (regStatusOf(b) === 'verified')

// Pilihan urutan di toolbar tabel
const SORTERS = {
    'pending-first': (a, b) => pendingFirst(a, b) || sortByJoined(a, b),
    'joined-asc': sortByJoined,
    'joined-desc': sortByJoinedDesc
}

// Saring (search) lalu urutkan sesuai toolbar
const applyView = (teams, searchEl, sortEl, fallbackSort) => {
    const query = searchEl?.value ?? ''
    const filtered = query.trim()
        ? teams.filter(t => matchesSearch(teamSearchText(t, competitionName(t)), query))
        : teams
    return [...filtered].sort(SORTERS[sortEl?.value] ?? SORTERS[fallbackSort])
}

// =====================================================================
//   ELEMENTS & STATE
// =====================================================================
const el = {
    totalRegFee:    document.getElementById('total-reg-fee'),
    totalFinFee:    document.getElementById('total-fin-fee'),
    totalIncome:    document.getElementById('total-income'),
    verifiedTeams:  document.getElementById('verified-teams'),
    unverifiedTeams:document.getElementById('unverified-teams'),
    totalReg:       document.getElementById('total-reg'),
    regDetailList:  document.getElementById('treasury-reg-detail-list'),
    regDetailFoot:  document.getElementById('treasury-reg-detail-foot'),
    regDetailExcel: document.getElementById('treasury-reg-detail-excel'),
    regDetailSearch:document.getElementById('treasury-reg-detail-search'),
    regDetailSort:  document.getElementById('treasury-reg-detail-sort'),
    regSearch:      document.getElementById('treasury-reg-search'),
    regSort:        document.getElementById('treasury-reg-sort'),
    regForm:        document.getElementById('treasury-privilage'),
    regList:        document.getElementById('treasury-team-list'),
    finalForm:      document.getElementById('treasury-privilage-final'),
    finalList:      document.getElementById('treasury-final-team-list'),
    historyList:    document.getElementById('treasury-history-list'),
    logoutBtn:      document.getElementById('logout-btn')
}

const REG_COLS = 10
const REG_DETAIL_COLS = 7
const FINAL_COLS = 9

let unsubscribeTeams = null
let latestTeams = []

// Perubahan yang belum disimpan (teamId -> status baru).
// Disimpan terpisah supaya pilihan dropdown tidak hilang saat data Firestore berubah.
const pendingReg = new Map()
const pendingTier = new Map()
const pendingFinal = new Map()
const hasPending = () => pendingReg.size || pendingTier.size || pendingFinal.size

// =====================================================================
//   AUTH
// =====================================================================
onAuthStateChanged(AUTH, async (user) => {
    document.body.style.visibility = 'hidden'
    let claims = null
    try {
        claims = user ? await getRoleClaims(user) : null
    } catch (error) {
        console.error('Cannot verify treasury access', error)
        window.location.replace('../login.html')
        return
    }
    if (claims?.role !== 'treasury') {
        if (unsubscribeTeams) { unsubscribeTeams(); unsubscribeTeams = null }
        window.location.replace('../login.html')
        return
    }
    document.body.style.visibility = 'visible'
    if (!unsubscribeTeams) {
        showTableMessage(el.regList, REG_COLS, 'Loading data...')
        showTableMessage(el.regDetailList, REG_DETAIL_COLS, 'Loading data...')
        showTableMessage(el.finalList, FINAL_COLS, 'Loading data...')
        unsubscribeTeams = onSnapshot(collection(DB, 'Team'), (snap) => {
            latestTeams = withoutDemoTeams(snap.docs).map(d => ({ id: d.id, ...d.data() }))
            renderAll()
        }, (err) => {
            console.error('Cannot read Team collection', err)
            const msg = err.code === 'permission-denied'
                ? 'Akun ini tidak punya izin membaca data tim.'
                : 'Gagal memuat data tim. Coba muat ulang halaman.'
            showTableMessage(el.regList, REG_COLS, msg)
            showTableMessage(el.regDetailList, REG_DETAIL_COLS, msg)
            showTableMessage(el.finalList, FINAL_COLS, msg)
        })
    }
})

function renderAll() {
    renderDashboard(latestTeams)
    renderVerification(latestTeams)
    renderFinal(latestTeams)
    renderHistory(latestTeams)
}

// =====================================================================
//   DASHBOARD
// =====================================================================
function renderDashboard(teams) {
    const verified = teams.filter(t => regStatusOf(t) === 'verified')

    // Total registrasi: hanya kalau biaya tiap tim terverifikasi diketahui
    const regFees = verified.map(regFeeOf)
    const regKnown = regFees.every(f => typeof f === 'number')
    const regTotal = regKnown ? regFees.reduce((a, b) => a + b, 0) : null
    if (!regKnown && verified.length > 0) {
        console.warn('Biaya registrasi belum tersedia untuk sebagian tim.')
    }

    const finTotal = teams.reduce((sum, t) => sum + finalFeeOf(t), 0)

    setText(el.totalRegFee, regTotal === null ? '-' : rupiah(regTotal))
    setText(el.totalFinFee, rupiah(finTotal))
    setText(el.totalIncome, rupiah((regTotal ?? 0) + finTotal))
    setText(el.verifiedTeams, String(verified.length))
    setText(el.unverifiedTeams, String(teams.length - verified.length))
    setText(el.totalReg, String(teams.length))

    renderRegDetail(verified)
}

const regDetailRows = (verified) => applyView(verified, el.regDetailSearch, el.regDetailSort, 'joined-asc')

// Rincian nominal registrasi per tim terverifikasi, sesuai kloter di tab Verification
function renderRegDetail(verified) {
    if (!el.regDetailList) return
    if (verified.length === 0) {
        showTableMessage(el.regDetailList, REG_DETAIL_COLS, 'Belum ada tim terverifikasi.')
        if (el.regDetailFoot) el.regDetailFoot.innerHTML = ''
        return
    }

    const rows = regDetailRows(verified)
    const filtered = rows.length !== verified.length
    if (rows.length === 0) {
        showTableMessage(el.regDetailList, REG_DETAIL_COLS, 'No teams match your search.')
        if (el.regDetailFoot) el.regDetailFoot.innerHTML = ''
        return
    }
    el.regDetailList.innerHTML = rows.map((t, i) => {
        const fee = regFeeOf(t)
        const edited = REGISTRATION_TIERS[t.payment_tier] ? '' : ' <small class="text-muted">(auto)</small>'
        return `
            <tr>
                <td>${i + 1}</td>
                <td>${esc(t.teamName)}</td>
                <td>${esc(t.leader?.university)}</td>
                <td>${esc(competitionName(t))}</td>
                <td>${formatDate(joinedAtOf(t))}</td>
                <td>${esc(tierLabel(tierOf(t)))}${edited}</td>
                <td class="text-end text-nowrap">${typeof fee === 'number' ? `Rp ${rupiah(fee)}` : '-'}</td>
            </tr>
        `
    }).join('')

    if (!el.regDetailFoot) return
    const summary = TIER_OPTIONS.map(o => {
        const teams = rows.filter(t => tierOf(t) === o.value)
        return { ...o, count: teams.length, subtotal: teams.length * o.amount }
    })
    const total = rows.reduce((sum, t) => sum + (regFeeOf(t) ?? 0), 0)
    el.regDetailFoot.innerHTML = summary.map(s => `
        <tr class="tr-detail-sub">
            <td colspan="${REG_DETAIL_COLS - 2}" class="text-end">${esc(s.label)} &times; ${s.count} teams (Rp ${rupiah(s.amount)})</td>
            <td></td>
            <td class="text-end text-nowrap">Rp ${rupiah(s.subtotal)}</td>
        </tr>
    `).join('') + `
        <tr class="tr-detail-total">
            <td colspan="${REG_DETAIL_COLS - 1}" class="text-end">Total Registration Fee (${rows.length} teams${filtered ? `, filtered from ${verified.length}` : ''})</td>
            <td class="text-end text-nowrap">Rp ${rupiah(total)}</td>
        </tr>
    `
}

// Unduh rincian nominal registrasi sebagai Excel.
// Dibangun dari data (bukan dari tabel HTML) supaya kolom nominal berupa angka
// yang bisa langsung dijumlah/difilter di Excel.
function downloadRegDetailExcel() {
    const XLSX = window.XLSX
    if (!XLSX) {
        alert('Library Excel belum termuat. Periksa koneksi lalu muat ulang halaman.')
        return
    }
    // Ikut search & urutan yang sedang tampil di tabel
    const rows = regDetailRows(latestTeams.filter(t => regStatusOf(t) === 'verified'))
    if (rows.length === 0) {
        alert('Tidak ada tim terverifikasi untuk diunduh (cek kata kunci search).')
        return
    }

    const header = ['No.', 'Team Name', 'Team Leader', 'University', 'Competition', 'Join On',
        'Registration Tier', 'Tier Source', 'Amount (IDR)', 'Verified By', 'Verified At']
    const body = rows.map((t, i) => [
        i + 1,
        t.teamName ?? '',
        fullName(t.leader),
        t.leader?.university ?? '',
        competitionName(t),
        toDate(joinedAtOf(t)) ?? '',
        tierLabel(tierOf(t)),
        REGISTRATION_TIERS[t.payment_tier] ? 'Edited by Treasury' : 'Auto (registration date)',
        regFeeOf(t) ?? '',
        t.payment_verified_by ?? '',
        toDate(t.payment_verified_at) ?? ''
    ])
    const total = rows.reduce((sum, t) => sum + (regFeeOf(t) ?? 0), 0)
    const detail = XLSX.utils.aoa_to_sheet([header, ...body, [], ['', '', '', '', '', '', '', 'TOTAL', total]], { cellDates: true })

    const summaryRows = TIER_OPTIONS.map(o => {
        const count = rows.filter(t => tierOf(t) === o.value).length
        return [o.label, o.amount, count, count * o.amount]
    })
    const summary = XLSX.utils.aoa_to_sheet([
        ['Registration Tier', 'Price (IDR)', 'Teams', 'Subtotal (IDR)'],
        ...summaryRows,
        ['TOTAL', '', rows.length, total]
    ])

    // Format angka & tanggal agar mudah dibaca
    const range = (ws) => XLSX.utils.decode_range(ws['!ref'])
    const formatCol = (ws, col, fmt) => {
        for (let r = 1; r <= range(ws).e.r; r++) {
            const cell = ws[XLSX.utils.encode_cell({ r, c: col })]
            if (cell && (cell.t === 'n' || cell.t === 'd')) cell.z = fmt
        }
    }
    formatCol(detail, 5, 'dd mmm yyyy hh:mm')
    formatCol(detail, 8, '#,##0')
    formatCol(detail, 10, 'dd mmm yyyy hh:mm')
    formatCol(summary, 1, '#,##0')
    formatCol(summary, 3, '#,##0')
    detail['!cols'] = [6, 28, 26, 34, 36, 18, 20, 24, 14, 30, 18].map(wch => ({ wch }))
    summary['!cols'] = [22, 14, 8, 16].map(wch => ({ wch }))

    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, detail, 'Registration Detail')
    XLSX.utils.book_append_sheet(workbook, summary, 'Summary per Tier')
    XLSX.writeFile(workbook, `Registration_Payment_IPFEST2027_${new Date().toISOString().slice(0, 10)}.xlsx`)
}

el.regDetailExcel?.addEventListener('click', downloadRegDetailExcel)

// Toolbar search & sort: render ulang dari data terakhir (pilihan dropdown yang belum disimpan tetap ada)
const rerenderDetail = () => renderRegDetail(latestTeams.filter(t => regStatusOf(t) === 'verified'))
const rerenderVerification = () => renderVerification(latestTeams)
el.regDetailSearch?.addEventListener('input', rerenderDetail)
el.regDetailSort?.addEventListener('change', rerenderDetail)
el.regSearch?.addEventListener('input', rerenderVerification)
el.regSort?.addEventListener('change', rerenderVerification)

// =====================================================================
//   VERIFICATION (pembayaran registrasi)
// =====================================================================
function renderVerification(teams) {
    if (!el.regList) return
    if (teams.length === 0) {
        showTableMessage(el.regList, REG_COLS, 'Belum ada tim yang terdaftar.')
        return
    }

    // Default: yang belum verified di atas, lalu urut tanggal daftar
    const sorted = applyView(teams, el.regSearch, el.regSort, 'pending-first')
    if (sorted.length === 0) {
        showTableMessage(el.regList, REG_COLS, 'No teams match your search.')
        return
    }

    const fragment = document.createDocumentFragment()
    sorted.forEach((t, i) => {
        const current = pendingReg.get(t.id) ?? regStatusOf(t)
        const tier = pendingTier.get(t.id) ?? tierOf(t)
        const row = document.createElement('tr')
        if (pendingReg.has(t.id) || pendingTier.has(t.id)) row.classList.add('tr-dirty')
        row.innerHTML = `
            <td>${i + 1}</td>
            <td>${esc(t.teamName)}</td>
            <td>${esc(fullName(t.leader))}</td>
            <td>${memberNames(t)}</td>
            <td>${esc(t.leader?.university)}</td>
            <td>${esc(competitionName(t))}</td>
            <td>${formatDate(joinedAtOf(t))}</td>
            <td>${tierSelect(t, tier)}</td>
            <td>${linkCell(regProofOf(t))}</td>
            <td>${statusSelect(REG_STATUSES, current, `data-team-id="${esc(t.id)}" data-kind="reg"`, regStatusClass)}</td>
        `
        fragment.appendChild(row)
    })
    el.regList.replaceChildren(fragment)
}

// =====================================================================
//   FINAL (pembayaran final, satu baris per orang)
// =====================================================================
function renderFinal(teams) {
    if (!el.finalList) return
    const finalTeams = teams.filter(t => t.final_reg).sort((a, b) => {
        const order = (t) => ({ pending: 0, verified: 1 }[finalStatusOf(t)] ?? 0)
        return order(a) - order(b) || String(a.teamName ?? '').localeCompare(String(b.teamName ?? ''))
    })

    if (finalTeams.length === 0) {
        showTableMessage(el.finalList, FINAL_COLS, 'Belum ada tim yang mengirim pembayaran final.')
        return
    }

    const fragment = document.createDocumentFragment()
    finalTeams.forEach((t, i) => {
        const fr = t.final_reg
        const teamMembers = Array.isArray(t.members) ? t.members : []
        const payMembers = Array.isArray(fr.members) ? fr.members : []
        const people = [
            { role: 'Leader', name: fullName(t.leader), pay: fr.leader || {} },
            ...payMembers.map((m, idx) => ({ role: 'Member', name: fullName(teamMembers[idx]), pay: m || {} }))
        ]
        const span = people.length
        const current = pendingFinal.get(t.id) ?? finalStatusOf(t)

        people.forEach((p, pi) => {
            const row = document.createElement('tr')
            if (pendingFinal.has(t.id)) row.classList.add('tr-dirty')
            if (pi === 0) row.classList.add('tr-team-start')

            const personCells = `
                <td>${esc(p.pay.paymentMethod)}</td>
                <td><span class="d-block">${esc(p.name)}</span><small class="text-muted">${p.role}</small></td>
                <td>${linkCell(p.pay.paymentProof, 'Proof')}</td>
                <td>${esc(p.pay.hospitality)}</td>
            `

            row.innerHTML = pi === 0
                ? `
                    <td rowspan="${span}">${i + 1}</td>
                    <td rowspan="${span}">${esc(t.teamName)}</td>
                    <td rowspan="${span}">${esc(t.leader?.university)}</td>
                    <td rowspan="${span}">${esc(competitionName(t))}</td>
                    ${personCells}
                    <td rowspan="${span}">${statusSelect(FINAL_STATUSES, current, `data-team-id="${esc(t.id)}" data-kind="final"`, finalStatusClass)}</td>
                `
                : personCells

            fragment.appendChild(row)
        })
    })
    el.finalList.replaceChildren(fragment)
}

// =====================================================================
//   HISTORY (tab sedang dinonaktifkan di HTML, tapi tetap diisi)
// =====================================================================
function renderHistory(teams) {
    if (!el.historyList) return
    const verified = teams.filter(t => regStatusOf(t) === 'verified').sort(sortByJoined)
    if (verified.length === 0) {
        showTableMessage(el.historyList, 5, 'Belum ada tim terverifikasi.')
        return
    }
    el.historyList.innerHTML = verified.map((t, i) => `
        <tr>
            <td>${i + 1}</td>
            <td>${esc(t.teamName)}</td>
            <td>${esc(t.leader?.university)}</td>
            <td>${esc(competitionName(t))}</td>
            <td>${formatDate(joinedAtOf(t))}</td>
        </tr>
    `).join('')
}

// =====================================================================
//   INTERAKSI: ubah dropdown status
// =====================================================================
function handleStatusChange(e) {
    const select = e.target.closest('select[data-team-id]')
    if (!select) return
    const id = select.dataset.teamId
    const kind = select.dataset.kind
    const team = latestTeams.find(t => t.id === id)
    if (!team) return

    if (kind === 'tier') {
        if (select.value === tierOf(team)) pendingTier.delete(id)
        else pendingTier.set(id, select.value)
        select.closest('tr').classList.toggle('tr-dirty', pendingReg.has(id) || pendingTier.has(id))
        return
    }

    const original = kind === 'final' ? finalStatusOf(team) : regStatusOf(team)
    const map = kind === 'final' ? pendingFinal : pendingReg
    const clsFn = kind === 'final' ? finalStatusClass : regStatusClass

    if (select.value === original) map.delete(id)
    else map.set(id, select.value)

    select.classList.remove('bg-success', 'bg-danger', 'bg-warning', 'bg-info')
    select.classList.add(clsFn(select.value))

    // Tandai semua baris milik tim ini (tabel final punya beberapa baris per tim)
    const firstRow = select.closest('tr')
    const rows = [firstRow]
    let next = firstRow.nextElementSibling
    while (next && !next.classList.contains('tr-team-start') && kind === 'final') {
        rows.push(next)
        next = next.nextElementSibling
    }
    rows.forEach(r => r.classList.toggle('tr-dirty', map.has(id) || (kind === 'reg' && pendingTier.has(id))))
}

el.regList?.addEventListener('change', handleStatusChange)
el.finalList?.addEventListener('change', handleStatusChange)

// =====================================================================
//   SIMPAN
// =====================================================================
// Gabungkan perubahan status & kloter per tim (server menolak teamId ganda)
function buildUpdates(label) {
    if (label === 'final') {
        return [...pendingFinal].map(([teamId, status]) => ({ teamId, status, kind: 'final' }))
    }
    const ids = new Set([...pendingReg.keys(), ...pendingTier.keys()])
    return [...ids].map(teamId => ({
        teamId,
        kind: 'registration',
        ...(pendingReg.has(teamId) && { status: pendingReg.get(teamId) }),
        ...(pendingTier.has(teamId) && { tier: pendingTier.get(teamId) })
    }))
}

// Pesan sesuai kode error callable, supaya penyebabnya jelas (bukan selalu "cek koneksi")
function saveErrorMessage(err) {
    const code = String(err?.code ?? '').replace(/^functions\//, '')
    const messages = {
        'permission-denied': 'Gagal menyimpan: akun ini tidak punya role treasury.',
        'unauthenticated': 'Gagal menyimpan: sesi login berakhir. Silakan log in ulang.',
        'invalid-argument': 'Gagal menyimpan: server menolak data perubahan. Kemungkinan Cloud Function updatePaymentVerifications belum diperbarui (belum mendukung perubahan kloter).',
        'not-found': 'Gagal menyimpan: salah satu tim tidak ditemukan (mungkin sudah dihapus). Muat ulang halaman.',
        'unavailable': 'Gagal menyimpan: server tidak dapat dihubungi. Periksa koneksi lalu coba lagi.'
    }
    return messages[code] ?? `Gagal menyimpan (${code || 'unknown'}). Coba lagi atau hubungi admin web.`
}

async function saveChanges(form, maps, label) {
    const btn = form.querySelector('button[type="submit"]')
    const updates = buildUpdates(label)
    if (updates.length === 0) {
        alert('Tidak ada perubahan untuk disimpan.')
        return
    }
    if (!confirm(`Simpan perubahan ${label} untuk ${updates.length} tim?`)) return

    const oldHtml = btn?.innerHTML
    if (btn) { btn.disabled = true; btn.innerHTML = 'Saving...' }

    try {
        await httpsCallable(FUNCTIONS, 'updatePaymentVerifications')({ updates })
        maps.forEach(m => m.clear())
        renderAll()
        alert('✅ Perubahan tersimpan.')
    } catch (err) {
        console.error('Save failed', err)
        alert(saveErrorMessage(err))
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = oldHtml }
    }
}

el.regForm?.addEventListener('submit', (e) => {
    e.preventDefault()
    saveChanges(el.regForm, [pendingReg, pendingTier], 'registrasi')
})

el.finalForm?.addEventListener('submit', (e) => {
    e.preventDefault()
    saveChanges(el.finalForm, [pendingFinal], 'final')
})

// =====================================================================
//   CEGAH KEHILANGAN PERUBAHAN & LOG OUT
// =====================================================================
window.addEventListener('beforeunload', (e) => {
    if (hasPending()) {
        e.preventDefault()
        e.returnValue = ''
    }
})

el.logoutBtn?.addEventListener('click', () => {
    if (hasPending() &&
        !confirm('Ada perubahan yang belum disimpan. Tetap log out?')) return
    pendingReg.clear()
    pendingTier.clear()
    pendingFinal.clear()
    if (unsubscribeTeams) { unsubscribeTeams(); unsubscribeTeams = null }
    signOut(AUTH)
        .then(() => { window.location.href = '../login.html' })
        .catch((err) => { console.error('Cannot log out user', err) })
})

// Diekspor hanya untuk pengujian
export { finalFeeOf, regFeeOf, isEarlyBird, tierOf }
