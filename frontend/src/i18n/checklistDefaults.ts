// The default checklist and product list are stored in French (backend/src/cleaning/visit.ts). While a text is still
// the default one, it is shown in the app's language; anything the host wrote is shown as written.
const EN: Record<string, string> = {
  'Chambre': 'Bedroom',
  'Salle de bain': 'Bathroom',
  'Cuisine': 'Kitchen',
  'Séjour': 'Living room',
  'Départ': 'Before leaving',
  'Draps et housses changés': 'Sheets and covers changed',
  'Lit fait, serviettes posées (2 par personne)': 'Bed made, towels laid out (2 per person)',
  'Sol aspiré et lavé': 'Floor vacuumed and mopped',
  'Douche et lavabo nettoyés': 'Shower and sink cleaned',
  'WC nettoyés': 'Toilet cleaned',
  '2 serviettes de réserve dans le placard': '2 spare towels in the cupboard',
  'Papier toilette : 2 rouleaux': 'Toilet paper: 2 rolls',
  'Vaisselle propre et rangée': 'Dishes clean and put away',
  'Plan de travail et plaques': 'Worktop and hob',
  'Frigo vidé et propre': 'Fridge emptied and clean',
  'Poubelles vidées, sac neuf': 'Bins emptied, new bag',
  'Surfaces dépoussiérées': 'Surfaces dusted',
  'Canapé et coussins en place': 'Sofa and cushions in place',
  'Fenêtres fermées, chauffage réglé': 'Windows closed, heating set',
  'Clés à leur place': 'Keys in their place',
  'Papier toilette': 'Toilet paper',
  'Savon et gel douche': 'Soap and shower gel',
  'Café et thé': 'Coffee and tea',
  'Liquide vaisselle': 'Washing-up liquid',
  'Éponges': 'Sponges',
  'Sacs poubelle': 'Bin bags',
  'Produits ménage': 'Cleaning products',
  'Jeux de draps et serviettes': 'Sets of sheets and towels',
};

export const defaultText = (text: string, lang: string): string => (lang === 'en' && Object.prototype.hasOwnProperty.call(EN, text) ? EN[text] : text);
