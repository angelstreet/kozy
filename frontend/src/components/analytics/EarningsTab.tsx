import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import DistributionDonut from './DistributionDonut';
import { tooltipLine, tooltipProps } from './chartTooltip';
import { DistributionDatum, RevenueHistogramRow } from './types';

type PropertyOption = {
  id: number;
  name: string;
  color: string;
};

type Props = {
  lang: string;
  histogramTitle: string;
  totalRevenue: number;
  totalBookedNights: number;
  upcomingRevenue: number;
  cleanerCost: number;
  netCashflow: number;
  revenueHistogramData: RevenueHistogramRow[];
  visibleProperties: PropertyOption[];
  distributionData: DistributionDatum[];
  fmt: (n: number) => string;
};

export default function EarningsTab({
  lang,
  histogramTitle,
  totalRevenue,
  totalBookedNights,
  upcomingRevenue,
  cleanerCost,
  netCashflow,
  revenueHistogramData,
  visibleProperties,
  distributionData,
  fmt,
}: Props) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.8fr)_minmax(320px,1fr)] gap-4">
        <section className="bg-surface rounded-2xl p-4 border border-line">
          <p className="text-xs text-muted uppercase tracking-[0.2em] mb-2">
            {histogramTitle}
          </p>
          <div className="flex flex-col gap-1 mb-4">
            <p className="text-3xl font-semibold text-ink">{fmt(totalRevenue)}</p>
            <p className="text-sm text-muted">
              {totalBookedNights} {lang === 'fr' ? 'nuits réservées dans la période' : 'booked nights in range'}
            </p>
          </div>
          {revenueHistogramData.some(row => Number(row.total) > 0) ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={revenueHistogramData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--line))" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'rgb(var(--muted))' }} />
                <YAxis width={48} tick={{ fontSize: 11, fill: 'rgb(var(--muted))' }} />
                <Tooltip
                  {...tooltipProps}
                  cursor={{ fill: 'rgb(var(--line) / 0.5)' }}
                  formatter={(value?: number, name?: string, item?: { color?: string }) =>
                    [tooltipLine(name, fmt(value ?? 0), item?.color), null]}
                />
                <Legend formatter={(name: string) => <span className="text-ink">{name}</span>} />
                {visibleProperties.map(property => (
                  <Bar
                    key={property.id}
                    dataKey={`prop_${property.id}`}
                    name={property.name}
                    fill={property.color || '#6B7280'}
                    radius={[4, 4, 0, 0]}
                  />
                ))}
                <Bar
                  dataKey="total"
                  name="Total"
                  fill="rgb(var(--ink))"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[260px] flex items-center justify-center text-sm text-muted">
              {lang === 'fr' ? 'Aucune donnée pour cette période' : 'No data for this period'}
            </div>
          )}
        </section>

        <section className="bg-surface rounded-2xl p-4 border border-line">
          <p className="text-xs text-muted uppercase tracking-[0.2em] mb-3">
            {lang === 'fr' ? 'Répartition des revenus' : 'Revenue distribution'}
          </p>
          {distributionData.length > 0 ? (
            <DistributionDonut data={distributionData} total={totalRevenue} fmt={fmt} />
          ) : (
            <div className="h-[260px] flex items-center justify-center text-sm text-muted">
              {lang === 'fr' ? 'Aucune donnée' : 'No data'}
            </div>
          )}
        </section>
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-surface rounded-2xl p-4 border border-line">
          <p className="text-xs text-muted uppercase tracking-wide">
            {lang === 'fr' ? 'Revenu réservé' : 'Booked revenue'}
          </p>
          <p className="text-2xl font-semibold mt-2 text-ink">{fmt(upcomingRevenue)}</p>
        </div>
        <div className="bg-surface rounded-2xl p-4 border border-line">
          <p className="text-xs text-muted uppercase tracking-wide">
            {lang === 'fr' ? 'Nuits vendues' : 'Sold nights'}
          </p>
          <p className="text-2xl font-semibold mt-2 text-ink">{totalBookedNights}</p>
        </div>
        <div className="bg-surface rounded-2xl p-4 border border-line">
          <p className="text-xs text-muted uppercase tracking-wide">
            {lang === 'fr' ? 'Ménage' : 'Cleaning'}
          </p>
          <p className="text-2xl font-semibold mt-2 text-danger">{cleanerCost > 0 ? '-' : ''}{fmt(cleanerCost)}</p>
        </div>
        <div className={`rounded-2xl p-4 shadow-sm ${netCashflow >= 0 ? 'bg-tint' : 'bg-danger-tint'}`}>
          <p className="text-xs text-muted uppercase tracking-wide">
            {lang === 'fr' ? 'Cash-flow net' : 'Net cashflow'}
          </p>
          <p className={`text-2xl font-semibold mt-2 ${netCashflow >= 0 ? 'text-accent' : 'text-danger'}`}>
            {netCashflow >= 0 ? '+' : ''}{fmt(netCashflow)}
          </p>
        </div>
      </div>
    </div>
  );
}
