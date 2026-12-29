import type { ReactNode } from 'react';

const bold = (text: string): ReactNode[] => text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i} className="font-semibold">{part}</strong> : part));

/** The model's answer: paragraphs, "- " lists and **bold**. Links, images and HTML stay plain text on purpose. */
export default function RichText({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  let fresh = true;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) { fresh = true; continue; }
    const item = /^[-*•]\s+(.*)$/.exec(line);
    const last = blocks[blocks.length - 1];
    const content = item ? item[1] : line.replace(/^#{1,6}\s+/, '');
    if (last && last.list === Boolean(item) && (item || !fresh)) last.lines.push(content);
    else blocks.push({ list: Boolean(item), lines: [content] });
    fresh = false;
  }
  return (
    <div className="space-y-2 text-[15px] leading-relaxed break-words">
      {blocks.map((b, i) => (b.list
        ? <ul key={i} className="list-disc pl-5 space-y-1">{b.lines.map((l, j) => <li key={j}>{bold(l)}</li>)}</ul>
        : <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{bold(l)}</span>)}</p>))}
    </div>
  );
}
