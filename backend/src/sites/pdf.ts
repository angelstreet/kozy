/** A plain text document as a PDF: a title, then rows of label and text. The built-in Helvetica covers French and the euro sign. */
const W = 595, H = 842, LEFT = 56, TEXT = 190, WIDTH = W - LEFT - TEXT, SIZE = 10.5, LEAD = 15;

// Where the font's own code differs from Unicode; the rest of Latin-1 is the same.
const CODES: Record<string, number> = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, 'Œ': 0x8c, 'œ': 0x9c, 'Š': 0x8a, 'š': 0x9a, 'Ž': 0x8e, 'ž': 0x9e, 'Ÿ': 0x9f };
// Names in letters the font does not have, written in Latin ones.
const LATIN: Record<string, string> = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', ı: 'i', ħ: 'h' };
'а:a б:b в:v г:g д:d е:e ж:zh з:z и:i й:y к:k л:l м:m н:n о:o п:p р:r с:s т:t у:u ф:f х:kh ц:ts ч:ch ш:sh щ:shch ъ: ы:y ь: э:e ю:yu я:ya і:i ї:yi є:ye ґ:g α:a β:v γ:g δ:d ε:e ζ:z η:i θ:th ι:i κ:k λ:l μ:m ν:n ξ:x ο:o π:p ρ:r σ:s ς:s τ:t υ:y φ:f χ:ch ψ:ps ω:o'
  .split(' ').forEach((pair) => { const [from, to] = pair.split(':'); LATIN[from] = to; LATIN[from.toUpperCase()] ??= to.charAt(0).toUpperCase() + to.slice(1); });
const bytes = (s: string) => [...[...s.normalize('NFC')].map((ch) => LATIN[ch] ?? LATIN[ch.normalize('NFD')[0]] ?? ch).join('').normalize('NFC').replace(/[\u202f\u2009]/g, '\u00a0')].flatMap((ch) => {
  const code = CODES[ch] ?? ch.codePointAt(0)!;
  if (code < 256) return [code];
  const plain = ch.normalize('NFD').charCodeAt(0); // a letter the font does not have, without its accent
  return [plain < 256 ? plain : 63];
});
const literal = (s: string) => `(${bytes(s).map((b) => (b === 40 || b === 41 || b === 92 ? `\\${String.fromCharCode(b)}` : b < 32 ? ' ' : String.fromCharCode(b))).join('')})`;

// Helvetica's widths for 32 to 126, in thousandths; accented letters are taken as wide as an "e", capitals as an "E".
const WIDTHS = '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584'.split(' ').map(Number);
const width = (s: string) => bytes(s).reduce((sum, b) => sum + (WIDTHS[b - 32] ?? (b >= 0xc0 && b < 0xe0 ? 722 : 556)), 0) * SIZE / 1000;

function wrap(text: string): string[] {
  const lines: string[] = [];
  for (const part of text.split('\n')) {
    let line = '';
    for (const word of part.split(' ')) {
      let rest = word;
      if (line && width(`${line} ${rest}`) > WIDTH) { lines.push(line); line = ''; }
      while (width(rest) > WIDTH) { let n = rest.length; while (width(rest.slice(0, n)) > WIDTH) n--; lines.push(rest.slice(0, n)); rest = rest.slice(n); }
      line = line ? `${line} ${rest}` : rest;
    }
    lines.push(line);
  }
  return lines;
}

export function pdf(title: string, rows: [string, string][]): Uint8Array {
  const pages: string[] = [];
  let ops = '', y = 0;
  const put = (font: string, size: number, x: number, s: string) => { ops += `BT /${font} ${size} Tf ${x} ${y.toFixed(1)} Td ${literal(s)} Tj ET\n`; };
  const page = () => { if (ops) pages.push(ops); ops = ''; y = H - 64; };
  page();
  put('B', 18, LEFT, title);
  y -= 36;
  for (const [label, text] of rows) {
    wrap(text).forEach((line, i) => {
      if (y < 56) page();
      if (!i) put('B', SIZE, LEFT, label);
      put('R', SIZE, TEXT, line);
      y -= LEAD;
    });
    y -= 7;
  }
  pages.push(ops);
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
    font('Helvetica'), font('Helvetica-Bold'),
    ...pages.flatMap((p, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${p.length} >>\nstream\n${p}endstream`,
    ]),
  ];
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => { const start = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return start; });
  const table = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Uint8Array.from(out, (ch) => ch.charCodeAt(0)); // one character is one byte here
}
