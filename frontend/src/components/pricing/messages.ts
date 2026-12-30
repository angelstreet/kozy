// What each answer of the server means for the owner, in English and French.
const MESSAGES: Record<string, [string, string]> = {
  no_range: ['Kozy needs a price range you have confirmed.', 'Kozy a besoin d’une fourchette que vous avez confirmée.'],
  incomplete_prices: ['Smoobu did not give the booking dates today. Read the prices again in a few minutes.', 'Smoobu n’a pas donné les dates de réservation. Relisez les prix dans quelques minutes.'],
  pricelabs_pushing: ['PriceLabs still sends its prices for this home. It must stop first.', 'PriceLabs envoie encore ses prix pour ce logement. Il doit d’abord s’arrêter.'],
  pricelabs_unknown: ['PriceLabs does not say whether it still sends prices. If you cancelled it, remove its key.', 'PriceLabs ne dit pas s’il envoie encore ses prix. Si vous l’avez résilié, retirez sa clé.'],
  plan_changed: ['The list has changed. Here is the new one: nothing was sent.', 'La liste a changé. Voici la nouvelle : rien n’a été envoyé.'],
  settings_changed: ['Your settings changed elsewhere. Look at the new prices, then save again.', 'Vos réglages ont changé ailleurs. Regardez les nouveaux prix, puis enregistrez.'],
  dates_changed: ['Your dates or seasons changed elsewhere. Enter yours again.', 'Vos dates ou saisons ont changé ailleurs. Saisissez à nouveau les vôtres.'],
  invalid: ['Kozy cannot use these values together.', 'Kozy ne peut pas utiliser ces valeurs ensemble.'],
  not_sent: ['Saved, but nothing was sent: Smoobu did not answer.', 'Enregistré, mais rien n’est parti : Smoobu ne répond pas.'],
  smoobu_refused: ['Smoobu refused the request. Try again in a minute.', 'Smoobu a refusé la demande. Réessayez dans une minute.'],
  smoobu_unreachable: ['Smoobu did not answer. Try again in a minute.', 'Smoobu ne répond pas. Réessayez dans une minute.'],
  unconfirmed: ['Sent, but Smoobu does not show every price yet. Check again in a few minutes.', 'Envoyé, mais Smoobu n’affiche pas encore tous les prix. Vérifiez dans quelques minutes.'],
  interrupted: ['It was cut short: some prices may have been sent. Kozy checks at the next run.', 'Il a été interrompu : certains prix sont peut-être partis. Kozy vérifie au prochain passage.'],
  too_slow: ['Smoobu was too slow, so nothing was sent. Try again in a minute.', 'Smoobu était trop lent, rien n’a été envoyé. Réessayez dans une minute.'],
  no_smoobu_key: ['Add your Smoobu key first, in More.', 'Ajoutez d’abord votre clé Smoobu, dans Plus.'],
  no_prices: ['Smoobu shows no price for this home yet.', 'Smoobu n’affiche pas encore de prix pour ce logement.'],
  not_found: ['This home is not yours to price.', 'Ce logement n’est pas à votre nom.'],
  not_in_smoobu: ['This home is not linked to Smoobu.', 'Ce logement n’est pas relié à Smoobu.'],
  key_refused: ['PriceLabs refused this key.', 'PriceLabs a refusé cette clé.'],
  key_required: ['Enter the key.', 'Saisissez la clé.'],
  pricelabs_refused: ['PriceLabs refused the change.', 'PriceLabs a refusé le changement.'],
  pricelabs_unreachable: ['PriceLabs did not answer. Try again in a minute.', 'PriceLabs ne répond pas. Réessayez dans une minute.'],
};
export const messageOf = (code: string | null | undefined, fr: boolean) =>
  (MESSAGES[code ?? ''] ?? ['It did not work. Try again in a minute.', 'Cela n’a pas marché. Réessayez dans une minute.'])[fr ? 1 : 0];
