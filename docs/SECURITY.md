# Privacy and security

## What protects the records

| Risk | Protection |
|---|---|
| Someone listens on the network | HTTPS (TLS 1.2 or newer) only. The server refuses to serve a network without it |
| The database file is copied | Patient records and their history are encrypted (AES-256-GCM). The key is a separate file |
| A phone is stolen | The offline copy is encrypted, and opens only with that person's password. The app locks after 10 quiet minutes. An administrator can block the device, which erases it at next contact |
| A guessed password | At least 10 characters, stored with scrypt. The account locks for 15 minutes after 5 wrong tries |
| Staff look at what they should not | Each role receives only what it needs. The server never sends the rest. Every chart opened is logged |
| Someone alters a record | Every version is kept with who, when and from which device |
| Someone alters the log | The database refuses edits, and entries are chained with a secret key, so changes show under **Check the log** |
| A backup is stolen | Encrypted with the recovery passphrase |
| Attacks through the browser | Strict content policy, no outside code, no third-party services, cookies that scripts cannot read |

## Who sees what

| | Names and contacts | Allergies | Visits, vaccines, follow-ups | Diagnoses | Medicines | Lab | Reports | Staff, devices | Log | Backup |
|---|---|---|---|---|---|---|---|---|---|---|
| Registration | edit | | | | | | | | | |
| Nurse | edit | edit | edit | see | see | order | see | | | |
| Doctor or prescriber | edit | edit | edit | edit | edit | order | see | | | |
| Laboratory | see | see | | | | results | | | | |
| Pharmacy | see | see | | | give | | | | | |
| Reports officer | | | | | | | see | | see | |
| Administrator | | | | | | | | edit | see | |
| System owner | | | | | | | | edit, all facilities | see | edit |

## What it does not protect against

Be open about these with the people who approve the system.

- **The server's administrator.** Anyone who controls the server computer, or holds a backup *and* its passphrase, can read everything. Choose that person carefully.
- **Not everything in the database file is encrypted.** Staff names, usernames, device names, times and dates, record types, clinic names, and the names of changed fields can be read. Patient names and clinical content cannot.
- **Weak passwords on stolen phones.** Someone with the phone can keep guessing offline. Guessing is slow, but a poor password will fall. Ask staff to use three unusual words and a phone screen lock.
- **Erasing needs contact.** A blocked phone that never goes online keeps its encrypted copy. After 14 days offline the app refuses to open it, but an expert could get past that check if they know the password.
- **The end of the log.** If someone with control of the server cuts the newest entries while it is stopped, the check cannot see it. Weekly backups kept elsewhere give a copy to compare with.
- **What people do.** Shared passwords, screens left open and printed pages are outside the software.

No outside security review has been done. Arrange one before national use.
