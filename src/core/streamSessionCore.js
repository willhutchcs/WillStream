'use strict';

/**
 * Shared multistream/session transition helpers used by the desktop main
 * process and cross-client tests. Operates on slot-like objects ({ id, isMuted }).
 */

function applyFocusToSlots(slots, targetId, { soloAudio = true } = {}) {
  const focusChanged = !slots.some((slot) => slot.id === targetId) ? false : true;
  if (soloAudio) {
    for (const slot of slots) {
      slot.isMuted = slot.id !== targetId;
    }
  }
  return focusChanged;
}

function resolveCloseTransition(slots, slotId, focusedSlotId) {
  const index = slots.findIndex((slot) => slot.id === slotId);
  if (index < 0) return null;
  const removed = slots[index];
  const remaining = [...slots.slice(0, index), ...slots.slice(index + 1)];
  const wasFocused = focusedSlotId === slotId;
  const promoted = wasFocused
    ? (remaining[Math.min(index, remaining.length - 1)] || null)
    : null;
  const nextFocusedId = wasFocused
    ? (promoted ? promoted.id : null)
    : (remaining.some((slot) => slot.id === focusedSlotId) ? focusedSlotId : (remaining[0]?.id || null));
  return {
    index,
    removed,
    remaining,
    wasFocused,
    promoted,
    nextFocusedId,
  };
}

function cycleFocusId(slots, focusedSlotId, delta) {
  if (!Array.isArray(slots) || slots.length === 0) return null;
  const current = Math.max(0, slots.findIndex((slot) => slot.id === focusedSlotId));
  const nextIndex = ((current + Number(delta || 0)) % slots.length + slots.length) % slots.length;
  return slots[nextIndex]?.id || null;
}

function normalizeLayoutMode(mode, slotCount) {
  if (Number(slotCount) < 2) return 'grid';
  return mode === 'focus' ? 'focus' : 'grid';
}

module.exports = {
  applyFocusToSlots,
  resolveCloseTransition,
  cycleFocusId,
  normalizeLayoutMode,
};
