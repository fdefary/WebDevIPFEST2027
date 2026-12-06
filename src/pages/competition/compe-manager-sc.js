import { onAuthStateChanged, signOut } from "firebase/auth";

import {
	collection, doc, onSnapshot,
	query, where,
	getDocs
} from 'firebase/firestore'

import { ref, uploadBytesResumable } from 'firebase/storage'
import { httpsCallable } from 'firebase/functions'

import { DB, AUTH, STORAGE, FUNCTIONS } from '../../app/index.js'

import { setToastAlert } from '../../shared/alert.js'
import { getRoleClaims } from '../../shared/role-claims.js'
import { withoutDemoTeams } from '../../shared/demo-team.js'
import { setupManagerTeamControls } from '../../shared/manager-team-controls.js'
import { privateStorageLink } from '../../shared/private-download.js'
import { TEAM_DOCUMENTS } from '../../shared/team-documents.js'

// =========================
// Manager Mapping
// =========================
const managerName = document.querySelector("#manager-name");
const managerCompetition = document.querySelector("#manager-competition");

const compeManagerEmail = {
    "smart competition": {
        name: "Mujib",
        label: "Smart Competition",
        firestoreValue: "smart competition"
    }
};

// =========================
// Identify Logged-in Manager
// =========================
let switchCompetition = null;

const escapeHTML = (value) => String(value ?? "-").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const teamDocumentCells = (team, span) => TEAM_DOCUMENTS
    .map(({ field }) => `<td rowspan="${span}">${privateStorageLink(team.teamDocuments?.[field], 'VIEW FILE', 'btn-view-file') || '-'}</td>`)
    .join('')

onAuthStateChanged(AUTH, async (user) => {
    if (!user) return (window.location.href = "../../login.html");

    const claims = await getRoleClaims(user)
    const manager = claims.role === 'competition_manager' && claims.competition === 'smart competition'
        ? Object.values(compeManagerEmail).find((m) => m.firestoreValue === claims.competition)
        : null

    if (!manager) {
        window.location.href = "../../login.html";
        return;
    }

    // Set UI + variabel
    switchCompetition = manager.firestoreValue;
    managerName.textContent = manager.name;
    managerCompetition.textContent = manager.label;
});

// =========================
// Logout
// =========================
const logoutBtn = document.querySelector("#logout-btn")

logoutBtn.addEventListener('click', () => {
	signOut(AUTH)
		.then(() => {
			console.log("log out btn clicked")
			window.location.href = '../../login.html'
		})
		.catch((err) => console.log("Cannot log out user", err))
})

// =========================
// Database Listener
// =========================
const delRelList = document.getElementById("delrel-team-list")

let SCTeam = null

const selectionList = document.getElementById("del-selection-list-prelim");
const selectionPagination = document.getElementById("selection-pagination");
const selectionPageInfo = document.getElementById("selection-page-info");
const selectionPagePrev = document.getElementById("selection-page-prev");
const selectionPageNext = document.getElementById("selection-page-next");
const SELECTION_PAGE_SIZE = 20;
let selectionTeams = [];
let selectionPage = 1;

selectionPagePrev.addEventListener("click", () => {
    selectionPage--;
    renderSelectionPage();
});
selectionPageNext.addEventListener("click", () => {
    selectionPage++;
    renderSelectionPage();
});

const waitCompetition = setInterval(() => {
    if (!switchCompetition) return;

    clearInterval(waitCompetition);

    SCTeam = query(collection(DB, 'Team'), where('competition', '==', switchCompetition));

    onSnapshot(SCTeam, (snap) => {
        const teamDocs = withoutDemoTeams(snap.docs);

        selectionTeams = teamDocs;
        selectionPage = Math.min(selectionPage, Math.max(1, Math.ceil(selectionTeams.length / SELECTION_PAGE_SIZE)));

        latestTeams = teamDocs.map((d) => ({ id: d.id, ...d.data() }));
        renderDatabase(latestTeams);
        renderSelectionPage();
    });
}, 100);


// =========================
// Render Table
// ===============================


// Pencarian, filter, dan urutan tab Database. Download Excel ikut hasil filter.
const DB_COLS = 22
let latestTeams = null // null sampai data pertama masuk
const dbControls = setupManagerTeamControls(() => { if (latestTeams) renderDatabase(latestTeams) })

const personCells = (p = {}, isLeader = false) => `
    <td>${escapeHTML(p.firstName)}${isLeader ? ' <span class="cm-leader-tag">Leader</span>' : ''}</td>
    <td>${escapeHTML(p.lastName)}</td>
    <td>${escapeHTML(p.gender ?? p.sex)}</td>
    <td>${escapeHTML(p.major)}</td>
    <td>${escapeHTML(p.batch)}</td>
    <td>${escapeHTML(p.idCard)}</td>
    <td>${escapeHTML(p.studentId)}</td>
    <td>${escapeHTML(p.phoneNo)}</td>
    <td>${escapeHTML(p.email)}</td>
`

const showDbMessage = (message) => {
    delRelList.innerHTML = `<tr><td colspan="${DB_COLS}" class="text-center py-4">${escapeHTML(message)}</td></tr>`
}

function renderDatabase(allTeams) {
    const teams = dbControls.apply(allTeams)
    if (allTeams.length === 0) return showDbMessage('Belum ada tim yang terdaftar di kompetisi ini.')
    if (teams.length === 0) return showDbMessage('Tidak ada tim yang cocok dengan pencarian atau filter.')

    const fragment = document.createDocumentFragment()
    teams.forEach((team, i) => {
        const members = Array.isArray(team.members) ? team.members : []
        const span = members.length + 1

        const leaderRow = document.createElement("tr")
        leaderRow.className = "cm-leader-row"
        leaderRow.innerHTML = `
            <td class="cm-team-cell" rowspan="${span}">${i + 1}</td>
            <td class="cm-team-cell" rowspan="${span}">${escapeHTML(team.teamName)}</td>
            <td class="cm-team-cell" rowspan="${span}">${escapeHTML(team.leader?.university)}</td>
            <td class="cm-team-cell" rowspan="${span}">${dbControls.registeredCell(team)}</td>
            <td class="cm-team-cell" rowspan="${span}">${dbControls.paymentCell(team)}</td>
            <td class="cm-team-cell" rowspan="${span}">${dbControls.emailCell(team)}</td>
            <td class="cm-team-cell" rowspan="${span}">${span}</td>
            ${personCells(team.leader, true)}
            ${teamDocumentCells(team, span)}
        `
        fragment.appendChild(leaderRow)

        members.forEach(m => {
            const row = document.createElement("tr")
            row.innerHTML = personCells(m)
            fragment.appendChild(row)
        })
    })
    delRelList.replaceChildren(fragment)
}

// =========================
// Export XLSX
// =========================
const dbTable = document.getElementById("db-table")
const excelConvertBtn = document.getElementById("excel-convert")

excelConvertBtn.addEventListener("click", () => {
	const workbook = XLSX.utils.table_to_book(dbTable, { sheet: "DB" })
	XLSX.writeFile(workbook, "Delegates_DB.xlsx")
})


// =========================
// Function to Render Prelim Selection Row
// =========================
function renderSelectionPage() {
    const totalPages = Math.max(1, Math.ceil(selectionTeams.length / SELECTION_PAGE_SIZE));
    selectionPage = Math.min(Math.max(selectionPage, 1), totalPages);
    const start = (selectionPage - 1) * SELECTION_PAGE_SIZE;
    selectionList.replaceChildren();
    selectionTeams.slice(start, start + SELECTION_PAGE_SIZE).forEach((team, index) => {
        createPrelimSelectionRow(selectionList, team.id, start + index + 1, team.data(), selectionTeams.length);
    });
    selectionPagination.hidden = totalPages <= 1;
    selectionPagination.classList.toggle("d-flex", totalPages > 1);
    selectionPageInfo.textContent = `Page ${selectionPage} of ${totalPages}`;
    selectionPagePrev.disabled = selectionPage === 1;
    selectionPageNext.disabled = selectionPage === totalPages;
}

function createPrelimSelectionRow(tableElement, teamId, rowNo, teamData, totalTeams) {
    // Ambil data sub_preliminary (gunakan object kosong jika belum ada)
    const prelim = teamData.sub_preliminary || {};
    
    const finalStatus = prelim.final; // null (pending), true (passed), false (failed)
    const rankStatus = prelim.rank || 0; // default 0
    const scoreStatus = prelim.score !== undefined ? prelim.score : null;

    const row = document.createElement("tr");
    row.className = "align-middle";

    // --------------------------------------------------
    // 1. KOLOM NO & 2. KOLOM TEAM NAME/UNIV
    // --------------------------------------------------
    // Kita render string HTML statis untuk bagian yang tidak diedit
    const staticCols = `
        <th scope="row" class="text-center">${rowNo}</th>
        <td>
            <div class="fw-bold text-primary">${escapeHTML(teamData.teamName || "No Name")}</div>
            <div class="small text-muted">${escapeHTML(teamData.leader?.university)}</div>
        </td>
    `;
    row.innerHTML = staticCols;

    // --------------------------------------------------
    // 3. KOLOM FINAL (Dropdown: Pending, Failed, Passed)
    // --------------------------------------------------
    const finalTd = document.createElement("td");
    finalTd.className = "text-center";
    
    const finalSelect = document.createElement("select");
    const finalClass = (status) => status === true ? 'status-passed' : status === false ? 'status-failed' : 'status-pending';
    finalSelect.className = `form-select form-select-sm text-center fw-bold select-pill ${finalClass(finalStatus)}`;
    
    finalSelect.innerHTML = `
        <option value="pending" ${finalStatus === null || finalStatus === undefined ? "selected" : ""}>🕒 Pending</option>
        <option value="failed" ${finalStatus === false ? "selected" : ""}>✖ Failed</option>
        <option value="passed" ${finalStatus === true ? "selected" : ""}>✔ Passed</option>
    `;

    // Event Listener: Update Firestore saat diganti
    finalSelect.onchange = async (e) => {
        const val = e.target.value;
        const newStatus = val === "passed" ? true : (val === "failed" ? false : null);
        
        try {
            // Update Firestore
            await httpsCallable(FUNCTIONS, 'updateCompetitionResult')({ teamId, field: 'final', value: newStatus });
            // Update visual class tanpa reload
            e.target.className = `form-select form-select-sm text-center fw-bold select-pill ${finalClass(newStatus)}`;
        } catch (err) {
            console.error("Error updating final status:", err);
            alert("Gagal mengupdate status.");
        }
    };
    finalTd.appendChild(finalSelect);
    row.appendChild(finalTd);

    // --------------------------------------------------
    // 4. KOLOM RANK (Dropdown: 1 - Total Teams)
    // --------------------------------------------------
    const rankTd = document.createElement("td");
    rankTd.className = "text-center";

    const rankSelect = document.createElement("select");
    rankSelect.className = "form-select form-select-sm text-center select-pill";
    
    // Opsi Default
    let rankOptions = `<option value="0" class="text-muted">- Rank -</option>`;
    
    // Loop untuk membuat opsi ranking sejumlah tim yang ada
    for (let i = 1; i <= totalTeams; i++) {
        rankOptions += `<option value="${i}" ${rankStatus === i ? "selected" : ""}>#${i}</option>`;
    }
    rankSelect.innerHTML = rankOptions;

    // Event Listener: Update Firestore
    rankSelect.onchange = async (e) => {
        const val = parseInt(e.target.value);
        const newRank = val === 0 ? null : val;

        try {
            await httpsCallable(FUNCTIONS, 'updateCompetitionResult')({ teamId, field: 'rank', value: newRank });
        } catch (err) {
            console.error("Error updating rank:", err);
        }
    };
    rankTd.appendChild(rankSelect);
    row.appendChild(rankTd);

    // --------------------------------------------------
    // 5. KOLOM SCORE (Input: 0 - 250)
    // --------------------------------------------------
    const scoreTd = document.createElement("td");
    scoreTd.className = "text-center";

    const scoreInput = document.createElement("input");
    scoreInput.type = "number";
    scoreInput.className = "form-control form-control-sm text-center fw-bold text-primary";
    scoreInput.placeholder = "0.00";
    scoreInput.min = "0";
    scoreInput.max = "250";
    scoreInput.step = "0.01"; // Support desimal

    // Set value jika ada di database
    if (scoreStatus !== null) {
        scoreInput.value = parseFloat(scoreStatus).toFixed(2);
    }

    // Event Listener: Update Firestore (menggunakan 'change' agar tidak spam saat mengetik)
    scoreInput.onchange = async (e) => {
        let val = e.target.value;

        // Jika dikosongkan manual, set null ke database
        if (val === "") {
            await httpsCallable(FUNCTIONS, 'updateCompetitionResult')({ teamId, field: 'score', value: null });
            return;
        }

        let floatVal = parseFloat(val);

        // Validasi Angka 0 - 250
        if (isNaN(floatVal) || floatVal < 0 || floatVal > 250) {
            alert("Score harus angka antara 0 - 250");
            e.target.value = scoreStatus !== null ? parseFloat(scoreStatus).toFixed(2) : ""; // Reset ke nilai lama
            return;
        }

        // Format tampilan di input jadi 2 desimal
        e.target.value = floatVal.toFixed(2);

        try {
            await httpsCallable(FUNCTIONS, 'updateCompetitionResult')({ teamId, field: 'score', value: floatVal });
        } catch (err) {
            console.error("Error updating score:", err);
        }
    };
    scoreTd.appendChild(scoreInput);
    row.appendChild(scoreTd);

    // Append baris ke tabel utama
    tableElement.appendChild(row);
}
