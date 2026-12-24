import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Context } from './context.js';
import { createApp } from './app.js';
import { backupIfDue } from './backup.js';

process.umask(0o077); // files are readable by this account only
const env = process.env;
const ctx = new Context({ dataDir: resolve(env.DHR_DATA ?? 'data'), keyFile: env.DHR_KEY_FILE, backupDir: env.DHR_BACKUP_DIR });
const tls = env.DHR_TLS_CERT ? { cert: readFileSync(env.DHR_TLS_CERT), key: readFileSync(env.DHR_TLS_KEY) } : null;
const trustProxy = env.DHR_BEHIND_PROXY === '1';
const host = env.HOST ?? (tls ? '0.0.0.0' : '127.0.0.1');
const port = Number(env.PORT ?? (tls ? 8443 : 8080));
if (!tls && !trustProxy && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
  console.error('Refusing to serve health records over an unprotected network.\nSet DHR_TLS_CERT and DHR_TLS_KEY (see docs/DEPLOYMENT.md), or DHR_BEHIND_PROXY=1 behind an HTTPS proxy.');
  process.exit(1);
}
const { server, setupCode } = createApp(ctx, { tls, trustProxy });
server.listen(port, host, () => {
  console.log(`Health records running at ${tls ? 'https' : 'http'}://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  if (setupCode) console.log(`\n  First-time setup code: ${setupCode}\n  Open the address above and enter this code to create the owner account.\n`);
});
backupIfDue(ctx);
setInterval(() => backupIfDue(ctx), 36e5).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { server.close(); server.closeAllConnections(); ctx.db.close(); process.exit(0); });
