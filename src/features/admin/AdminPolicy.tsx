import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Panel } from '@/components/ui/Controls';
import { Button, IconButton } from '@/components/ui/Button';
import { Input, MoneyInput } from '@/components/ui/Field';
import { useMoney } from '@/hooks/useMoney';
import { useFinance } from '@/store/finance';
import { useUI } from '@/store/ui';
import { minorToDecimalString, parseMoney } from '@/utils/money';

export default function AdminPolicy() {
  const policy = useFinance((s) => s.policy);
  const update = useFinance((s) => s.updatePolicy);
  const toast = useUI((s) => s.toast);
  const { symbol, toDisplay, fromDisplay } = useMoney();
  const [rows, setRows] = useState(() => Object.entries(policy.defaults).map(([name, v]) => ({ name, value: minorToDecimalString(toDisplay(v)) })));
  const [errors, setErrors] = useState<Record<number, string>>({});

  const save = () => {
    const errs: Record<number, string> = {};
    const out: Record<string, number> = {};
    rows.forEach((r, i) => {
      const name = r.name.trim();
      const v = parseMoney(r.value);
      if (!name) errs[i] = 'Name required';
      else if (v === null || v < 0) errs[i] = 'Invalid amount';
      else if (out[name] !== undefined) errs[i] = 'Duplicate category';
      else out[name] = fromDisplay(v);
    });
    setErrors(errs);
    if (Object.keys(errs).length) return;
    update(out);
    toast({ tone: 'success', title: 'Default policy saved', body: 'Applies to accounts created from now on.' });
  };

  return (
    <>
      <PageHeader eyebrow="Admin" title="Policy" description="Default budgets for new accounts." />
      <div className="max-w-2xl">
        <Panel eyebrow="New accounts" title="Default monthly budget policy">
          <p className="mb-4 text-sm text-fg-3">Matched to category names when a profile is created.</p>
          <ul className="flex flex-col gap-2">
            {rows.map((r, i) => (
              <li key={i} className="flex items-start gap-2">
                <div className="flex-1">
                  <Input value={r.name} aria-label="Category name" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-invalid={!!errors[i]} />
                  {errors[i] && <p className="mt-1 text-xs text-neg">{errors[i]}</p>}
                </div>
                <div className="w-40"><MoneyInput symbol={symbol} value={r.value} aria-label={`${r.name} limit`} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} /></div>
                <IconButton label={`Remove ${r.name}`} tone="danger" onClick={() => setRows(rows.filter((_, j) => j !== i))}><X size={15} /></IconButton>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex gap-2">
            <Button variant="ghost" icon={<Plus size={14} />} onClick={() => setRows([...rows, { name: '', value: '' }])}>Add row</Button>
            <Button variant="primary" className="ml-auto" onClick={save}>Save policy</Button>
          </div>
        </Panel>
      </div>
    </>
  );
}
