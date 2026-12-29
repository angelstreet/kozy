// Stands in for node-ical: any calendar link gives the same few stays, without opening it.
import { addDays, today } from '../dates';

const STAYS: [number, number, string][] = [[6, 9, 'Emma'], [14, 18, 'Louis'], [25, 28, 'Olivia']];

async function fromURL(url: string) {
  if (!/^https?:\/\//.test(url)) throw new Error('Invalid URL');
  return Object.fromEntries(STAYS.map(([from, to, name], i) => [`demo-${i}`, {
    type: 'VEVENT', uid: `demo-${i}-${url}`, summary: `Reserved - ${name}`,
    start: new Date(`${addDays(today(), from)}T12:00:00Z`), end: new Date(`${addDays(today(), to)}T12:00:00Z`),
  }]));
}

export default { async: { fromURL } };
