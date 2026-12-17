'use strict';

/**
 * Compute pixel bounds for 1..4 simultaneous stream WebContentsViews.
 * @param {object} opts
 * @param {number} opts.count Number of active stream panes (1..4)
 * @param {'grid'|'focus'} [opts.layoutMode='grid']
 * @param {number} [opts.focusedIndex=0]
 * @param {number} opts.contentWidth
 * @param {number} opts.contentHeight
 * @param {number} [opts.topOffset=0]
 * @returns {Array<{x: number, y: number, width: number, height: number}>}
 */
function computeStreamLayoutBounds({
  count,
  layoutMode = 'grid',
  focusedIndex = 0,
  contentWidth,
  contentHeight,
  topOffset = 0,
}) {
  const total = Math.max(0, Math.min(4, Math.floor(count || 0)));
  if (total === 0) return [];

  const y0 = Math.max(0, Math.min(topOffset, contentHeight));
  const w = Math.max(0, Math.floor(contentWidth));
  const h = Math.max(0, Math.floor(contentHeight - y0));

  if (total === 1) {
    return [{ x: 0, y: y0, width: w, height: h }];
  }

  if (layoutMode === 'focus' && total >= 2) {
    const safeFocus = Math.max(0, Math.min(total - 1, focusedIndex));
    const mainW = Math.floor(w * 0.68);
    const sideW = w - mainW;
    const sideCount = total - 1;
    const results = new Array(total);
    results[safeFocus] = { x: 0, y: y0, width: mainW, height: h };

    let sideIdx = 0;
    for (let i = 0; i < total; i += 1) {
      if (i === safeFocus) continue;
      const cellY = y0 + Math.floor((h * sideIdx) / sideCount);
      const nextY = y0 + Math.floor((h * (sideIdx + 1)) / sideCount);
      results[i] = {
        x: mainW,
        y: cellY,
        width: sideW,
        height: Math.max(0, nextY - cellY),
      };
      sideIdx += 1;
    }
    return results;
  }

  if (total === 2) {
    const w1 = Math.floor(w / 2);
    return [
      { x: 0, y: y0, width: w1, height: h },
      { x: w1, y: y0, width: w - w1, height: h },
    ];
  }

  // 3 or 4 panes: 2x2 grid
  const cols = 2;
  const rows = 2;
  const w1 = Math.floor(w / cols);
  const h1 = Math.floor(h / rows);
  const bounds = [];

  for (let i = 0; i < total; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = col === 0 ? 0 : w1;
    const y = y0 + (row === 0 ? 0 : h1);
    const width = col === 0 ? w1 : w - w1;
    const height = row === 0 ? h1 : h - h1;
    bounds.push({ x, y, width, height });
  }
  return bounds;
}

module.exports = { computeStreamLayoutBounds };
