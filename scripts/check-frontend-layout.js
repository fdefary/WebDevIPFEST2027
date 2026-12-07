import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const config = readFileSync(path.join(root, 'webpack.config.babel.js'), 'utf8');
const srcRoot = path.join(root, 'src');
const bootstrap = readFileSync(path.join(srcRoot, 'app/bootstrap.js'), 'utf8');
const entries = [...config.matchAll(/:\s*['"](\.\/[^'"]+\.js)['"]/g)].map((match) => match[1]);

assert(entries.length > 0, 'Webpack must declare frontend entry points');
assert.deepEqual(readdirSync(srcRoot).filter((name) => name.endsWith('.js')), [], 'JavaScript source files must be grouped into subdirectories');
assert.match(config, /splitChunks:\s*argv\.mode\s*===\s*['"]development['"]\s*\?\s*false\s*:\s*\{\s*chunks:\s*['"]all['"],\s*maxSize:\s*200_000/s, 'Production builds must split oversized dependency chunks');
assert(!entries.some((entry) => entry.startsWith('./public/src/')), 'Webpack sources belong outside public/');
for (const entry of entries) {
  assert(statSync(path.resolve(root, entry)).isFile(), `Missing Webpack entry: ${entry}`);
}

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(fullPath) : entry.name.endsWith('.js') ? [fullPath] : [];
  });
}

for (const file of sourceFiles(srcRoot)) {
  const source = readFileSync(file, 'utf8');
  for (const [, imported] of source.matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/g)) {
    assert(statSync(path.resolve(path.dirname(file), imported)).isFile(), `Missing import in ${path.relative(root, file)}: ${imported}`);
  }
}

function htmlFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? htmlFiles(fullPath) : entry.name.endsWith('.html') ? [fullPath] : [];
  });
}

for (const file of htmlFiles(path.join(root, 'public'))) {
  assert(!/\bsrc\/[^"']+\.js/.test(readFileSync(file, 'utf8')), `HTML must load built bundles, not source: ${path.relative(root, file)}`);
}

const dynamicEntries = ['registration', 'login', 'resetPassword', 'treasury', 'delegates_relation', 'delegates', 'compe_manager', 'delegates_sc', 'compe_manager_sc', 'sc_prelim', 'sc_exam_admin', 'login_sc', 'ct_start', 'ct_finish', 'gi_start', 'gi_finish', 'event_attendance', 'merchandise', 'merchmanager', 'index'];
for (const entry of dynamicEntries) {
  assert.match(bootstrap, new RegExp(`${entry}:\\s*\\(\\)\\s*=>\\s*import\\(`), `${entry} must be dynamically loaded by the bootstrap`);
}
for (const file of htmlFiles(path.join(root, 'public'))) {
  const html = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  assert.doesNotMatch(html, /dist\/(?:index|registration|login|resetPassword|treasury|delegates_relation|delegates|compe_manager|delegates_sc|compe_manager_sc|sc_prelim|sc_exam_admin|login_sc|ct_start|ct_finish|gi_start|gi_finish|event_attendance|merchandise|merchmanager)\.bundle\.js/, `HTML must use the dynamic bootstrap: ${path.relative(root, file)}`);
  for (const [, entry] of html.matchAll(/src=["'][^"']*dist\/bootstrap\.bundle\.js["'][^>]*data-entry=["']([^"']+)["']/g)) {
    assert.ok(dynamicEntries.includes(entry), `Unknown bootstrap entry "${entry}" in ${path.relative(root, file)}`);
  }
}

const competitionManager = readFileSync(path.join(srcRoot, 'pages/competition/compe-manager.js'), 'utf8');
const standardManagerHtml = readFileSync(path.join(root, 'public/dashboard/compe-manager.html'), 'utf8');
assert.match(competitionManager, /query\(collection\(DB, 'Team'\), where\('competition', '==', manager\.competition\)\)/);
assert.match(competitionManager, /ref\(ref\(caseStorage, manager\.competition\), `\$\{Date\.now\(\)\}_\$\{file\.name\}`\)/);

const treasury = readFileSync(path.join(srcRoot, 'pages/dashboard/treasury.js'), 'utf8');
const treasuryHtml = readFileSync(path.join(root, 'public/dashboard/treasury.html'), 'utf8');
const delegatesRelation = readFileSync(path.join(srcRoot, 'pages/dashboard/delegates-relation.js'), 'utf8');
const delegatesRelationHtml = readFileSync(path.join(root, 'public/dashboard/delegates-relation.html'), 'utf8');
const delegatesRelationCss = readFileSync(path.join(root, 'public/static/css/delegates-relation-grand.css'), 'utf8');
const teamDocuments = readFileSync(path.join(srcRoot, 'shared/team-documents.js'), 'utf8');
assert.match(treasury, /onSnapshot\(collection\(DB, 'Team'\)/);
assert.match(delegatesRelation, /onSnapshot\(collection\(DB, 'Team'\)/);
assert.doesNotMatch(treasury, /deleteField|data-delete-final/, 'Treasury may verify, not delete final payment records');
assert.match(treasury, /httpsCallable\(FUNCTIONS, 'updatePaymentVerifications'\)/);
assert.match(competitionManager, /httpsCallable\(FUNCTIONS, 'updateCompetitionResult'\)/);
assert.match(competitionManager, /httpsCallable\(FUNCTIONS, 'publishCompetitionCase'\)/);
assert.match(treasury, /getRoleClaims\(user\)/);
assert.match(delegatesRelation, /getRoleClaims\(user\)/);
assert.match(delegatesRelationHtml, /<p class="cm-help"><span class="cm-leader-tag">Leader<\/span> menandai ketua tim\. Baris di bawahnya adalah anggota tim yang sama\.<\/p>/);
assert.match(delegatesRelation, /personCells\(leader,\s*fmt,\s*true\)/);
assert.match(delegatesRelation, /cm-leader-tag/);
assert.match(delegatesRelation, /cm-badge-pending/);
assert.match(delegatesRelationCss, /\.delrel-stage \.cm-help\s*\{/);
assert.match(delegatesRelationCss, /\.delrel-stage \.cm-leader-tag\s*\{/);
assert.match(delegatesRelationCss, /\.delrel-stage \.cm-badge-pending\s*\{/);
for (const [file, html] of [
  ['Competition Manager', standardManagerHtml],
  ['Smart Competition Manager', readFileSync(path.join(root, 'public/dashboard/smart-competition/manager.html'), 'utf8')]
]) {
  assert.doesNotMatch(html, /<th scope="col">(?:Twibbon|IG Following)<\/th>/, `${file} must not show the obsolete Twibbon or IG Following columns`);
}
for (const header of ['Student ID PDF', 'Twibbon PDF', 'Social Media Follow', 'Instagram Story Share', 'Like and Repost']) {
  assert.ok(standardManagerHtml.includes(`<th scope="col">${header}</th>`), `Competition Manager database must include ${header}`);
  assert.ok(delegatesRelationHtml.includes(`<th scope="col">${header}</th>`), `Delegates Relation database must include ${header}`);
}
for (const field of ['studentIdCardUrl', 'twibbonUrl', 'socialMediaFollowUrl', 'instagramStoryShareUrl', 'likeAndRepostUrl', 'broadcastPosterUrl']) {
  assert.ok(teamDocuments.includes(`field: '${field}'`), `Team document manifest must include ${field}`);
}
assert.match(competitionManager, /team\.teamDocuments\?\.\[field\]/, 'Competition Manager must link team document paths');
assert.match(delegatesRelation, /team\.teamDocuments\?\.\[field\]/, 'Delegates Relation must link team document paths');
assert.match(competitionManager, /teamDocumentCells\(team,\s*span\)/, 'Competition Manager team document links must span the team rows');
assert.match(delegatesRelation, /teamDocumentCells\(team,\s*rows\)/, 'Delegates Relation team document links must span the team rows');
// Leader email verification comes from Auth through a role-gated function, one column per header.
for (const header of ['Leader Email', 'Last Sign-in']) {
  assert.ok(delegatesRelationHtml.includes(`<th scope="col">${header}</th>`), `Delegates Relation database must include ${header}`);
}
const headerCount = (html, tableId) => (html.match(new RegExp(`<table[^>]*id="${tableId}"[\\s\\S]*?</table>`))?.[0].match(/<th scope="col">/g) || []).length;
assert.equal(headerCount(delegatesRelationHtml, 'db-table'), Number(delegatesRelation.match(/const DB_COLS = (\d+)/)?.[1]), 'DB_COLS must match the Database table headers');
assert.equal(headerCount(delegatesRelationHtml, 'final-payment-table'), Number(delegatesRelation.match(/const PAYMENT_COLS = (\d+)/)?.[1]), 'PAYMENT_COLS must match the Final Payment table headers');
// Final payment is paid in full only; the down payment scheme was removed.
for (const [name, source] of [['final-payment.html', readFileSync(path.join(root, 'public/dashboard/final-payment.html'), 'utf8')], ['delegates',readFileSync(path.join(srcRoot, 'pages/competition/delegates.js'), 'utf8')], ['delegates-sc', readFileSync(path.join(srcRoot, 'pages/competition/delegates-sc.js'), 'utf8')], ['treasury', treasury]]) {
  assert.doesNotMatch(source, /down_payment|Down Payment|leader-payment-type|dpCategory/, `${name} must not offer the removed down payment scheme`);
}
assert.match(delegatesRelation, /httpsCallable\(FUNCTIONS, 'listLeaderAccountStatus'\)/);
// The Database tab can be searched and filtered; Download exports what is shown.
for (const id of ['db-search', 'db-filter-competition', 'db-filter-payment', 'db-filter-email', 'db-filter-reset', 'db-filter-count']) {
  assert.ok(delegatesRelationHtml.includes(`id="${id}"`), `Delegates Relation database must include #${id}`);
}
assert.match(delegatesRelation, /const teams = filterTeams\(allTeams\)/);
assert.match(delegatesRelationCss, /\.delrel-stage \.delrel-filters\s*\{/);
const scManager = readFileSync(path.join(srcRoot, 'pages/competition/compe-manager-sc.js'), 'utf8');
const scManagerHtml = readFileSync(path.join(root, 'public/dashboard/smart-competition/manager.html'), 'utf8');
assert.match(competitionManager, /class="cm-team-cell" rowspan="\$\{span\}"/, 'Common Competition Manager columns must be grouped for hover');
assert.match(scManager, /class="cm-team-cell" rowspan="\$\{span\}"/, 'Common Smart Competition columns must be grouped for hover');
// Both manager Database tabs can be searched, filtered and sorted; Download exports what is shown.
for (const [name, html, source] of [['Competition Manager', standardManagerHtml, competitionManager], ['Smart Competition manager', scManagerHtml, scManager]]) {
  for (const id of ['db-search', 'db-filter-payment', 'db-filter-email', 'db-sort', 'db-filter-reset', 'db-filter-count']) {
    assert.ok(html.includes(`id="${id}"`), `${name} database must include #${id}`);
  }
  for (const header of ['Registered', 'Email Status']) {
    assert.match(html, new RegExp(`<th scope="col"[^>]*>${header}</th>`), `${name} database must include ${header}`);
  }
  assert.match(source, /setupManagerTeamControls\(/, `${name} must wire the search, filter and sort controls`);
  assert.match(source, /const teams = dbControls\.apply\(allTeams\)/, `${name} must render only the filtered teams`);
}
assert.doesNotMatch(standardManagerHtml, /<th scope="col">Competition<\/th>/, 'Competition Manager database must omit its redundant Competition column');
assert.doesNotMatch(scManagerHtml, /<th scope="col">Competition<\/th>/, 'Smart Competition database must omit its redundant Competition column');
assert.doesNotMatch(competitionManager, /COMPETITION_FULL_NAME|team\.competition\}\}<\/td>/, 'Competition Manager rows must not render the redundant Competition value');
assert.doesNotMatch(scManager, /escapeHTML\(compe\)/, 'Smart Competition rows must not render the redundant Competition value');
assert.match(scManager, /<td>\$\{escapeHTML\(p\.firstName\)\}\$\{isLeader \? ' <span class="cm-leader-tag">Leader<\/span>' : ''\}<\/td>/, 'Smart Competition leader must be tagged in the leader name cell');
assert.match(readFileSync(path.join(root, 'public/static/css/compe-manager-grand.css'), 'utf8'), /tr:has\(> td\.cm-team-cell:hover\) > td\.cm-team-cell[\s\S]*?tr:hover:not\(:has\(> td\[rowspan\]:hover\)\) > td:not\(\.cm-team-cell\):not\(\[rowspan\]\)/, 'Hover should group common columns and keep member rows independent');
const managerCss = readFileSync(path.join(root, 'public/static/css/compe-manager-grand.css'), 'utf8');
assert.match(managerCss, /\.manager-stage \.table tbody td \.form-select option\s*\{[^}]*color:\s*#16213E[^}]*-webkit-text-fill-color:\s*#16213E[^}]*background-color:\s*#F8F5F2/s, 'Manager select options must remain legible in the open dropdown');
assert.match(managerCss, /\.select-pill\s*\{[^}]*border-radius:\s*6px/s, 'Table selects must use the same modest corner radius as inputs');
assert.match(managerCss, /\.manager-stage \.table tbody td select\.form-select\s*\{[^}]*-webkit-text-fill-color:\s*currentColor\s*!important/s, 'Table status and rank values must retain their own readable text colors');
assert.match(managerCss, /#selection-table td select\.form-select\s*\{[^}]*color:\s*#16213E\s*!important[^}]*-webkit-text-fill-color:\s*#16213E\s*!important/s, 'Smart Competition Final and Rank controls must use dark readable text');
assert.match(managerCss, /#selection-table td select\.form-select\.status-passed\s*\{[^}]*color:\s*#1b5e20\s*!important[^}]*-webkit-text-fill-color:\s*#1b5e20\s*!important/s, 'Smart Competition passed status must use readable dark text');
assert.match(managerCss, /#selection-table td select\.form-select\.status-failed\s*\{[^}]*color:\s*#be123c\s*!important[^}]*-webkit-text-fill-color:\s*#be123c\s*!important/s, 'Smart Competition failed status must use readable dark text');
assert.match(managerCss, /#selection-table td select\.form-select\.status-pending\s*\{[^}]*background-color:\s*#F8F5F2\s*!important/s, 'Smart Competition pending status must use an ivory background');
assert.match(scManager, /const finalClass = \(status\) => status === true \? 'status-passed' : status === false \? 'status-failed' : 'status-pending'/, 'Smart Competition final states must use readable semantic status classes');
assert.doesNotMatch(scManager, /btn-(?:success|danger) text-white/, 'Smart Competition final labels must not be forced white');
assert.match(scManager, /rankSelect\.className = "form-select form-select-sm text-center select-pill"/, 'Smart Competition rank control must use the readable, consistent select style');
assert.match(scManagerHtml, /id="selection-pagination"/, 'Smart Competition preliminary table must provide pagination controls');
assert.match(scManager, /const SELECTION_PAGE_SIZE = 20/);
assert.match(scManager, /selectionTeams\.slice\(start,\s*start \+ SELECTION_PAGE_SIZE\)/, 'Smart Competition preliminary rows must be limited to the current page');
assert.match(delegatesRelation, /showTableMessage\(delRelList,\s*DB_COLS,/);
assert.doesNotMatch(treasuryHtml, /<th scope="col">(?:Student ID PDF|Twibbon PDF|Social Media Follow|Instagram Story Share|Like and Repost)<\/th>/, 'Treasury columns must remain unchanged');
assert.match(readFileSync(path.join(root, 'public/static/css/compe-manager-grand.css'), 'utf8'), /\.btn-view-file\s*\{[^}]*white-space:\s*nowrap/s, 'PDF buttons must keep their label on one line so their height stays consistent');
assert.doesNotMatch(competitionManager, /twibbonCell|followIgCell/, 'Competition Manager rows must not render the obsolete Twibbon or IG Following proofs');
const treasuryRegistrationTable = treasuryHtml.match(/<table class="table">[\s\S]*?<tbody id="treasury-team-list">[\s\S]*?<\/table>/)?.[0] ?? '';
assert.deepEqual(
  [...treasuryRegistrationTable.matchAll(/<th scope="col">([^<]+)<\/th>/g)].map(([, label]) => label),
  ['No.', 'Team Name', 'Team Leader', 'Members', 'University', 'Competition', 'Join on', 'Registration Tier', 'Proof Link', 'Payment Status'],
  'Treasury registration table headers must match the current registration data'
);
assert.match(treasury, /const REG_COLS = 10/, 'Treasury empty and error rows must span the 10 registration columns');
const delegatesSource = readFileSync(path.join(srcRoot, 'pages/competition/delegates.js'), 'utf8');
assert.doesNotMatch(delegatesSource, /getDocs\(collection\(DB,\s*['"]Team['"]\)/, 'participants must not download all Team records for a fallback search');

const registrationSource = readFileSync(path.join(srcRoot, 'pages/auth/registration.js'), 'utf8');
const legacyLogin = readFileSync(path.join(srcRoot, 'legacy/login_ori.js'), 'utf8');
assert.doesNotMatch(legacyLogin, /event@ipfest2026\.com/, 'legacy event account must not remain in executable login configuration');
assert.match(registrationSource, /payments\/\$\{user\.uid\}\/\$\{Date\.now\(\)\}_/);
assert.ok(registrationSource.indexOf('createUserWithEmailAndPassword(AUTH, email, password)') < registrationSource.indexOf('payments/${user.uid}/'), 'Payment upload must happen after Auth user creation');

const delegates = readFileSync(path.join(srcRoot, 'pages/competition/delegates.js'), 'utf8');
assert.match(delegates, /preliminary_submissions\/\$\{currentUserID\}\//);

assert.match(scManagerHtml, /<p class="cm-help"><span class="cm-leader-tag">Leader<\/span> menandai ketua tim\. Baris di bawahnya adalah anggota tim yang sama\.<\/p>/, 'Smart Competition manager legend must match the standard manager');
assert.match(scManagerHtml, /\.manager-stage \.cm-leader-tag\s*\{[^}]*background:\s*#E6C72A/s, 'Smart Competition manager must style the Leader tag as a badge');
assert.match(scManager, /escapeHTML\(/);
assert.doesNotMatch(scManager, /\$\{(?:teamName|univ|compe|leader\.\w+|m\.\w+)\}/);

for (const tableId of ['db-table', 'submission-table', 'submission-table-final']) {
  const tableHtml = standardManagerHtml.match(new RegExp(`<table id="${tableId}"[\\s\\S]*?<\\/table>`))?.[0] ?? '';
  assert.ok(tableHtml, `Missing Competition Manager table ${tableId}`);
  assert.doesNotMatch(tableHtml, /<th scope="col">Student Card<\/th>/, `${tableId} must not show Student Card`);
}
for (const [tableId, html] of [
  ['db-table', readFileSync(path.join(root, 'public/dashboard/smart-competition/manager.html'), 'utf8')],
  ['selection-table', readFileSync(path.join(root, 'public/dashboard/smart-competition/manager.html'), 'utf8')]
]) {
  const tableHtml = html.match(new RegExp(`<table id="${tableId}"[\\s\\S]*?<\\/table>`))?.[0] ?? '';
  assert.ok(tableHtml, `Missing Smart Competition table ${tableId}`);
  assert.doesNotMatch(tableHtml, /<th scope="col">Student Card<\/th>/, `Smart Competition ${tableId} must not show Student Card`);
}
for (const header of ['Student ID PDF', 'Twibbon PDF', 'Social Media Follow', 'Instagram Story Share', 'Like and Repost']) {
  assert.ok(scManagerHtml.includes(`<th scope="col">${header}</th>`), `Smart Competition database must include ${header}`);
}
assert.match(scManager, /team\.teamDocuments\?\.\[field\]/, 'Smart Competition manager must link team document paths');
assert.match(scManager, /teamDocumentCells\(team,\s*span\)/, 'Smart Competition team document links must span the team rows');
for (const [file, source] of [['compe-manager.js', competitionManager], ['compe-manager-sc.js', scManager]]) {
  assert.match(source, /privateStorageLink\(/, `${file} must use temporary private Storage links`);
  assert.doesNotMatch(source, /studentCardCell|teamStudentCardCell|studentCardUrl|studentCardURL/, `${file} must not render the removed Student Card column`);
}
assert.match(competitionManager, /a\.dataset\.privateStoragePath\s*\|\|/, 'standard manager exports must retain private object paths');
assert.match(competitionManager, /const DB_COLS = 22/);
assert.match(competitionManager, /const PRELIM_COLS = 8/);
assert.match(competitionManager, /const FINAL_COLS = 5/);

const merchManager = readFileSync(path.join(srcRoot, 'pages/merchandise/merchmanager.js'), 'utf8');
assert.match(merchManager, /escapeHTML\(/);
assert.match(merchManager, /privateStorageLink\(/);
assert.doesNotMatch(merchManager, /\$\{data\.customer_info\?\.\w+\s*\|\|\s*"-"\}/);
assert.doesNotMatch(merchManager, /href="\$\{data\.files\?\./);

const eventAttendance = readFileSync(path.join(srcRoot, 'pages/attendance/event-attendance.js'), 'utf8');
assert.match(eventAttendance, /cell\.textContent\s*=/);
assert.doesNotMatch(eventAttendance, /\$\{(?:name|univ|major|batch|nim|email|checkin|checkout)\}/);
assert.doesNotMatch(eventAttendance, /issueAttendanceCertificate|Issue certificate/);
assert.doesNotMatch(readFileSync(path.join(root, 'public/dashboard/event.html'), 'utf8'), /<th[^>]*>\s*Certificate\s*<\/th>/i);

for (const file of [
  'pages/auth/registration.js', 'pages/competition/delegates.js', 'pages/competition/delegates-sc.js',
  'pages/competition/compe-manager.js', 'pages/merchandise/merchandise.js', 'pages/merchandise/merchmanager.js',
  'pages/dashboard/treasury.js', 'pages/dashboard/delegates-relation.js'
]) {
  const source = readFileSync(path.join(srcRoot, file), 'utf8');
  assert.doesNotMatch(source, /getDownloadURL\(/, `${file} must not mint persistent bearer URLs`);
}
for (const file of ['pages/auth/registration.js', 'pages/competition/delegates.js', 'pages/competition/delegates-sc.js', 'pages/competition/compe-manager.js', 'pages/merchandise/merchandise.js']) {
  assert.match(readFileSync(path.join(srcRoot, file), 'utf8'), /privateStorageLink|privateStoragePathOf|\.fullPath/);
}
for (const file of ['pages/attendance/ct-start.js', 'pages/attendance/ct-finish.js', 'pages/attendance/gi-start.js', 'pages/attendance/gi-finish.js']) {
  assert.doesNotMatch(readFileSync(path.join(srcRoot, file), 'utf8'), /getDoc\(docRef\)/, `${file} must rely on bounded attendance Rules, not expose public reads`);
}

for (const file of ['pages/auth/login.js', 'pages/auth/login-sc.js']) {
  const script = readFileSync(path.join(srcRoot, file), 'utf8');
  assert.match(script, /auth\/invalid-login-credentials/, `${file} must treat auth/invalid-login-credentials as a credential error instead of redirecting to 400.html`);
}
assert.match(readFileSync(path.join(srcRoot, 'pages/auth/login.js'), 'utf8'), /auth\/too-many-requests/, 'login.js must handle auth/too-many-requests');

for (const [file, code] of [['400.html', '400'], ['404.html', '404']]) {
  const html = readFileSync(path.join(root, 'public', file), 'utf8');
  assert(!/<nav\b/i.test(html), `${file} should not include a header`);
  assert.match(html, new RegExp(`static/images/error-icon/${code}\\.webp`), `${file} should use its error icon`);
  assert.match(html, new RegExp(`alt="Error ${code}"`), `${file} should expose its error code to assistive technology`);
  assert(statSync(path.join(root, 'public/static/images/error-icon', `${code}.webp`)).isFile(), `Missing ${code} error icon`);
  assert.match(html, /static\/css\/error-pages\.css/, `${file} should load shared error-page styling`);
}

const registration = readFileSync(path.join(root, 'public/register.html'), 'utf8');
for (const bank of ['paypal']) {
  assert.match(registration, new RegExp(`static/images/banks-logo/${bank}\\.webp`), `register.html should use the updated ${bank} logo path`);
  assert(statSync(path.join(root, 'public/static/images/banks-logo', `${bank}.webp`)).isFile(), `Missing ${bank} bank logo`);
}

const resetPage = readFileSync(path.join(root, 'public/reset-password.html'), 'utf8');
const resetCss = readFileSync(path.join(root, 'public/static/css/reset-password.css'), 'utf8');
assert.match(resetPage, /static\/images\/brand\/logos\/ipfest_2027_logo\.webp/);
assert.match(resetPage, /static\/images\/brand\/logos\/ipfest_2027_text\.webp/);
assert.match(resetPage, /id="reset-password"/);
assert.match(resetPage, /id="passwordResetEmail"/);
assert.match(resetPage, /id="alertContainer"/);
assert.doesNotMatch(resetPage, /ipfest_2026|IPFEST 2026|DM\+Sans/);
assert.match(resetCss, /ipfest-background\.webp/);
assert.match(resetCss, /\.reset-header\s*\{[^}]*background:\s*#fff;/);
assert.match(resetCss, /\.reset-panel\s*\{[^}]*background:\s*rgba\(22,\s*33,\s*62/);
assert.match(resetCss, /\.reset-panel\s*\{[^}]*padding:\s*2rem;/);
assert.doesNotMatch(resetCss, /\.reset-panel\s*\{[^}]*box-shadow:/);
assert.match(resetCss, /@media\(max-width:575\.98px\)/);

const comingSoon = readFileSync(path.join(root, 'public/coming-soon.html'), 'utf8');
const merchandise = readFileSync(path.join(root, 'public/merchandise.html'), 'utf8');
const merchandiseCatalog = readFileSync(path.join(root, 'public/merchandise-catalog.html'), 'utf8');
assert.match(comingSoon, /static\/images\/brand\/mascot\/Oii%20mikir\.webp/);
assert(statSync(path.join(root, 'public/static/images/brand/mascot', 'Oii mikir.webp')).isFile(), 'Missing Coming Soon mascot image');
assert.match(readFileSync(path.join(root, 'public/static/css/coming-soon.css'), 'utf8'), /\.\.\/images\/brand\/backgrounds\/ipfest-background\.webp/);
assert.doesNotMatch(comingSoon, /Merchandise|<nav\b/i);
assert.match(merchandise, /class="coming-soon-page"/);
assert.match(merchandise, /<h1[^>]*>Merchandise is not available yet<\/h1>/);
assert.match(merchandise, /static\/images\/brand\/mascot\/Oii%20loncat%20finish\.webp/);
assert.match(merchandise, /static\/css\/coming-soon\.css/);
assert.doesNotMatch(merchandise, /location\.replace|http-equiv="refresh"/);
assert.match(merchandiseCatalog, /id="checkout-form"/);
assert.match(merchandiseCatalog, /id="cart-badge"/);
assert.match(merchandiseCatalog, /Order Now/);
for (const file of ['index.html', 'events/ipconvex.html', 'events/ipexpo.html', 'events/iptraining.html']) {
  const html = readFileSync(path.join(root, 'public', file), 'utf8');
  assert.match(html, /href="(?:\.\.\/)?merchandise\.html"/);
  assert.doesNotMatch(html, /alert\(['"]Merchandise is not available yet['"]\)/);
}

const notFound = readFileSync(path.join(root, 'public/404.html'), 'utf8');
assert.match(notFound, /class="error-button error-button-secondary" href="https:\/\/wa\.me\/\+6285136328278">Contact Us/);
const notFoundCopy = notFound.match(/<p>We're sorry,[\s\S]*?<\/p>/)?.[0] ?? '';
assert(notFoundCopy && !/<a\b/.test(notFoundCopy), '404 contact mention in the paragraph should not be a link');

const errorCss = readFileSync(path.join(root, 'public/static/css/error-pages.css'), 'utf8');
assert.match(errorCss, /--navy:\s*#16213E/i);
assert.match(errorCss, /--gold:\s*#E6C72A/i);
