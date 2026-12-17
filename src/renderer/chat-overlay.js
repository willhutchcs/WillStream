'use strict';

(() => {
  const MAX_VISIBLE_MESSAGES = 5;
  const chatBoxEl = document.getElementById('chat-box');
  const listEl = document.getElementById('chat-messages');
  const emptyEl = document.getElementById('chat-empty');

  const AUTHOR_COLORS = [
    '#60a5fa',
    '#4ade80',
    '#fbbf24',
    '#f472b6',
    '#22d3ee',
    '#fb923c',
    '#c084fc',
    '#34d399',
  ];

  function colorForAuthor(name) {
    if (!name) return '#93c5fd';
    let hash = 0;
    for (let i = 0; i < name.length; i += 1) {
      hash = (hash * 31 + name.charCodeAt(i)) | 0;
    }
    return AUTHOR_COLORS[Math.abs(hash) % AUTHOR_COLORS.length];
  }

  function renderData(payload) {
    if (!payload || !listEl) return;
    if (chatBoxEl && typeof payload.opacity === 'number' && Number.isFinite(payload.opacity)) {
      const clampedOpacity = Math.min(1, Math.max(0.1, payload.opacity));
      chatBoxEl.style.opacity = String(clampedOpacity);
    }
    const allMessages = Array.isArray(payload.messages) ? payload.messages : [];
    const messages = allMessages.slice(-MAX_VISIBLE_MESSAGES);

    if (messages.length === 0) {
      listEl.innerHTML = '';
      if (emptyEl) {
        emptyEl.textContent = 'Listening for chat... (C to hide)';
        listEl.appendChild(emptyEl);
      }
      return;
    }

    const frag = document.createDocumentFragment();
    for (const msg of messages) {
      const row = document.createElement('div');
      row.className = 'chat-msg';
      if (msg.author) {
        const aSpan = document.createElement('span');
        aSpan.className = 'chat-author';
        aSpan.style.color = colorForAuthor(msg.author);
        aSpan.textContent = `${msg.author}:`;
        row.appendChild(aSpan);
      }
      const tSpan = document.createElement('span');
      tSpan.className = 'chat-text';
      tSpan.textContent = msg.text;
      row.appendChild(tSpan);
      frag.appendChild(row);
    }

    listEl.innerHTML = '';
    listEl.appendChild(frag);
    listEl.scrollTop = listEl.scrollHeight;
  }

  window.willstreamChatOverlay?.onMessages?.((payload) => {
    renderData(payload);
  });
})();
