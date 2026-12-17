'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeStreamLayoutBounds } = require('../src/core/streamLayout');

test('computeStreamLayoutBounds computes 1, 2, 3, and 4 pane grid layouts', () => {
  assert.deepEqual(
    computeStreamLayoutBounds({ count: 1, contentWidth: 1200, contentHeight: 800, topOffset: 60 }),
    [{ x: 0, y: 60, width: 1200, height: 740 }]
  );

  assert.deepEqual(
    computeStreamLayoutBounds({ count: 2, contentWidth: 1200, contentHeight: 800, topOffset: 60 }),
    [
      { x: 0, y: 60, width: 600, height: 740 },
      { x: 600, y: 60, width: 600, height: 740 },
    ]
  );

  assert.deepEqual(
    computeStreamLayoutBounds({ count: 4, contentWidth: 1200, contentHeight: 800, topOffset: 60 }),
    [
      { x: 0, y: 60, width: 600, height: 370 },
      { x: 600, y: 60, width: 600, height: 370 },
      { x: 0, y: 430, width: 600, height: 370 },
      { x: 600, y: 430, width: 600, height: 370 },
    ]
  );
});

test('computeStreamLayoutBounds computes focus layout with main left pane and stacked side panes', () => {
  const boxes = computeStreamLayoutBounds({
    count: 3,
    layoutMode: 'focus',
    focusedIndex: 1,
    contentWidth: 1000,
    contentHeight: 700,
    topOffset: 100,
  });

  assert.equal(boxes.length, 3);
  assert.deepEqual(boxes[1], { x: 0, y: 100, width: 680, height: 600 });
  assert.deepEqual(boxes[0], { x: 680, y: 100, width: 320, height: 300 });
  assert.deepEqual(boxes[2], { x: 680, y: 400, width: 320, height: 300 });
});
