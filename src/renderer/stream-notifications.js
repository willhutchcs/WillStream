'use strict';

(() => {
  const stackEl = document.getElementById('notif-stack');
  let lastRenderedSig = '';

  function iconGlyph(iconType) {
    if (iconType === 'buffering') return '⚡';
    if (iconType === 'ot') return 'OT';
    if (iconType === 'update') return '↓';
    return '★';
  }

  function reportHeight() {
    if (!stackEl) return;
    const h = Math.ceil(stackEl.getBoundingClientRect().height);
    if (h > 0) {
      window.willstreamNotification?.reportHeight?.(h);
    }
  }

  function renderNotifications(payload) {
    if (!stackEl || !payload) return;
    const items = Array.isArray(payload.items) ? payload.items : [];
    const focusedKind = payload.focusedKind || (items[0]?.kind || '');
    const focusedButtonIndex = Number(payload.focusedButtonIndex) || 0;

    const sig = JSON.stringify({ items, focusedKind, focusedButtonIndex });
    if (sig === lastRenderedSig) return;
    lastRenderedSig = sig;

    stackEl.innerHTML = '';
    if (items.length === 0) return;

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const isFocusedCard = item.kind === focusedKind;
      const card = document.createElement('div');
      card.className = 'ios-notif';
      if (item.isHot) card.classList.add('is-hot');
      if (item.isUpdate) card.classList.add('is-update');
      if (isFocusedCard) card.classList.add('is-focused-card');

      const top = document.createElement('div');
      top.className = 'ios-notif-top';

      const icon = document.createElement('div');
      icon.className = 'ios-notif-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = iconGlyph(item.icon);

      const meta = document.createElement('div');
      meta.className = 'ios-notif-meta';

      const header = document.createElement('div');
      header.className = 'ios-notif-header';

      const badge = document.createElement('span');
      badge.className = 'ios-notif-badge';
      badge.textContent = item.badge || 'ALERT';
      header.appendChild(badge);

      if (isFocusedCard) {
        const hint = document.createElement('span');
        hint.className = 'ios-notif-hint';
        hint.textContent = items.length > 1
          ? '◀ ▶ Button • ▲ ▼ Card • Enter • Esc'
          : '◀ ▶ Select • Enter • Esc';
        header.appendChild(hint);
      }

      const title = document.createElement('div');
      title.className = 'ios-notif-title';
      title.textContent = item.title || '';

      const subtitle = document.createElement('div');
      subtitle.className = 'ios-notif-subtitle';
      subtitle.textContent = item.subtitle || '';

      meta.append(header, title, subtitle);
      top.append(icon, meta);

      const actions = document.createElement('div');
      actions.className = 'ios-notif-actions';

      const buttons = Array.isArray(item.buttons) ? item.buttons : [];
      buttons.forEach((btnCfg, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `ios-btn tone-${btnCfg.tone || 'secondary'}`;
        if (btnCfg.disabled) btn.disabled = true;
        if (isFocusedCard && idx === focusedButtonIndex) {
          btn.classList.add('is-highlighted');
        }
        btn.textContent = btnCfg.label || '';
        btn.addEventListener('mouseenter', () => {
          if (btnCfg.disabled) return;
          window.willstreamNotification?.moveHighlight?.({
            focusedKind: item.kind,
            focusedButtonIndex: idx,
          });
        });
        btn.addEventListener('click', () => {
          if (btnCfg.disabled) return;
          window.willstreamNotification?.triggerAction?.({
            kind: item.kind,
            action: btnCfg.id,
            gameId: item.gameId || '',
            phase: item.phase || '',
            branch: item.branch || '',
          });
        });
        actions.appendChild(btn);
      });

      card.append(top, actions);
      frag.appendChild(card);
    }

    stackEl.appendChild(frag);
    requestAnimationFrame(reportHeight);
  }

  window.willstreamNotification?.onUpdate?.((payload) => {
    renderNotifications(payload);
  });
})();
