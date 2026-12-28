'use strict';

function isWillblockPipTransitionEnabled(settings) {
  return settings?.willblockPipTransition !== false;
}

function computeCornerPipBounds(box) {
  if (!box || box.width <= 0 || box.height <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const inset = Math.max(6, Math.min(14, Math.round(Math.min(box.width, box.height) * 0.035)));
  const maxW = Math.max(0, box.width - inset * 2);
  const maxH = Math.max(0, box.height - inset * 2);
  const targetW = Math.round(box.width * 0.34);
  const targetH = Math.round((targetW * 9) / 16);
  const desiredW = Math.max(180, Math.min(440, targetW));
  const desiredH = Math.max(102, Math.min(Math.round(box.height * 0.44), targetH));
  const width = Math.max(0, Math.min(desiredW, maxW));
  const aspectH = width > 0 ? Math.round((width * 9) / 16) : 0;
  const height = Math.max(0, Math.min(desiredH, maxH, aspectH > 0 ? Math.max(aspectH, 72) : desiredH));
  return {
    x: box.x + Math.max(0, box.width - width - inset),
    y: box.y + Math.max(0, box.height - height - inset),
    width,
    height,
  };
}

function easeOutCubic(t) {
  const clamped = Math.max(0, Math.min(1, Number(t) || 0));
  return 1 - Math.pow(1 - clamped, 3);
}

function lerpBounds(from, to, t) {
  const a = from || to;
  const b = to;
  return {
    x: Math.round(a.x + (b.x - a.x) * t),
    y: Math.round(a.y + (b.y - a.y) * t),
    width: Math.max(0, Math.round(a.width + (b.width - a.width) * t)),
    height: Math.max(0, Math.round(a.height + (b.height - a.height) * t)),
  };
}

function boundsEqual(a, b) {
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

module.exports = {
  isWillblockPipTransitionEnabled,
  computeCornerPipBounds,
  easeOutCubic,
  lerpBounds,
  boundsEqual,
};
