/* Testo delle etichette: dal sorgente a ciò che si modifica, e ritorno.
 *
 * Chi modifica vede righe vere e Markdown (`**grassetto**`, `*corsivo*`,
 * `` `codice` ``). Nel sorgente gli a capo diventano `<br>`, la formattazione
 * una stringa Markdown di Mermaid ("`…`") e il codice `<code>`: i backtick
 * dentro una stringa Markdown la chiuderebbero e il diagramma non si leggerebbe.
 *
 * Il modulo è puro. La forma intermedia è un elenco di righe, ognuna fatta di
 * tratti `{ text, bold, italic, code }`: la usa l'editor visuale.
 */

/** In una stringa Markdown Mermaid non disegna gli elenchi e ne perde la
 *  formattazione. Con questo spazio al posto del normale `- voce` resta testo. */
const LIST_SPACE = '\u2002';
const LIST_ITEM = /^([-+*]|\d+[.)]) /gm;

const BREAK = /<br\s*\/?>/gi;
const isSpace = c => c === undefined || /\s/.test(c);
const isWord = c => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

/** Contenuto grezzo (senza virgolette né backtick esterni) → testo modificabile. */
export function decodeLabelText(raw) {
  return raw
    .replace(/\r?\n[ \t]*/g, '\n')
    .replace(BREAK, '\n')
    .replace(/<code>([^`<\n]*)<\/code>/gi, '`$1`')
    .replaceAll(LIST_SPACE, ' ')
    .replaceAll('#quot;', '"');
}

/** Toglie spazi e righe vuote agli estremi e uniforma gli a capo. */
export const normalizeLabelText = value => String(value ?? '').replace(/\r\n?/g, '\n')
  .split('\n').map(line => line.trim()).join('\n').trim();

/**
 * Testo modificabile → contenuto per il sorgente, senza virgolette.
 * `lineBreak` conserva lo stile dell'etichetta originale (`<br>` o a capo vero).
 */
export function encodeLabelText(value, { lineBreak = '<br>', markdown = false } = {}) {
  const lines = parseLabel(normalizeLabelText(value));
  const formatted = lines.some(runs => runs.some(run => run.bold || run.italic));
  // La formattazione si chiude a ogni riga: Pele non la segue oltre un a capo.
  const text = (formatted ? serializeLabel(lines) : normalizeLabelText(value)).replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Un backtick spaiato chiuderebbe la stringa Markdown: resta testo tra virgolette.
  const asMarkdown = (formatted || markdown) && !text.includes('`');
  return { text: (asMarkdown ? text.replace(LIST_ITEM, `$1${LIST_SPACE}`) : text).replaceAll('\n', lineBreak), markdown: asMarkdown };
}

/** Legge il Markdown in linea con le regole comuni ai due motori. */
export function parseLabel(text) {
  const tokens = [];
  const open = { bold: null, italic: null };
  let i = 0;
  const literal = value => tokens.push({ text: value });
  const openMark = (style, char, size) => { open[style] = { mark: style, char, size, matched: false }; tokens.push(open[style]); };
  const closeMark = style => { open[style].matched = true; open[style] = null; tokens.push({ end: style }); };

  while (i < text.length) {
    const c = text[i];
    if (c === '`') {
      const close = text.indexOf('`', i + 1);
      const inner = text.slice(i + 1, close);
      if (close > i + 1 && !inner.includes('\n')) { tokens.push({ text: inner, code: true }); i = close + 1; continue; }
    }
    if (c !== '*' && c !== '_') { literal(c); i++; continue; }
    let size = 1;
    while (text[i + size] === c) size++;
    const before = text[i - 1], after = text[i + size];
    i += size;
    if (size > 3) { literal(c.repeat(size)); continue; }
    // `snake_case` non è corsivo: il trattino basso vale solo ai bordi di parola.
    const canOpen = !isSpace(after) && (c === '*' || !isWord(before));
    const canClose = !isSpace(before) && (c === '*' || !isWord(after));
    let rest = size;
    if (canClose) {
      if (rest !== 2 && open.italic?.char === c) { closeMark('italic'); rest -= 1; }
      if (rest >= 2 && open.bold?.char === c) { closeMark('bold'); rest -= 2; }
    }
    if (canOpen) {
      if (rest >= 2 && !open.bold) { openMark('bold', c, 2); rest -= 2; }
      if (rest === 1 && !open.italic) { openMark('italic', c, 1); rest -= 1; }
    }
    if (rest) literal(c.repeat(rest));
  }

  const lines = [[]];
  const state = { bold: false, italic: false };
  const push = (value, code = false) => {
    if (!value) return;
    const line = lines.at(-1), last = line.at(-1);
    if (last && last.bold === state.bold && last.italic === state.italic && last.code === code) last.text += value;
    else line.push({ text: value, bold: state.bold, italic: state.italic, code });
  };
  for (const token of tokens) {
    if (token.mark) { if (token.matched) state[token.mark] = true; else push(token.char.repeat(token.size)); continue; }
    if (token.end) { state[token.end] = false; continue; }
    token.text.split('\n').forEach((part, k) => { if (k) lines.push([]); push(part, token.code); });
  }
  return lines;
}

/**
 * Righe di tratti → Markdown. Ogni tratto ha i propri marcatori, a contatto del
 * testo: annidarli sarebbe più breve, ma i due motori non li leggono allo
 * stesso modo. Stili accavallati a metà parola darebbero `****`, che non si
 * rilegge: in quel caso vince il grassetto.
 */
export function serializeLabel(lines) {
  return lines.map(runs => {
    const text = serializeLine(runs);
    return /\*{4}/.test(text) ? serializeLine(joinRuns(runs.map(run => ({ ...run, italic: run.italic && !run.bold })))) : text;
  }).join('\n');
}

const joinRuns = runs => runs.reduce((out, run) => {
  const last = out.at(-1);
  if (last && last.bold === run.bold && last.italic === run.italic && !last.code && !run.code) last.text += run.text;
  else out.push({ ...run });
  return out;
}, []);

function serializeLine(runs) {
  return runs.map(run => {
    const mark = '*'.repeat((run.bold ? 2 : 0) + (run.italic ? 1 : 0));
    // `**a **b` non è grassetto: gli spazi ai bordi restano fuori.
    const [, lead, body, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text);
    if (!body) return run.text;
    return `${lead}${mark}${run.code ? `\`${body}\`` : body}${mark}${tail}`;
  }).join('');
}

/** Testo semplice su una riga, per nomi brevi nell'interfaccia. */
export const plainLabel = text => parseLabel(text).map(runs => runs.map(run => run.text).join('')).join(' ').replace(/\s+/g, ' ').trim();
