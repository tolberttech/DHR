# Liberia Health Records

Digital patient records for clinics and hospitals in Liberia. It replaces the paper folder, keeps working when the internet does not, and runs on low-cost phones and computers.

## Try it

You need [Node.js](https://nodejs.org) 22.16 or newer. There is nothing else to install.

```
npm run demo
```

Open http://localhost:8080. Everyone's password is `palm-tree-river`. Usernames: `nurse`, `doctor`, `lab`, `pharmacy`, `clerk`, `manager`, `owner`, and `oic` (one person doing several jobs, as in a small clinic). All patients are invented, and the practice data is reset each time.

To see it work offline: sign in, turn off the network, register a patient, then reconnect.

To run it for real, follow [docs/CLINIC-SERVER.md](docs/CLINIC-SERVER.md) for a server inside the clinic, or [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for one on the internet.

## What it does

| Need | How it works |
|---|---|
| Register patients | One form. Age is enough when the birth date is unknown. Warns about likely duplicates. |
| Find records fast | By name, patient number or phone. Accepts different spellings (Korto, Kortu). |
| Visits | Vital signs with warnings, notes, diagnoses, medicines, lab tests and follow-ups on one page. |
| Prescriptions | Common medicines in one tap, allergy and repeat warnings, a pharmacy list of what to give. |
| Lab | Orders appear on the lab's list; results return to the clinician until marked as seen. |
| Vaccines | Shows what a child is due from the infant schedule. |
| Follow-ups | Today's list shows who is due and who is late, with their phone number. |
| Reports | Monthly counts by age and sex. Print, or download for Excel. No names. |
| Referral | A one-page patient summary to print. |
| Roles | Eight roles; one person can hold several. Rules are enforced on the server. |
| Privacy | Records are encrypted on the server and on every device. See [docs/SECURITY.md](docs/SECURITY.md). |
| Activity log | Every sign in, chart opened and change made. Tampering is detectable. |
| Backup | Daily, encrypted, with a recovery passphrase. Restore from the screen or the server. |
| Languages | English now. See [docs/TRANSLATING.md](docs/TRANSLATING.md) to add one. |

## Before real patients

- The lists in `shared/catalog.js` (diagnoses, medicines, priority diseases, vaccine schedule) and the vital-sign limits in `web/js/clinical.js` are **starting points written by a developer**. A clinical lead must check them against current Ministry of Health guidance.
- Have an independent security review, and confirm the legal requirements for health data with the Ministry.
- Run beside paper for a few weeks, and practise a restore.

## How it is built

```
shared/   rules for every record type, search, reports (used by both sides)
server/   Node.js + SQLite, no outside packages
web/      the app: plain JavaScript, installable, about 100 KB to download once
test/     npm test (rules, security, sync, backup) and npm run test:e2e (real browser)
```

- `shared/schema.js` is the place to add a field or change who may edit it. The server and the screens both follow it.
- The app writes every change to an encrypted queue on the device first, then sends it. Each change has its own id, so sending twice is harmless.
- Changes are sent field by field. Two people editing different fields both succeed. If both changed the same field, staff are shown both answers.
- Records are never deleted. A mistake is marked with a reason, and every version is kept.

## Known limits

- One server holds the data for one or more facilities. Facilities do not see each other's patients, and two servers do not exchange records.
- Each person's offline copy is their own. With no server in reach, two people sharing one computer do not see each other's unsent work. A server inside the clinic avoids this.
- Devices keep all patients, all vaccines and the last 180 days of other records. Older visits load when the chart is opened with a connection.
- There is no tool yet to join two folders of the same patient, and no billing, stock control, X-ray images or DHIS2 export.
