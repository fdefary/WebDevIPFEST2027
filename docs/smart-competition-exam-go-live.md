# Smart Competition exam: from local demo to live

Checklist for releasing the new preliminary round exam. For general Firebase setup, see [`firebase-production-setup.md`](firebase-production-setup.md).

This repository is **public**. Do not add passwords, private keys, participant details, personal contacts, exam questions, or answer keys to this file.

**Live status: not verified.** Nobody has checked this checklist against the live project yet. Tick a box only after checking it.

## Read first

- **Do not practise with real team accounts.** Each team gets one exam attempt, and the admin page has no reset. Pressing **Start Exam** starts the attempt; opening or reloading the page does not. After Start, the page also loads up to three upcoming questions, without answer keys, so it can show the next one while a reply is slow.
- **Use clearly named test teams and test packets on the live site.** A packet that was ever assigned or used cannot be removed. Test teams appear in the admin team list.
- **Merging to `main` publishes only the website.** Functions, Rules, and indexes are deployed separately.
- **A pull request preview uses the live Firebase project.** Only `localhost` and `127.0.0.1` in development mode use the emulators.
- **Never run `npm run seed:exam:emulators` against the live project.** It is for the local demo only.

## 1. Demo and live

| | Local demo | Live |
|---|---|---|
| Address | `localhost:9000` with `npm run dev` | Live site, pull request previews, production builds, and any other address (including your computer's network IP) |
| Firebase project | `demo-ipfest-local` (emulators) | `ipfest-2027` |
| Accounts, teams, packets, sessions, attempts | Created by the seed script or by you; not copied to live | Real records |

To run the demo, install Node.js 22 and Java 21 or newer, then:

```sh
npm ci
npm --prefix functions ci
npm run dev:exam:emulators   # terminal 1
npm run seed:exam:emulators  # terminal 2: resets the demo and prints test logins
npm run dev                  # terminal 3
```

After running the seed script again, open a new browser tab for the team. An old tab can restore text typed before the reset.

## 2. Before release

- [ ] The branch contains the latest `main`.
- [ ] `npm test`, `npm --prefix functions test`, and `npm run build` pass.
- [ ] The pull request is reviewed.
- [ ] You know what is live now: website, Functions, Rules, and indexes.
- [ ] The project is on the Blaze plan and has budget alerts.
- [ ] The exam admin account has the `competition_manager` role for `smart competition` (setup guide, section 5).
- [ ] The Functions runtime service account can sign image links (`iam.serviceAccounts.signBlob`). On a first deploy, check this after section 4, step 4.

Steps 2.1 to 2.5 explain how. Commands are for **Windows PowerShell**, run from the repository root. Text in `<angle brackets>` is for you to replace.

### 2.1 Set up the tools and sign in

Stop the local servers first (`npm run dev` and the emulators: press `Ctrl+C` in each terminal), so `npm ci` can replace their files.

```powershell
npm ci
npm --prefix functions ci
npx firebase login
npx firebase projects:list
```

- Use `npx firebase`, which runs the copy installed in this repository. A plain `firebase` command works only if you installed the tool globally.
- `npx firebase login` opens a browser. Sign in with an account that may deploy to `ipfest-2027`. It may first ask optional questions, such as whether to share usage data.
- `projects:list` must show `ipfest-2027`. If it does not, run `npx firebase login --reauth` with the right account, or ask a project owner for access.
- The Functions run on Node.js 22. Java 21 or newer is needed for the emulator tests (the installed Firebase tools refuse older versions). Check with `java -version`.

### 2.2 Commit, push, and open the pull request

A Functions deploy uploads **the files on your computer**, while the website is built from **what is on GitHub**. Commit everything first, so both come from the same code.

```powershell
git status
git fetch origin
git merge origin/main
git add -u
git status
git commit -m "<type(scope): what changed>"
git push
gh pr list --head feat/smart-comp-exam
gh pr create --base main --head feat/smart-comp-exam --fill
```

- `git add -u` stages changed and deleted files that Git already tracks. It does not add new files: check the second `git status`, and add each wanted new file by name. Leave out local files such as `firebase.tmp-verify.json` unless you know they belong in the repository.
- If `git merge` opens an editor for the merge message, save and close it. If it reports conflicts, resolve them before continuing.
- Run `gh pr create` only if `gh pr list` shows no pull request. If `gh` asks you to sign in, run `gh auth login`.
- Opening the pull request builds a **preview that uses the live project** (see "Read first"). New exam features may not work there until section 4, step 3 is done.

### 2.3 Run the tests and the build

```powershell
npm test
npm --prefix functions test
npm run build
```

All three must pass. If `npm test` stops with `Could not start Firestore Emulator, port taken`, the database Rules tests **did not run**. Find what is using the port (the tests use 8080):

```powershell
Get-NetTCPConnection -LocalPort 8080 -State Listen | ForEach-Object { Get-Process -Id $_.OwningProcess }
```

An error saying no connection was found means the port is free. Otherwise close that program. If it is a leftover emulator (often shown as `java`) that you no longer need, run `Stop-Process -Id <Id>`, or restart the computer. Then run `npm test` again.

### 2.4 Check accounts and permissions

**What is live now.** In Firebase Console for `ipfest-2027`, note the current Hosting release, Firestore Rules, Storage Rules, and indexes. List the deployed Functions with:

```powershell
npx firebase functions:list --project ipfest-2027
```

**Billing and sign-in (Firebase Console).**

1. The project is on the **Blaze** plan and has budget alerts.
2. **Authentication → Sign-in method:** Email/Password is enabled.
3. **Authentication → Settings → Authorized domains:** includes `ipfest-2027.web.app` and any custom domain.

**Exam admin account.** The staff list is `functions/src/auth/role-assignments.js`. Check that the `smart competition` entry with `competition_manager` has the right email, and that this account exists and has a verified email. **Being on the list gives no access** until the roles are applied.

The script that applies them needs the Google Cloud CLI (`gcloud`). Install it once, then **open a new PowerShell window**:

```powershell
winget install --id Google.CloudSDK
```

Preview first. This changes nothing:

```powershell
gcloud auth login
gcloud auth application-default login
$env:GOOGLE_CLOUD_PROJECT = "ipfest-2027"
node .\functions\scripts\apply-role-claims.js
```

- Both `gcloud` sign-ins open a browser. Use an account with access to manage the project's users.
- If the script reports a missing quota project, run `gcloud auth application-default set-quota-project ipfest-2027`, then run it again.
- Each line reads `Would assign <email>: {...}`. The script covers **every account on the staff list**, not only the exam admin. Check each line.
- It stops at the first account that does not exist or is not verified (`Refusing to assign a role to unverified account`). Fix that account and preview again.
- It goes through the list in the order of the file, and the exam admin (`smart competition`) is the **seventh of eleven**. If any of the six accounts before it does not exist or is not verified, the exam admin gets no role. Check all eleven accounts well before exam day, not only the exam admin.

Only after the preview lists every account correctly:

```powershell
node .\functions\scripts\apply-role-claims.js --apply --confirm-production-claims
```

Each line now reads `Assigning ...`. If it stops partway, the earlier accounts have already changed; fix the problem and run it again. Staff must **sign out and sign in again** to get the new role. When you finish, you can remove the saved script sign-in with `gcloud auth application-default revoke`.

**Never download or commit a service-account key file.** These steps do not need one.

**Question image links (`signBlob`).** `getExamAssetUrl` creates temporary image links, so the account it runs as needs permission to sign them. The function must be deployed before you can look up that account:

```powershell
gcloud functions describe getExamAssetUrl --gen2 --region asia-southeast2 --project ipfest-2027 --format="value(serviceConfig.serviceAccountEmail)"
```

The result is often `997727130659-compute@developer.gserviceaccount.com`. Give that account the **Service Account Token Creator** role on itself, and enable the API it uses:

```powershell
$sa = "<account printed above>"
gcloud iam service-accounts add-iam-policy-binding $sa --member="serviceAccount:$sa" --role="roles/iam.serviceAccountTokenCreator" --project ipfest-2027
gcloud services enable iamcredentials.googleapis.com --project ipfest-2027
```

You can do the same in Google Cloud Console under **IAM & Admin → Service Accounts**. Then preview a packet that has an image: the image must appear.

### 2.5 Credentials and page addresses

As checked in the repository on 30 November 2026, the exam release needs **no code change** for these:

| Item | Where it is set |
|---|---|
| Firebase project `ipfest-2027` | `.firebaserc` and `src/app/index.js` |
| Functions region `asia-southeast2` | The Functions and `src/app/index.js` |
| Firebase Web API key | `src/app/index.js`. It identifies the web app and is not an admin credential |
| Website deploy credential | GitHub repository secret `FIREBASE_SERVICE_ACCOUNT_IPFEST_2027` |
| Email password `MAILGUN_SMTP_PASSWORD` | Secret Manager (see the setup guide). The exam adds no new secret |

`gh secret list` confirms that the GitHub secret exists. It shows names only, not whether the credential still works; the merge workflow proves that.

Page addresses (use your custom domain if you have one). They show the new exam only after release:

| Who | Address |
|---|---|
| Exam admins | `https://ipfest-2027.web.app/login` (an admin with the role goes to the exam admin page) |
| Teams | `https://ipfest-2027.web.app/dashboard/smart-competition/loginsc` |

- **Send teams their address.** No website page was found that links straight to the exam login. Teams can also use the main login, then **Start Test** on their dashboard during their time window.
- The live site drops `.html` from addresses (`cleanUrls`). The local server does not, so test sign-in and the admin preview on the pull request preview after the Functions are deployed.

## 3. Existing teams

Teams registered in `ipfest-2027` do **not** need to register again if their record passes these checks. Leaders keep their email and password. No data needs to be moved.

- [ ] The record is in the `Team` collection.
- [ ] Its document ID is the leader's Firebase Auth UID.
- [ ] `competition` is exactly `smart competition`.
- [ ] It has `teamName` (the admin page uses this name).
- [ ] The team is on the organizers' approved list.

Notes:

- The exam does not check payment or registration status. Any assigned team can take it during its window, so **assign only approved teams**.
- The exam no longer uses `SC_Selection`. If that list decided who qualifies, use it when assigning teams.
- From 12 December 2026 (WIB) a team leader needs a verified email, as at the main login. The Smart Competition login (`loginsc.html`) turns an unverified leader away with a "resend verification email" link, and the exam Functions refuse unverified leaders even for a session that was already open. Staff accounts with a role are exempt. Before then, an unverified leader can still sign in. Teams that registered with a wrong or unreachable email must be fixed by the committee before the exam.

## 4. Release order

Run from the repository root in PowerShell, with the committed code from 2.2 (it includes the latest `main`, and `git status` shows no uncommitted changes to tracked files). Read what the CLI plans before confirming, and stop if it proposes deleting something you did not expect. Keep the quotes around the comma-separated lists.

1. **Indexes and Storage Rules.** These are the Rules and index files this exam branch changes. If the live Firestore Rules are behind `main`, deploy `firestore:rules` too.

   ```powershell
   npx firebase deploy --only "firestore:indexes,storage" --project ipfest-2027
   ```

2. **Wait until the indexes finish building** (Firebase Console, Firestore, Indexes).

3. **The 14 exam Functions** (one line; copy all of it):

   ```powershell
   npx firebase deploy --only "functions:createExamPacket,functions:listExamPackets,functions:getAdminExamPacket,functions:removeExamPacket,functions:assignExamSession,functions:getAdminExamData,functions:exportExamSubmissions,functions:getExamAssetUrl,functions:getParticipantExamSchedule,functions:getParticipantExamState,functions:saveParticipantDraft,functions:advanceExamQuestion,functions:submitExam,functions:finalizeSmartCompetitionExamAttempts" --project ipfest-2027
   ```

   `finalizeSmartCompetitionExamAttempts` runs every minute, so the CLI also sets up Cloud Scheduler. The CLI may report that it is enabling Google APIs.

4. **Check** that all 14 appear in `asia-southeast2` and the logs show no errors:

   ```powershell
   npx firebase functions:list --project ipfest-2027
   npx firebase functions:log --only "getParticipantExamState,advanceExamQuestion,getExamAssetUrl" --project ipfest-2027
   ```

   Then check that the one-minute job exists. The export reads each team's saved attempt as it is stored and does not finish it, so a team that closes its browser is only finished by this job:

   ```powershell
   gcloud scheduler jobs list --location asia-southeast2 --project ipfest-2027
   ```

   One job name contains `finalizeSmartCompetitionExamAttempts`. Its state must be `ENABLED` and its last attempt must be within the last minute or two. If it is missing or not running, do not go on: unfinished attempts would be missing answers in the export.

   Then give the image account its permission (2.4, "Question image links").

5. **Merge to `main`** to publish the website: merge the reviewed pull request on GitHub. Then check that the "Deploy to Firebase Hosting on merge" workflow succeeded, in the repository's **Actions** tab or with:

   ```powershell
   gh run list --workflow firebase-hosting-merge.yml --limit 1
   ```

   If it says the repository secret is missing, add `FIREBASE_SERVICE_ACCOUNT_IPFEST_2027` in GitHub under **Settings → Secrets and variables → Actions**. Never put the key in the repository.

### Questions the deploy may ask

You may see none of these. Never add `--force`: it skips these questions and deletes live Functions that are missing from your local code.

| Prompt | What to do |
|---|---|
| `How many days do you want to keep container images before they're deleted?` | This removes old build images to limit storage charges. Press Enter to keep the default (1 day), or enter the number the project owner wants. |
| `The following functions are found in your project but do not exist in your local source code` ... `Would you like to proceed with deletion?` | Answer **No** (the default). Then check that your code is up to date and you used the command above. |
| `Would you like to proceed with the unsafe migration?` | Not expected. Answer **No** and find out why before continuing. |
| `Would you like to proceed with deployment?` (after a warning about retries or reserved minimum instances) | Not expected for this release. Answer **No** and read the warning. Reserved instances cost money. |
| A request to type a value for `MAILGUN_SMTP_PASSWORD` or another secret | Stop with `Ctrl+C`. Check the project and the secret using the setup guide, section 4. Never type a made-up value. |
| A question about indexes found in the project but not in `firestore.indexes.json`, asking to delete them | Answer **No** (the default). Note their names and ask the project owner. |

If a prompt is not in this table, read it fully. If you are unsure, stop with `Ctrl+C` and ask the project owner.

**Functions must be live before the website.** The page sends warm-up requests that older exam Functions do not recognise; an older `submitExam` would treat one as a real submit for a team on question 30.

**Never run `firebase deploy --only functions` without names.** It would also deploy the paused certificate and email Functions.

## 5. Live testing

Use at least three test teams that submit at the same time (one exam time slot). Record Pass or Fail.

| Check | Result |
|---|---|
| Admin signs in and reaches the exam admin page | |
| Packet import, review, save, and preview, including images | |
| Test teams sign in and see Start Test only during their window | |
| A test team whose email is **not** verified is turned away at `loginsc.html` from 12 December, and "resend verification email" works. After verifying, it signs in | |
| Opening the exam page shows the Start screen, and no attempt exists until Start Exam is pressed | |
| Start Exam reads "Getting ready…" and is locked until the page has warmed up the Functions (at most 15 seconds), then unlocks | |
| Pressing Start as soon as it unlocks does not lose the first answer | |
| With a slow reply, the next question appears, its Submit button unlocks once confirmed, and typed answers match the export | |
| Question images load for each team | |
| Refresh keeps the current question and typed answer | |
| A short loss of connection reconnects correctly | |
| No answer is lost to a slow reply, including the first questions after a quiet period | |
| Slowest reply recorded for each team (see "Known risk" below). Pass: about 5 seconds or less | |
| Every submitted answer matches the export | |
| An abandoned attempt finishes automatically: close the browser mid-exam, wait about 4 minutes, and the admin page changes from In progress to Submitted without the team returning | |
| CSV export opens correctly on the judges' own computers. With Indonesian regional settings, Excel may put every column in one cell when the file is opened by double-click: then use **Data → From Text/CSV** (comma as delimiter) or Google Sheets | |

**Known risk:** in a local practice run with two teams, one server reply took 19.7 seconds on a question with a 14 second limit. That answer was lost, even though the Functions had received warm-up calls. Live speed has not been measured.

Why a slow reply loses an answer: the server's clock decides. If a submit reaches the server after the question's time is up, the server keeps the last saved draft and ignores the answer in that request. The page already shows the next question while it waits, so teams are not stalled, but it cannot make the server faster.

Record the reply times during this test: open the browser's Network tab for each team and note the slowest `advanceExamQuestion` and `saveParticipantDraft` calls. **Suggested pass:** no reply over about 5 seconds, including the first calls after a quiet period. If the test fails, decide on always-running Functions (open decisions) and run this test again. Always-running instances are set in the Function's code and are reset by a later deploy of that Function, so set them before the final deploy, not after.

## 6. Real exam setup

- [ ] Import each packet and check every question and category. Answer keys are optional; any entered ones appear in the export as a reference.
- [ ] Judges have what they need to mark all 30 questions by hand. The app does not mark any answer.
- [ ] Prepare one packet per team. The app allows reuse, so check this yourself.
- [ ] Assign each approved team a packet and a time window.
- [ ] Preview each packet.

A team can have only one session. An assigned session cannot be moved to another team, and its packet and opening time cannot change after the team starts. The closing time can still be changed.

**Choosing the window.** The opening and closing times are not "start by" times: the server ends a running attempt at the closing time, even in the middle of a question. A team that starts late does not get a full 10 minutes.

- Set the closing time to the **latest start you will allow, plus 10 minutes**, and add a few minutes of margin for slow sign-in.
- Do not set the closing time at the end of the slot unless the team will start at the opening time.
- The admin form reads and saves times in the **time zone of the computer's browser**. Set the admin's computer to WIB (GMT+7) and check the times shown in the session list after saving.

## 7. Exam day (12 December 2026)

The guidebook rundown runs the exam stages from 09:05 to 12:25 (GMT+7), three teams per slot. It may change with the number of teams.

| Item | Plan | Owner |
|---|---|---|
| Tell teams to sign in and open the Start screen a few minutes early, so the Functions are warm before their slot | | To be decided |
| Watch session status and Function logs | | To be decided |
| Keep Functions running, if approved: when to start and stop, and turn it off afterwards to stop the charge | | To be decided |
| Team cannot sign in or start | | To be decided |
| Export results and send them to judges | | To be decided |

**Export only after the team's status on the exam admin page reads Submitted.** While it reads In progress, the export can miss answers that the server has not finished yet. If a team stays In progress well after its window closed, check the Cloud Scheduler job (section 4, step 4) before exporting.

## 8. If something goes wrong

The recovery steps have not been tested.

- **Website:** Firebase Console, Hosting, release history, roll back. The previous exam page works differently and does not read new exam sessions, so rolling back does not give teams a working replacement exam.
- **Functions:** redeploy the named Functions from the last good commit.
- **Storage Rules:** in Firebase Console, Storage, Rules, use the rules history to publish the version that was live before section 4, step 1 (noted in 2.4, "What is live now"). The new index can stay; it does no harm.
- **Backup plan for the exam:** To be decided.
- **Who can delay the exam:** To be decided.

## 9. Open decisions

**Settled:** the exam lasts 10 minutes (the sum of the question timers). The guidebook also says seven minutes once; the app uses 10. An empty answer key is fine (keys are optional), so the sample packet's key problem does not block import. The page may receive up to three upcoming questions early, without answer keys.

Owners are still empty: name one person for each row. Deadlines are suggestions, counted back from the dates below.

| Decision | Owner | Suggested deadline |
|---|---|---|
| Which teams still have an unverified email? Check the list in Firebase Console (Authentication) before 11 December and ask each team to verify | To be decided | Before the live test |
| Which teams qualify (for example, only verified payment) | To be decided | 8 December (registration closes) |
| Slow replies: paid always-running Functions, a grace period, or accept the risk | To be decided | After the live test measures reply times |
| One unique packet per team: who prepares them | To be decided | Before 11 December |
| Marking rules for judges: partial points for lists, calculation tolerance, units, and rounding | To be decided | Before 11 December |
| Marking rules for judges: which abbreviations count | To be decided | Before 11 December |

Suggested timing: finish live testing before the technical meeting on 11 December. Registration closes on 8 December, so finish assigning teams after that.
