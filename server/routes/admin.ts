/** Admin-only: people, the cross-user ledger view, the audit trail and the default budget policy. */
import { Hono } from 'hono';
import { adminUserBody, adminUserPatch, policyBody } from '@/schemas/api';
import { uid } from '@/utils/id';
import { audit, requireRole } from '../auth';
import { isUniqueViolation, type Db } from '../db';
import { getPolicy, seedWorkspace, setPolicy } from '../defaults';
import { body, conflict, HttpError, notFound, todayFor, type Env } from '../http';
import { toAccount, toAudit, toCategory, toTransaction, toUser } from '../repo';
import { hashPassword } from '../security';

const AUDIT_PAGE = 2000;

export function adminRoutes(db: Db) {
  const r = new Hono<Env>();
  r.use('*', requireRole('admin'));

  const userOr404 = async (id: string) => {
    const row = await db.get<Record<string, unknown>>(`SELECT * FROM users WHERE id = $id`, { id });
    if (!row) throw notFound('User');
    return toUser(row);
  };
  /** Refuses changes that would leave nobody able to administer the system. */
  const guardLastAdmin = async (target: { id: string; role: string }) => {
    if (target.role !== 'admin') return;
    const { n } = (await db.get<{ n: number }>(`SELECT COUNT(*) n FROM users WHERE role = 'admin' AND status = 'active' AND id <> $id`, { id: target.id }))!;
    if (!n) throw conflict('That would leave no active admin.');
  };

  r.get('/snapshot', async (c) =>
    c.json({
      users: (await db.all<Record<string, unknown>>(`SELECT * FROM users ORDER BY created_at, seq`)).map(toUser),
      accounts: (await db.all<Record<string, unknown>>(`SELECT * FROM accounts ORDER BY seq`)).map(toAccount),
      categories: (await db.all<Record<string, unknown>>(`SELECT * FROM categories ORDER BY seq`)).map(toCategory),
      transactions: (await db.all<Record<string, unknown>>(`SELECT * FROM transactions ORDER BY date DESC, created_at DESC`)).map(toTransaction),
      audit: (await db.all<Record<string, unknown>>(`SELECT * FROM audit_log ORDER BY at DESC, seq DESC LIMIT ${AUDIT_PAGE}`)).map(toAudit),
      policy: { defaults: await getPolicy(db) },
    }),
  );

  r.post('/users', async (c) => {
    const v = await body(c, adminUserBody);
    if (await db.get(`SELECT 1 FROM users WHERE username = $u`, { u: v.username })) throw conflict('That username is taken.');
    const hash = await hashPassword(v.password);
    const id = uid('usr');
    try {
      await db.tx(async () => {
        await db.run(`INSERT INTO users (id, username, name, role, password_hash, created_at) VALUES ($id,$un,$n,$r,$h,$d)`, {
          id, un: v.username, n: v.name, r: v.role, h: hash, d: todayFor(c),
        });
        if (v.role === 'user') await seedWorkspace(db, id);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('That username is taken.');
      throw e;
    }
    await audit(db, c.get('user'), 'User created', `Created ${v.role} account “${v.username}”.`);
    return c.json(await userOr404(id), 201);
  });

  r.patch('/users/:id', async (c) => {
    const v = await body(c, adminUserPatch);
    const target = await userOr404(c.req.param('id'));
    if (target.id === c.get('user').id) throw new HttpError(409, 'conflict', 'You can’t change your own status.');
    if (v.status === 'suspended') await guardLastAdmin(target);
    await db.tx(async () => {
      await db.run(`UPDATE users SET status = $s WHERE id = $id`, { s: v.status, id: target.id });
      if (v.status === 'suspended') await db.run(`DELETE FROM sessions WHERE user_id = $id`, { id: target.id }); // signed out everywhere
    });
    if (v.status !== target.status) await audit(db, c.get('user'), 'User status changed', `“${target.username}” is now ${v.status}.`);
    return c.json(await userOr404(target.id));
  });

  r.delete('/users/:id', async (c) => {
    const target = await userOr404(c.req.param('id'));
    if (target.id === c.get('user').id) throw new HttpError(409, 'conflict', 'You can’t delete your own account here.');
    await guardLastAdmin(target);
    await db.tx(async () => {
      // children before parents so category/account references never dangle mid-delete
      await db.run(`DELETE FROM transactions WHERE user_id = $id`, { id: target.id });
      await db.run(`DELETE FROM recurring WHERE user_id = $id`, { id: target.id });
      await db.run(`DELETE FROM users WHERE id = $id`, { id: target.id });
    });
    await audit(db, c.get('user'), 'User deleted', `Deleted “${target.username}” and all of their records.`);
    return c.body(null, 204);
  });

  r.delete('/transactions/:id', async (c) => {
    const row = await db.get<Record<string, unknown>>(`SELECT t.*, u.username FROM transactions t JOIN users u ON u.id = t.user_id WHERE t.id = $id`, {
      id: c.req.param('id'),
    });
    if (!row) throw notFound('Transaction');
    await db.run(`DELETE FROM transactions WHERE id = $id`, { id: row.id as string });
    await audit(db, c.get('user'), 'Transaction deleted', `Removed “${row.title}” (${((row.amount as number) / 100).toFixed(2)}) from ${row.username}.`);
    return c.body(null, 204);
  });

  r.delete('/audit', async (c) => {
    await db.run(`DELETE FROM audit_log`);
    await audit(db, c.get('user'), 'Audit cleared', 'Audit trail was cleared.');
    return c.json({ audit: (await db.all<Record<string, unknown>>(`SELECT * FROM audit_log ORDER BY at DESC`)).map(toAudit) });
  });

  r.put('/policy', async (c) => {
    const v = await body(c, policyBody);
    await setPolicy(db, v.defaults);
    await audit(db, c.get('user'), 'Policy updated', `Default budget policy now covers ${Object.keys(v.defaults).length} categories.`);
    return c.json({ defaults: await getPolicy(db) });
  });

  return r;
}
