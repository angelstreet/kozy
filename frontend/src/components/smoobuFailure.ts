/** What the server answers when a calendar change does not go through, in words. */
export function smoobuFailure(error: string | undefined, detail: string | undefined, fr: boolean): string {
  switch (error) {
    case 'smoobu_refused':
      return `${fr ? 'Smoobu a refusé. Rien n’a changé.' : 'Smoobu refused. Nothing was changed.'}${detail ? ` (${detail})` : ''}`;
    case 'dates_taken':
      return fr ? 'Au moins une de ces nuits est déjà prise.' : 'At least one of these nights is already taken.';
    case 'no_smoobu_key':
      return fr ? 'Aucune clé Smoobu. Ajoutez-la dans Plus.' : 'No Smoobu key. Add it in More.';
    case 'not_in_smoobu':
      return fr ? 'Ce logement n’est pas relié à Smoobu.' : 'This property is not linked to Smoobu.';
    case 'not_a_block':
      return fr ? 'Ces dates ne peuvent pas être libérées ici. Vérifiez dans Smoobu.' : 'These dates can’t be freed here. Check them in Smoobu.';
    case 'invalid':
      return fr ? 'Une valeur n’est pas valable. Vérifiez les champs.' : 'A value is not valid. Check the fields.';
    default:
      return fr ? 'Pas de réponse claire de Smoobu. Vérifiez dans Smoobu avant de réessayer.' : 'No clear answer from Smoobu. Check in Smoobu before trying again.';
  }
}
