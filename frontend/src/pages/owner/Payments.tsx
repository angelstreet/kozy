import { apiFetch } from '@/api';
import { useApp } from '@/contexts/AppContext';
import { t } from '@/i18n';
import { useProperties } from '@/hooks/useProperties';
import EmptyState from '@/components/EmptyState';
import { useEffect, useState } from 'react';
import { CheckCircle2, Clock } from 'lucide-react';

interface Payment {
  id: number;
  cleaner_id: number;
  task_id: number;
  amount: number;
  paid: number;
  paid_at: string | null;
  cleaner_name: string;
  task_date: string;
  property_name: string;
}

export default function Payments() {
  const { lang } = useApp();
  const fr = lang === 'fr';
  const locale = fr ? 'fr-FR' : 'en-GB';
  const { loading, isEmpty } = useProperties();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [filter, setFilter] = useState<'all' | 'unpaid' | 'paid'>('all');

  useEffect(() => {
    if (!isEmpty) {
      apiFetch('/payments').then(r => r.json()).then(d => setPayments(Array.isArray(d) ? d : [])).catch(() => {});
    }
  }, [isEmpty]);

  const togglePaid = async (p: Payment) => {
    const res = await apiFetch(`/payments/${p.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paid: !p.paid }),
    });
    if (res.ok) {
      const updated = await res.json();
      setPayments(prev => prev.map(x => x.id === p.id ? { ...x, ...updated } : x));
    }
  };

  const filtered = payments.filter(p => {
    if (filter === 'unpaid') return !p.paid;
    if (filter === 'paid') return p.paid;
    return true;
  });

  const totalUnpaid = payments.filter(p => !p.paid).reduce((s, p) => s + p.amount, 0);

  if (loading) return <div className="p-4 text-center text-muted" role="status">{fr ? 'Chargement…' : 'Loading…'}</div>;

  if (isEmpty) {
    return (
      <div className="p-4">
        <h1 className="page-title mb-4">{t('payments', lang)}</h1>
        <EmptyState
          emoji="💰"
          title={fr ? 'Rien à suivre pour le moment' : 'Nothing to track yet'}
          subtitle={fr ? 'Les paiements apparaîtront ici dès que vous aurez des logements et des ménages prévus.' : 'Payment tracking will appear here once you have properties and cleanings scheduled.'}
          ctaLabel={fr ? 'Ajouter un logement' : 'Add a property'}
          ctaTo="/add-property"
        />
      </div>
    );
  }

  const money = (n: number) => n.toLocaleString(locale, { style: 'currency', currency: 'EUR' });
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const labels = { all: fr ? 'Tous' : 'All', unpaid: fr ? 'À payer' : 'To pay', paid: fr ? 'Payés' : 'Paid' };

  return (
    <div className="px-4 lg:px-8 pt-2 lg:pt-4 pb-6 space-y-4 max-w-3xl">
      <h1 className="page-title">{t('payments', lang)}</h1>

      {totalUnpaid > 0 && (
        <div className="bg-warn-tint text-warn rounded-xl p-4">
          <p className="text-sm">{fr ? 'Reste à payer' : 'Outstanding'}</p>
          <p className="text-2xl font-semibold tabular-nums">{money(totalUnpaid)}</p>
        </div>
      )}

      <div className="flex gap-2" role="group" aria-label={fr ? 'Filtrer' : 'Filter'}>
        {(['all', 'unpaid', 'paid'] as const).map(f => (
          <button key={f} type="button" onClick={() => setFilter(f)} aria-pressed={filter === f}
            className={`chip min-h-[44px] px-4 ${filter === f ? 'chip-on' : ''}`}>{labels[f]}</button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p className="text-muted text-center py-8">{fr ? 'Aucun paiement' : 'No payments'}</p>
      ) : (
        <div className="card divide-y divide-line">
          {filtered.map(p => (
            <div key={p.id} className="px-4 py-3 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-[15px] font-semibold truncate">{p.cleaner_name}</p>
                <p className="text-[13px] text-muted mt-0.5">{p.property_name} · <span className="whitespace-nowrap">{day(p.task_date)}</span></p>
              </div>
              <span className="font-semibold tabular-nums">{money(p.amount)}</span>
              <button type="button" onClick={() => togglePaid(p)}
                title={p.paid ? (fr ? 'Marquer à payer' : 'Mark as to pay') : (fr ? 'Marquer payé' : 'Mark as paid')}
                className={`btn text-[13px] px-3 min-w-[92px] flex-none ${p.paid ? 'bg-tint text-accent' : 'bg-warn-tint text-warn'}`}>
                {p.paid ? <CheckCircle2 size={16} aria-hidden /> : <Clock size={16} aria-hidden />}
                {p.paid ? (fr ? 'Payé' : 'Paid') : (fr ? 'À payer' : 'To pay')}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
