import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Download, KeyRound, LogOut, Monitor, Moon, Sun, Trash2, Upload, UserX } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Panel, Segmented } from '@/components/ui/Controls';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Switch } from '@/components/ui/Field';
import { Dialog } from '@/components/ui/Overlay';
import { useCurrentUser } from '@/hooks/useData';
import { useMoney } from '@/hooks/useMoney';
import { usePrefs, type ThemePref } from '@/store/prefs';
import { useFinance, type AuthResult } from '@/store/finance';
import { useUI } from '@/store/ui';
import { CURRENCIES, formatMoney, type CurrencyCode, type NumberLocale } from '@/utils/money';
import { formatDate, todayISO, type DateFormat } from '@/utils/dates';
import { profileForm } from '@/schemas';
import { backupSchema } from '@/schemas/api';
import { api, ApiError } from '@/services/api';
import { downloadFile, readFileText } from '@/utils/download';
import { scrollToElement } from '@/components/animations/Cinematic';

function Row({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-3 border-t border-line py-4 first:border-0 first:pt-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <label htmlFor={htmlFor} className="text-sm font-medium">{label}</label>
        {hint && <p className="mt-0.5 text-xs text-fg-3">{hint}</p>}
      </div>
      <div className="shrink-0 sm:min-w-[240px] sm:max-w-[320px]">{children}</div>
    </div>
  );
}

export default function SettingsPage() {
  const user = useCurrentUser();
  const prefs = usePrefs();
  const { base } = useMoney();
  const updateProfile = useFinance((s) => s.updateProfile);
  const importBackup = useFinance((s) => s.importBackup);
  const resetData = useFinance((s) => s.resetData);
  const deleteAccount = useFinance((s) => s.deleteAccountForever);
  const logout = useFinance((s) => s.logout);
  const toast = useUI((s) => s.toast);
  const navigate = useNavigate();
  const [name, setName] = useState(user?.name ?? '');
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'reset' | 'delete' | null>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // wait for the route transition to finish before scrolling to the section
    if (location.hash !== '#notifications') return;
    const t = setTimeout(() => scrollToElement(document.getElementById('notifications')), 950);
    return () => clearTimeout(t);
  }, []);

  const saveName = () => {
    const r = profileForm.safeParse({ name });
    if (!r.success) {
      setNameErr(r.error.issues[0].message);
      return;
    }
    setNameErr(null);
    updateProfile({ name: r.data.name });
    toast({ tone: 'success', title: 'Profile saved' });
  };

  const onBackup = async (file?: File) => {
    if (!file) return;
    try {
      const text = await readFileText(file);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error('That file isn’t valid JSON.');
      }
      if ((json as { version?: unknown })?.version === 1) throw new Error('This backup is from the old browser-only version of Cadence and can’t be restored.');
      const parsed = backupSchema.safeParse(json);
      if (!parsed.success) throw new Error(`Not a valid Cadence backup (${parsed.error.issues[0]?.path.join('.') || 'format'}).`);
      setBusy(true);
      const r = await importBackup(parsed.data);
      if (!r.ok) throw new Error(r.reason);
      toast({ tone: 'success', title: 'Backup restored', body: `${parsed.data.data.transactions.length} transactions loaded.` });
    } catch (e) {
      toast({ tone: 'danger', title: 'Import failed', body: (e as Error).message });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onExport = async () => {
    try {
      setBusy(true);
      // let queued edits land first so the file includes them
      await new Promise<void>((res) => {
        if (useFinance.getState().pending === 0) return res();
        const stop = useFinance.subscribe((s) => s.pending === 0 && (stop(), res()));
      });
      const backup = await api.me.export();
      downloadFile(`cadence-backup-${todayISO()}.json`, JSON.stringify(backup, null, 2), 'application/json');
      toast({ tone: 'success', title: 'Backup downloaded' });
    } catch (e) {
      toast({ tone: 'danger', title: 'Export failed', body: e instanceof ApiError ? e.detail : 'Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const n = prefs.notifications;
  const sample = formatMoney(12345678, { currency: prefs.currency, locale: prefs.locale });

  return (
    <>
      <PageHeader eyebrow="Workspace" title="Settings" description="Your data is stored on the Cadence server. Display preferences are saved in this browser." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel eyebrow="Profile" title="You">
          <Row label="Display name" htmlFor="set-name" hint={`@${user?.username} · ${user?.role === 'admin' ? 'administrator' : 'personal workspace'}`}>
            <div className="flex gap-2">
              <Input id="set-name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameErr} maxLength={60} />
              <Button variant="secondary" onClick={saveName} disabled={name === user?.name}>Save</Button>
            </div>
            {nameErr && <p role="alert" className="mt-1 text-xs text-neg">{nameErr}</p>}
          </Row>
          <Row label="Theme" hint="Vanilla is the default; Moonstone night is the dark variant.">
            <Segmented<ThemePref>
              label="Theme"
              value={prefs.theme}
              onChange={(v) => prefs.set({ theme: v })}
              className="w-full"
              options={[
                { value: 'dark', label: <span className="flex items-center justify-center gap-1.5"><Moon size={13} />Dark</span> },
                { value: 'light', label: <span className="flex items-center justify-center gap-1.5"><Sun size={13} />Light</span> },
                { value: 'system', label: <span className="flex items-center justify-center gap-1.5"><Monitor size={13} />Auto</span> },
              ]}
            />
          </Row>
          <Row label="Reduce motion" hint="Auto follows your operating system setting.">
            <Segmented label="Reduce motion" value={prefs.reduceMotion} onChange={(v) => prefs.set({ reduceMotion: v })} className="w-full" options={[{ value: 'system', label: 'Auto' }, { value: 'on', label: 'Reduced' }, { value: 'off', label: 'Full' }]} />
          </Row>
          <Row label="3D scenes" hint="WebGL vault, pulse orb and skyline. Auto turns them off on low-memory or data-saver devices.">
            <Segmented label="3D scenes" value={prefs.effects3d} onChange={(v) => prefs.set({ effects3d: v })} className="w-full" options={[{ value: 'auto', label: 'Auto' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
          </Row>
          <Row label="Smooth scrolling" hint="Inertial wheel scrolling (touch stays native).">
            <div className="flex justify-end"><Switch checked={prefs.smoothScroll} onChange={(v) => prefs.set({ smoothScroll: v })} label="Smooth scrolling" /></div>
          </Row>
          <Row label="Film transitions" hint="Page changes play as a short cut with the page title.">
            <div className="flex justify-end"><Switch checked={prefs.filmTransitions} onChange={(v) => prefs.set({ filmTransitions: v })} label="Film transitions" /></div>
          </Row>
          <Row label="Hide amounts" hint="Masks figures for screen sharing. Shortcut: eye icon in the top bar.">
            <div className="flex justify-end"><Switch checked={prefs.hideAmounts} onChange={(v) => prefs.set({ hideAmounts: v })} label="Hide amounts" /></div>
          </Row>
        </Panel>

        <Panel eyebrow="Formats" title="Currency & numbers">
          <Row label="Display currency" htmlFor="set-cur" hint={`Data is stored in ${base}. Other currencies convert at fixed reference rates.`}>
            <Select id="set-cur" value={prefs.currency} onChange={(e) => prefs.set({ currency: e.target.value as CurrencyCode })}>
              {Object.values(CURRENCIES).map((c) => (
                <option key={c.code} value={c.code}>{c.code} · {c.name}{c.code !== base ? ` (1 ${c.code} = ₹${(c.inrPaise / 100).toFixed(2)})` : ''}</option>
              ))}
            </Select>
          </Row>
          <Row label="Number format" htmlFor="set-loc" hint={<span className="num">Preview: {sample}</span>}>
            <Select id="set-loc" value={prefs.locale} onChange={(e) => prefs.set({ locale: e.target.value as NumberLocale })}>
              <option value="en-IN">1,23,45,678.00 (Indian)</option>
              <option value="en-US">12,345,678.00 (International)</option>
              <option value="de-DE">12.345.678,00 (European)</option>
              <option value="fr-FR">12 345 678,00 (French)</option>
            </Select>
          </Row>
          <Row label="Date format" htmlFor="set-date" hint={`Preview: ${formatDate(todayISO(), prefs.dateFormat)}`}>
            <Select id="set-date" value={prefs.dateFormat} onChange={(e) => prefs.set({ dateFormat: e.target.value as DateFormat })}>
              {(['DD MMM YYYY', 'MMM DD, YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'] as DateFormat[]).map((f) => <option key={f} value={f}>{f}</option>)}
            </Select>
          </Row>
        </Panel>

        <Panel eyebrow="Alerts" title="Notifications" id="notifications">
          {([
            ['budget', 'Budget thresholds', 'When a budget passes 80%.'],
            ['overspend', 'Overspending', 'When a budget goes over its limit.'],
            ['goals', 'Goal milestones', 'At 25, 50, 75 and 100%.'],
            ['upcoming', 'Upcoming payments', 'Bills due within 3 days.'],
            ['summary', 'Monthly summary', 'Last month’s totals, at the start of each month.'],
            ['transactions', 'Transaction activity', 'When you add income, expenses or transfers.'],
          ] as [keyof typeof n, string, string][]).map(([k, l, h]) => (
            <Row key={k} label={l} hint={h}>
              <div className="flex justify-end"><Switch checked={n[k]} onChange={(v) => prefs.set({ notifications: { ...n, [k]: v } })} label={l} /></div>
            </Row>
          ))}
        </Panel>

        {user?.role === 'user' && (
          <Panel eyebrow="Data" title="Backup & reset">
            <Row label="Export backup" hint="All of your records as a JSON file.">
              <Button variant="secondary" className="w-full" icon={<Download size={15} />} onClick={onExport} disabled={busy}>
                Download JSON
              </Button>
            </Row>
            <Row label="Import backup" hint="Replaces your current data. Checked before anything changes. Max 5 MB.">
              <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => onBackup(e.target.files?.[0])} aria-label="Choose backup file" />
              <Button variant="secondary" className="w-full" icon={<Upload size={15} />} onClick={() => fileRef.current?.click()} disabled={busy}>Restore from JSON</Button>
            </Row>
            <Row label="Start fresh" hint="Erases every transaction, budget, goal and schedule, then restores the default categories.">
              <Button variant="danger" className="w-full" icon={<Trash2 size={15} />} onClick={() => setConfirm('reset')}>Erase my data</Button>
            </Row>
          </Panel>
        )}

        <Panel eyebrow="Security" title="Account">
          <Row label="Password" hint="Changing it signs you out on your other devices.">
            <Button variant="secondary" className="w-full" icon={<KeyRound size={15} />} onClick={() => setPwOpen(true)}>Change password</Button>
          </Row>
          <Row label="Sign out" hint="Ends the session on this device.">
            <Button variant="secondary" className="w-full" icon={<LogOut size={15} />} onClick={() => { void logout(); navigate('/login', { replace: true }); }}>Sign out</Button>
          </Row>
          <Row label="Delete account" hint="Removes your account and all of its data from the server. This can’t be undone.">
            <Button variant="danger" className="w-full" icon={<UserX size={15} />} onClick={() => setConfirm('delete')}>Delete account</Button>
          </Row>
        </Panel>
      </div>

      <PasswordConfirm
        open={confirm === 'reset'}
        onClose={() => setConfirm(null)}
        title="Erase all of your data?"
        body="Every transaction, account, budget, goal, schedule, debt and split group is deleted. Export a backup first if you might want it back."
        confirmLabel="Erase everything"
        run={async (pw) => {
          const r = await resetData(pw);
          if (r.ok) toast({ tone: 'success', title: 'Fresh start', body: 'Default categories and a main account are ready.' });
          return r;
        }}
      />
      <PasswordConfirm
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        title="Delete your account?"
        body="Your account and everything in it are permanently removed. You’ll be signed out."
        confirmLabel="Delete account"
        run={async (pw) => {
          const r = await deleteAccount(pw);
          if (r.ok) {
            navigate('/login', { replace: true });
            toast({ tone: 'info', title: 'Account deleted' });
          }
          return r;
        }}
      />
      <ChangePassword open={pwOpen} onClose={() => setPwOpen(false)} />
    </>
  );
}

/** A destructive action that needs the account password to go through. */
function PasswordConfirm({ open, onClose, title, body, confirmLabel, run }: {
  open: boolean; onClose: () => void; title: string; body: string; confirmLabel: string; run: (password: string) => Promise<AuthResult>;
}) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (busy) return;
    setPw('');
    setErr(null);
    onClose();
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw) return setErr('Enter your password.');
    setBusy(true);
    const r = await run(pw);
    setBusy(false);
    if (!r.ok) return setErr(r.reason);
    setPw('');
    setErr(null);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      size="sm"
      title={title}
      description={body}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
          <Button variant="danger" type="submit" form="pw-confirm" disabled={busy}>{busy ? 'Working…' : confirmLabel}</Button>
        </>
      }
    >
      <form id="pw-confirm" onSubmit={submit} noValidate>
        <Field label="Your password" error={err ?? undefined}>
          {(p) => <Input {...p} type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} data-autofocus />}
        </Field>
      </form>
    </Dialog>
  );
}

function ChangePassword({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useUI((s) => s.toast);
  const [v, setV] = useState({ current: '', next: '', again: '' });
  const [err, setErr] = useState<{ field: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (busy) return;
    setV({ current: '', next: '', again: '' });
    setErr(null);
    onClose();
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.current) return setErr({ field: 'current', message: 'Enter your current password.' });
    if (v.next.length < 8) return setErr({ field: 'next', message: 'Use at least 8 characters.' });
    if (v.next !== v.again) return setErr({ field: 'again', message: 'The passwords don’t match.' });
    setBusy(true);
    try {
      await api.auth.changePassword(v.current, v.next);
      toast({ tone: 'success', title: 'Password changed', body: 'Other devices were signed out.' });
      setBusy(false);
      close();
    } catch (e2) {
      setBusy(false);
      const ae = e2 instanceof ApiError ? e2 : null;
      setErr({ field: ae?.field ?? 'current', message: ae?.detail ?? 'Something went wrong.' });
    }
  };
  const f = (k: keyof typeof v, label: string, auto: string) => (
    <Field label={label} error={err?.field === k ? err.message : undefined}>
      {(p) => <Input {...p} type="password" autoComplete={auto} value={v[k]} maxLength={128} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}
    </Field>
  );
  return (
    <Dialog
      open={open}
      onClose={close}
      size="sm"
      title="Change password"
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
          <Button variant="primary" type="submit" form="pw-change" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
        </>
      }
    >
      <form id="pw-change" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {f('current', 'Current password', 'current-password')}
        {f('next', 'New password', 'new-password')}
        {f('again', 'Repeat new password', 'new-password')}
      </form>
    </Dialog>
  );
}
