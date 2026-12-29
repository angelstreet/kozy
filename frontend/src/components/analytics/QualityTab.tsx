import { QualityMetric } from './types';

type Props = {
  lang: string;
  qualityMetrics: QualityMetric[];
};

export default function QualityTab({ lang, qualityMetrics }: Props) {
  return (
    <div className="space-y-4">
      <section className="bg-surface rounded-2xl p-5 border border-line">
        <p className="text-xs text-muted uppercase tracking-[0.2em]">
          {lang === 'fr' ? 'Qualité' : 'Quality'}
        </p>
        <h2 className="text-2xl font-semibold mt-2 text-ink">
          {lang === 'fr' ? 'Base qualité prête, avis encore manquants' : 'Quality foundation ready, review data still missing'}
        </h2>
        <p className="text-sm text-muted mt-2 max-w-3xl">
          {lang === 'fr'
            ? 'Kozy ne reçoit pas encore les notes ni les avis depuis Smoobu ou les plateformes. Cette vue montre ce qui est connu aujourd’hui et ce qu’il reste à ajouter.'
            : 'Kozy does not receive ratings or reviews from Smoobu or the booking platforms yet. This view shows what is known today and what is still to be added.'}
        </p>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {qualityMetrics.map(metric => (
          <div key={metric.label} className="bg-surface rounded-2xl p-4 border border-line">
            <p className="text-xs text-muted uppercase tracking-wide">{metric.label}</p>
            <p className="text-3xl font-semibold mt-2 text-ink">{metric.value}</p>
            <p className="text-sm text-muted mt-2">{metric.hint}</p>
          </div>
        ))}
      </div>

      <section className="bg-surface rounded-2xl p-5 border border-line">
        <p className="text-xs text-muted uppercase tracking-[0.2em]">
          {lang === 'fr' ? 'Prochaine étape' : 'Next unlock'}
        </p>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 mt-3 text-sm">
          <div className="rounded-xl border border-line p-4">
            <p className="font-semibold text-ink">
              {lang === 'fr' ? 'Avis et notes' : 'Reviews and ratings'}
            </p>
            <p className="text-muted mt-2">
              {lang === 'fr' ? 'Importer note moyenne, nombre d’avis, part de 5 étoiles et tendance mensuelle.' : 'Import average rating, review count, five-star share, and monthly trend.'}
            </p>
          </div>
          <div className="rounded-xl border border-line p-4">
            <p className="font-semibold text-ink">
              {lang === 'fr' ? 'Problèmes de séjour' : 'Stay issues'}
            </p>
            <p className="text-muted mt-2">
              {lang === 'fr' ? 'Suivre remboursements, incidents, litiges et temps de résolution.' : 'Track refunds, incidents, disputes, and resolution time.'}
            </p>
          </div>
          <div className="rounded-xl border border-line p-4">
            <p className="font-semibold text-ink">
              {lang === 'fr' ? 'Qualité de l’annonce' : 'Listing quality'}
            </p>
            <p className="text-muted mt-2">
              {lang === 'fr' ? 'Mesurer contenu, photos, séjour minimum, conversion et pistes d’amélioration.' : 'Measure content, photos, minimum stay, conversion, and optimization opportunities.'}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
