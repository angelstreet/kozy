import { AnalyticsTab } from './types';

type Props = {
  activeTab: AnalyticsTab;
  onChange: (tab: AnalyticsTab) => void;
  lang: string;
  showQuality: boolean;
};

const TABS: Array<{ key: AnalyticsTab; en: string; fr: string }> = [
  { key: 'earnings', en: 'Earnings', fr: 'Revenus' },
  { key: 'performance', en: 'Performance', fr: 'Performance' },
  { key: 'quality', en: 'Quality', fr: 'Qualité' },
  { key: 'reports', en: 'Reports', fr: 'Rapports' },
];

export default function AnalyticsTabs({ activeTab, onChange, lang, showQuality }: Props) {
  return (
    <div className="overflow-x-auto">
      <div className="flex gap-2 min-w-max">
        {TABS.filter(tab => tab.key !== 'quality' || showQuality).map(tab => (
          <button
            key={tab.key}
            onClick={() => onChange(tab.key)}
            className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold transition-colors ${
              activeTab === tab.key
                ? 'bg-accent text-accent-ink'
                : 'bg-surface text-muted border border-line'
            }`}
          >
            {lang === 'fr' ? tab.fr : tab.en}
          </button>
        ))}
      </div>
    </div>
  );
}
