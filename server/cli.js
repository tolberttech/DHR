// Maintenance from the server's own screen. Stop the server before "restore".
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Context } from './context.js';
import { createBackup, listBackups, restoreBackup } from './backup.js';
import { resetPassword } from './auth.js';

const [cmd, arg] = process.argv.slice(2);
process.umask(0o077); // files are readable by this account only
const env = process.env;
const HELP = `Usage: npm run cli -- <command>
  backup                    make a backup now
  backups                   list backups
  restore <file>            replace all data with a backup (stop the server first)
  reset-password <username> give someone a new temporary password
  verify-audit              check that the audit log has not been changed`;
if (!['backup', 'backups', 'restore', 'reset-password', 'verify-audit'].includes(cmd)) { console.log(HELP); process.exit(cmd ? 1 : 0); }
try {
  const ctx = new Context({ dataDir: resolve(env.DHR_DATA ?? 'data'), keyFile: env.DHR_KEY_FILE, backupDir: env.DHR_BACKUP_DIR });
  if (cmd === 'backup') console.log('Saved', (await createBackup(ctx, null)).name);
  if (cmd === 'backups') for (const b of listBackups(ctx)) console.log(b.name, `${(b.size / 1e6).toFixed(1)} MB`);
  if (cmd === 'verify-audit') { const r = ctx.verifyAudit(); console.log(r.ok ? `OK: ${r.count} entries, unchanged.` : `PROBLEM at entry ${r.brokenAt}.`); process.exitCode = r.ok ? 0 : 1; }
  if (cmd === 'reset-password') {
    const u = ctx.db.get('SELECT id FROM users WHERE username=?', String(arg).toLowerCase());
    if (!u) throw new Error('No such user.');
    console.log('Temporary password:', await resetPassword(ctx, null, u.id));
  }
  if (cmd === 'restore') {
    if (!arg) throw new Error('Give the backup file name.');
    let pass = env.DHR_PASSPHRASE;
    if (!pass) { const rl = createInterface({ input: process.stdin, output: process.stdout }); pass = await rl.question('Recovery passphrase: '); rl.close(); }
    const r = await restoreBackup(ctx, null, resolve(arg), pass);
    console.log('Restored. The previous data was kept at', r.keptAs);
  }
  ctx.db.close();
} catch (e) { console.error('Failed:', e.message); process.exit(1); }
