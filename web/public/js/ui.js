/* Shared UI helpers: DOM building, icons, toasts, sheets. */
(function (global) {
  'use strict';
  const PGO = (global.PGO = global.PGO || {});

  /** Tiny hyperscript helper. */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value === null || value === undefined || value === false) continue;
        if (key === 'class' || key === 'className') el.className = value;
        else if (key === 'html') el.innerHTML = value;
        else if (key === 'text') el.textContent = value;
        else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
        else if (key === 'dataset') Object.assign(el.dataset, value);
        else if (key.startsWith('on') && typeof value === 'function') {
          el.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (value === true) el.setAttribute(key, '');
        else el.setAttribute(key, value);
      }
    }
    append(el, children);
    return el;
  }

  function append(parent, children) {
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }

  const ICONS = {
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
    dex: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 3v18M12 8h4M12 12h4"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>',
    crosshair: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>',
    sound: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h3l4-3v12l-4-3H4z"/><path d="M16 8.5a5 5 0 0 1 0 7M19 6a9 9 0 0 1 0 12"/></svg>',
    muted: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h3l4-3v12l-4-3H4z"/><path d="M16 9l5 6M21 9l-5 6"/></svg>',
    help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.6 2.6 0 1 1 3.7 2.4c-.8.4-1.2 1-1.2 1.9"/><path d="M12 17h.01"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.6 5.5"/><path d="M20 4v7h-7"/></svg>',
    layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
    walk: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4" r="2"/><path d="M11 21l2-6-3-2 1-4 3 3 3 1"/><path d="M9 13l-1 4"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h9"/></svg>',
    sparkle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 15.6l-1.7-4.6L6 9.3l4.3-1.7L12 3z"/><path d="M18 15l.9 2.2L21 18l-2.1.8L18 21l-.9-2.2L15 18l2.1-.8L18 15z"/></svg>',
    arrowUp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V5M6 11l6-6 6 6"/></svg>',
    arrowDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v15M6 13l6 6 6-6"/></svg>',
    arrowLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12H5M11 6l-6 6 6 6"/></svg>',
    arrowRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg>',
  };

  function icon(name) {
    const span = document.createElement('span');
    span.style.display = 'inline-flex';
    span.innerHTML = ICONS[name] || '';
    return span;
  }

  function iconButton(name, label, onClick, extraClass = '') {
    return h('button', {
      class: `icon-btn ${extraClass}`.trim(),
      type: 'button',
      'aria-label': label,
      title: label,
      onclick: onClick,
    }, icon(name));
  }

  const TOAST_TYPES = { info: '', success: 'success', error: 'error' };

  function toast(message, type = 'info', duration = 2900) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = h('div', { class: `toast ${TOAST_TYPES[type] || ''}`.trim() }, message);
    root.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .3s ease, transform .3s ease';
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(() => el.remove(), 320);
    }, duration);
  }

  const TYPE_COLORS = {
    Normal: '#a8a878', Fire: '#f08030', Fighting: '#c03028', Water: '#6890f0',
    Flying: '#a890f0', Grass: '#78c850', Poison: '#a040a0', Electric: '#f8d030',
    Ground: '#e0c068', Psychic: '#f85888', Rock: '#b8a038', Ice: '#98d8d8',
    Bug: '#a8b820', Dragon: '#7038f8', Ghost: '#705898', Dark: '#705848',
    Steel: '#b8b8d0', Fairy: '#ee99ac',
  };

  function typeChip(nome) {
    const color = TYPE_COLORS[nome] || '#64748b';
    const dark = ['Electric', 'Ice', 'Ground', 'Steel', 'Normal', 'Rock'].includes(nome);
    return h('span', {
      class: 'type-chip',
      style: { background: color, color: dark ? '#1f2937' : '#fff' },
    }, nome);
  }

  const CATEGORIES = {
    C: { key: 'C', label: 'Common', plural: 'Common', color: '#94a3b8' },
    I: { key: 'I', label: 'Uncommon', plural: 'Uncommon', color: '#38bdf8' },
    R: { key: 'R', label: 'Rare', plural: 'Rare', color: '#a78bfa' },
    L: { key: 'L', label: 'Legendary', plural: 'Legendary', color: '#fbbf24' },
  };

  function categoryPill(cat) {
    const meta = CATEGORIES[cat] || CATEGORIES.C;
    return h('span', {
      class: 'chip',
      style: { color: meta.color, borderColor: `${meta.color}55` },
    }, meta.label);
  }

  function dexNumber(id) {
    return `#${String(id).padStart(3, '0')}`;
  }

  function formatDistance(meters) {
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toFixed(1)} km`;
  }

  function sheet({ title, body, onClose, closeLabel = 'Close' }) {
    const root = document.getElementById('app');
    const scrim = h('div', { class: 'sheet-scrim' });
    const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' });
    const close = () => {
      scrim.remove();
      panel.remove();
      document.removeEventListener('keydown', onKey);
      if (onClose) onClose();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    panel.appendChild(h('div', { class: 'sheet-head' },
      h('h3', null, title),
      iconButton('close', closeLabel, close)));
    const bodyEl = h('div', { class: 'sheet-body' });
    bodyEl.appendChild(typeof body === 'string' ? h('div', { html: body }) : body);
    panel.appendChild(bodyEl);
    scrim.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    root.appendChild(scrim);
    root.appendChild(panel);
    return close;
  }

  PGO.ui = {
    h,
    icon,
    iconButton,
    toast,
    sheet,
    typeChip,
    categoryPill,
    dexNumber,
    formatDistance,
    CATEGORIES,
    TYPE_COLORS,
    ICONS,
  };
})(window);
