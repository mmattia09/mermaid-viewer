/* Icone, tavolozze e piccoli costruttori dei controlli della modalità Modifica. */

import { t } from '../i18n.js';

const stroke = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
export const svgIcon = (body, viewBox = '0 0 24 24') => `<svg viewBox="${viewBox}" aria-hidden="true" ${stroke}>${body}</svg>`;

export const ICONS = {
  rename: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"></path><path d="m13.5 6.5 4 4"></path>',
  shape: '<rect x="3" y="7" width="8" height="10" rx="1.5"></rect><path d="m17 5 4 7-4 7-4-7Z"></path>',
  color: '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2 0-1.7 1.3-2.5 2.6-2.5H18a3 3 0 0 0 3-3C21 7 17 3 12 3Z"></path><circle cx="7.5" cy="11" r="1"></circle><circle cx="10.5" cy="7.5" r="1"></circle><circle cx="15" cy="8" r="1"></circle>',
  child: '<rect x="8" y="3" width="8" height="6" rx="1.5"></rect><path d="M12 9v6M9 18h6M12 15v6"></path>',
  delete: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"></path>',
  reverse: '<path d="M4 8h14l-3-3M20 16H6l3 3"></path>',
  connect: '<circle cx="5" cy="12" r="2.5"></circle><circle cx="19" cy="12" r="2.5"></circle><path d="M7.5 12h9"></path><path d="m14 9 2.5 3-2.5 3"></path>',
  undo: '<path d="M9 14 4 9l5-5"></path><path d="M4 9h10a6 6 0 0 1 0 12h-3"></path>',
  redo: '<path d="m15 14 5-5-5-5"></path><path d="M20 9H10a6 6 0 0 0 0 12h3"></path>',
  help: '<circle cx="12" cy="12" r="9"></circle><path d="M9.5 9.5a2.5 2.5 0 0 1 4.8 1c0 1.7-2.3 2-2.3 3.5"></path><path d="M12 17h.01"></path>',
  add: '<rect x="4" y="6" width="16" height="12" rx="2"></rect><path d="M12 9v6M9 12h6"></path>',
  info: '<circle cx="12" cy="12" r="9"></circle><path d="M12 11v6M12 7.5h.01"></path>',
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" stroke-width="2.2"></path>',
  italic: '<path d="M10 5h8M6 19h8M14 5l-4 14"></path>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"></path>',
  newline: '<path d="M20 5v6a3 3 0 0 1-3 3H5"></path><path d="m9 10-4 4 4 4"></path>',
  duplicate: '<rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"></path>',
  close: '<path d="M6 6l12 12M18 6 6 18"></path>',
};

/** Anteprime delle forme, nello stesso ordine del menu. */
export const SHAPE_ICONS = {
  rect: '<rect x="3" y="5" width="22" height="12"></rect>',
  rounded: '<rect x="3" y="5" width="22" height="12" rx="4"></rect>',
  stadium: '<rect x="3" y="5" width="22" height="12" rx="6"></rect>',
  subroutine: '<rect x="3" y="5" width="22" height="12"></rect><path d="M6 5v12M22 5v12"></path>',
  cylinder: '<path d="M5 6.5v9c0 1.4 4 2.5 9 2.5s9-1.1 9-2.5v-9"></path><ellipse cx="14" cy="6.5" rx="9" ry="2.5"></ellipse>',
  circle: '<circle cx="14" cy="11" r="7"></circle>',
  'double-circle': '<circle cx="14" cy="11" r="7.5"></circle><circle cx="14" cy="11" r="5"></circle>',
  diamond: '<path d="m14 3 9 8-9 8-9-8Z"></path>',
  hexagon: '<path d="M8 4h12l4 7-4 7H8l-4-7Z"></path>',
  parallelogram: '<path d="M8 5h17l-5 12H3Z"></path>',
  'parallelogram-alt': '<path d="M3 5h17l5 12H8Z"></path>',
  trapezoid: '<path d="M8 5h12l5 12H3Z"></path>',
  'trapezoid-alt': '<path d="M3 5h22l-5 12H8Z"></path>',
  asymmetric: '<path d="M3 5h22v12H3l5-6Z"></path>',
};

export const EDGE_TYPE_ICONS = {
  arrow: '<path d="M3 11h19"></path><path d="m18 7 5 4-5 4" fill="currentColor"></path>',
  open: '<path d="M3 11h22"></path>',
  dotted: '<path d="M3 11h19" stroke-dasharray="2 3"></path><path d="m18 7 5 4-5 4" fill="currentColor"></path>',
  thick: '<path d="M3 11h18" stroke-width="3.2"></path><path d="m18 6.5 6 4.5-6 4.5" fill="currentColor"></path>',
  circle: '<path d="M3 11h16"></path><circle cx="22" cy="11" r="3"></circle>',
  cross: '<path d="M3 11h17"></path><path d="m19 8 6 6M25 8l-6 6"></path>',
};

export const DIRECTION_ICONS = {
  TB: '<path d="M12 4v15M6 13l6 6 6-6"></path>',
  LR: '<path d="M4 12h15M13 6l6 6-6 6"></path>',
  BT: '<path d="M12 20V5M6 11l6-6 6 6"></path>',
  RL: '<path d="M20 12H5M11 6l-6 6 6 6"></path>',
};

/**
 * Colori scritti come `style id ...`: riempimento chiaro, bordo deciso e testo
 * scuro, leggibili sia con il tema chiaro sia con quello scuro.
 */
export const COLORS = [
  { name: 'gray', style: 'fill:#e5e7eb,stroke:#4b5563,color:#111827' },
  { name: 'blue', style: 'fill:#dbeafe,stroke:#2563eb,color:#1e3a8a' },
  { name: 'green', style: 'fill:#dcfce7,stroke:#16a34a,color:#14532d' },
  { name: 'yellow', style: 'fill:#fef9c3,stroke:#ca8a04,color:#713f12' },
  { name: 'orange', style: 'fill:#ffedd5,stroke:#ea580c,color:#7c2d12' },
  { name: 'red', style: 'fill:#fee2e2,stroke:#dc2626,color:#7f1d1d' },
  { name: 'purple', style: 'fill:#f3e8ff,stroke:#9333ea,color:#581c87' },
];
export const swatchFill = style => /fill:([^,;]+)/.exec(style)?.[1] ?? 'transparent';
export const swatchStroke = style => /stroke:([^,;]+)/.exec(style)?.[1] ?? 'currentColor';

export const SHAPE_MENU = Object.keys(SHAPE_ICONS);
export const EDGE_TYPE_MENU = Object.keys(EDGE_TYPE_ICONS);

/** Pulsante d'icona con etichetta accessibile e scorciatoia nel tooltip. */
export function iconButton({ action, icon, label, shortcut, pressed, disabled, value }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn icon';
  if (action) button.dataset.editAction = action;
  if (value !== undefined) button.dataset.value = value;
  button.title = shortcut ? `${label} (${shortcut})` : label;
  button.setAttribute('aria-label', label);
  if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
  button.disabled = Boolean(disabled);
  button.innerHTML = svgIcon(icon);
  return button;
}

export function textButton({ action, label, icon, shortcut, disabled }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.dataset.editAction = action;
  button.title = shortcut ? `${label} (${shortcut})` : label;
  button.disabled = Boolean(disabled);
  if (icon) { button.innerHTML = svgIcon(icon); button.setAttribute('aria-label', label); }
  button.append(Object.assign(document.createElement('span'), { className: 'label', textContent: label }));
  return button;
}

/** Griglia di scelte visuali (forme, tipi di freccia, colori). */
export function pickerGrid({ action, items, current, columns }) {
  const grid = document.createElement('div');
  grid.className = 'mv-picker';
  grid.setAttribute('role', 'listbox');
  grid.style.setProperty('--columns', columns);
  for (const item of items) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'mv-option';
    option.dataset.editAction = action;
    option.dataset.value = item.value;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(item.value === current));
    option.title = item.label;
    option.setAttribute('aria-label', item.label);
    option.innerHTML = item.html;
    grid.append(option);
  }
  return grid;
}

export function shapeItems() {
  return SHAPE_MENU.map(name => ({ value: name, label: t(`shape_${name}`), html: svgIcon(SHAPE_ICONS[name], '0 0 28 22') }));
}

export function edgeTypeItems() {
  return EDGE_TYPE_MENU.map(name => ({ value: name, label: t(`edge_${name}`), html: svgIcon(EDGE_TYPE_ICONS[name], '0 0 28 22') }));
}

export function colorItems() {
  return [
    { value: '', label: t('colorNone'), html: '<span class="mv-swatch none"></span>' },
    ...COLORS.map(({ name, style }) => ({
      value: style, label: t(`color_${name}`),
      html: `<span class="mv-swatch" style="background:${swatchFill(style)};border-color:${swatchStroke(style)}"></span>`,
    })),
  ];
}

export const modifierKey = () => (/Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl');

/** Scorciatoie mostrate nel pannello di aiuto. */
export function helpRows() {
  const mod = modifierKey();
  return [
    [t('help_select'), t('help_click')],
    [t('help_rename'), `F2 · ${t('help_doubleClick')}`],
    [t('format_newline'), `⇧ ${t('help_enter')}`],
    [t('help_format'), `${mod} B · ${mod} I · ${mod} E`],
    [t('help_child'), 'Tab'],
    [t('help_parent'), '⇧ Tab'],
    [t('help_sibling'), t('help_enter')],
    [t('help_navigate'), '← ↑ → ↓'],
    [t('help_delete'), `${t('help_del')} · ⌫`],
    [t('duplicateNode'), `${mod} D`],
    [t('help_connect'), t('help_drag')],
    [t('help_connectTwo'), `⇧ + ${t('help_click')}`],
    [t('help_selectAll'), `${mod} A`],
    [t('help_undo'), `${mod} Z · ${mod} ⇧ Z`],
    [t('help_mode'), 'E'],
    [t('help_toggle'), '?'],
  ];
}
