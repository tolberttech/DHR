# Setting up a real server

## Choose where it runs

**Inside the clinic (recommended where internet is weak).** A small computer on the clinic Wi-Fi. Staff phones reach it with no internet at all. Use a battery or UPS.

**On the internet.** One server for several facilities. Phones keep working offline and sync when they can.

## Inside the clinic

Follow [CLINIC-SERVER.md](CLINIC-SERVER.md): what to buy, one install command, and the weekly routine.

The server refuses to serve a network without HTTPS.

## On the internet

Point a domain name at a Linux server that has Docker, then:

```
cd deploy
DOMAIN=records.example.org docker compose up -d
docker compose logs app     # shows the setup code
```

HTTPS certificates are obtained and renewed automatically.

## First day

1. **Backup → Set passphrase.** Write it on paper and lock it away. Without it, no backup can ever be opened.
2. **Backup → Back up now → Download.** Keep the copy on a USB drive in another building. Repeat weekly.
3. **Staff → Add staff.** One account per person, with only the roles they need. Have at least two system owners, so that one lost password does not lock you out.
4. Practise a restore on a spare computer before you depend on it.

## Settings

| Variable | Meaning | Default |
|---|---|---|
| `DHR_DATA` | Folder for the database | `data` |
| `DHR_KEY_FILE` | The encryption key. Keeping it on a different disk is safer | `data/master.key` |
| `DHR_BACKUP_DIR` | Where daily backups go. A second disk is best | `data/backups` |
| `DHR_TLS_CERT`, `DHR_TLS_KEY` | HTTPS certificate and key | none |
| `DHR_BEHIND_PROXY` | `1` only when an HTTPS proxy sits in front and the port is not reachable directly | off |
| `HOST`, `PORT` | Address to listen on | `127.0.0.1:8080`; `0.0.0.0:8443` with HTTPS |

## From the server's own screen

On a clinic server use `sudo dhr …` instead. Otherwise use the same settings as for `npm start`.

```
npm run cli -- backup
npm run cli -- backups
npm run cli -- restore <file>              stop the server first
npm run cli -- reset-password <username>
npm run cli -- verify-audit
```

## If something goes wrong

| Problem | Do this |
|---|---|
| Phone lost or stolen | Devices → Block device, at once |
| Someone leaves | Staff → their name → Turn off account. Ask them to sync first |
| Server broken or stolen | Install on another computer, set it up, then Backup → Restore |
| "Encryption key not found" | Put `master.key` back, or restore a backup. Never create a new one |
| Restored the wrong backup | The earlier data is in the data folder as `before-restore-….db` with its matching `.key` |

## Updating

Clinic server: run the install command again. Docker: make a backup, get the new version, then `docker compose up -d --build`. Devices offer staff an Update button.
