/**
 * Creates (or resets the password of) an admin account:
 *   npm run admin:create -- <username> "<Full name>"
 * The password comes from CADENCE_ADMIN_PASSWORD, or is asked for interactively.
 */
import { createInterface } from 'node:readline/promises';
import { adminUserBody } from '@/schemas/api';
import { uid } from '@/utils/id';
import { audit } from '../auth';
import { loadConfig } from '../config';
import { openDb } from '../db';
import { hashPassword } from '../security';

const [username, name = 'Administrator'] = process.argv.slice(2);
if (!username) {
  console.error('Usage: npm run admin:create -- <username> "<Full name>"');
  process.exit(1);
}

let password = process.env.CADENCE_ADMIN_PASSWORD;
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question('Password (min 8 characters): ');
  rl.close();
}

const v = adminUserBody.safeParse({ username, name, password, role: 'admin' });
if (!v.success) {
  console.error(v.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
  process.exit(1);
}

const cfg = loadConfig();
const db = await openDb({ url: cfg.databaseUrl, dataDir: cfg.pgliteDir });
try {
  const hash = await hashPassword(v.data.password);
  const existing = await db.get<{ id: string }>(`SELECT id FROM users WHERE username = $u`, { u: v.data.username });
  if (existing) {
    await db.run(`UPDATE users SET password_hash = $h, role = 'admin', status = 'active' WHERE id = $id`, { h: hash, id: existing.id });
    await db.run(`DELETE FROM sessions WHERE user_id = $id`, { id: existing.id });
    await audit(db, null, 'Admin reset', `Password and admin role reset for “${v.data.username}” from the command line.`);
    console.log(`Updated “${v.data.username}”: admin role, new password.`);
  } else {
    await db.run(`INSERT INTO users (id, username, name, role, password_hash, created_at) VALUES ($id, $u, $n, 'admin', $h, $d)`, {
      id: uid('usr'), u: v.data.username, n: v.data.name, h: hash, d: new Date().toISOString().slice(0, 10),
    });
    await audit(db, null, 'Admin created', `Admin “${v.data.username}” created from the command line.`);
    console.log(`Created admin “${v.data.username}”.`);
  }
} finally {
  await db.close();
}
