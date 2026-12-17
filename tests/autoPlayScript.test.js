'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { AUTO_PLAY_SCRIPT } = require('../src/core/autoPlayScript');

function createMockContext({
  videos = [],
  elementsBySelector = {},
  elementAtPoint = null,
} = {}) {
  const clicked = [];

  function makeElement({
    tagName = 'BUTTON',
    width = 60,
    height = 60,
    left = 200,
    top = 150,
    display = 'block',
    visibility = 'visible',
    opacity = '1',
    attrs = {},
    closestAnchor = null,
    closestClickable = null,
  } = {}) {
    const el = {
      tagName,
      _style: { display, visibility, opacity },
      getAttribute: (name) => attrs[name] ?? null,
      getBoundingClientRect: () => ({ left, top, width, height }),
      closest: (sel) => {
        if (sel === 'a[href]') return closestAnchor;
        return closestClickable;
      },
      dispatchEvent: () => {},
      click: () => clicked.push(el),
    };
    return el;
  }

  const sandbox = {
    Date,
    MouseEvent: function MouseEvent() {},
    URL,
    setInterval: () => 1,
    clearInterval: () => {},
    window: {
      innerWidth: 800,
      innerHeight: 600,
      location: { href: 'https://player.example/embed/1', origin: 'https://player.example' },
      getComputedStyle: (el) => el._style || { display: 'block', visibility: 'visible', opacity: '1' },
    },
    document: {
      querySelectorAll: (sel) => {
        if (sel === 'video') return videos;
        return elementsBySelector[sel] || [];
      },
      elementFromPoint: () => elementAtPoint,
    },
  };

  return { sandbox, clicked, makeElement };
}

test('AUTO_PLAY_SCRIPT is valid JS and clicks visible play button', () => {
  const { sandbox, clicked, makeElement } = createMockContext();
  const playBtn = makeElement({ attrs: { 'aria-label': 'Play Video' } });
  sandbox.document.querySelectorAll = (sel) => {
    if (sel === '.vjs-big-play-button') return [playBtn];
    return [];
  };

  const result = vm.runInNewContext(AUTO_PLAY_SCRIPT, sandbox);
  assert.equal(result, 'started');
  assert.equal(clicked.length, 1);
  assert.equal(clicked[0], playBtn);
});

test('AUTO_PLAY_SCRIPT skips external _blank ad links and full-screen overlays', () => {
  const { sandbox, clicked, makeElement } = createMockContext();
  const externalAdLink = makeElement({
    tagName: 'DIV',
    closestAnchor: {
      target: '_blank',
      getAttribute: () => 'https://ad.example/click',
    },
  });
  const fullScreenOverlay = makeElement({
    tagName: 'DIV',
    width: 800,
    height: 600,
    left: 0,
    top: 0,
  });
  const realPlayBtn = makeElement({ attrs: { 'aria-label': 'Play' } });

  sandbox.document.querySelectorAll = (sel) => {
    if (sel === 'button[aria-label*="play" i]') return [externalAdLink, fullScreenOverlay, realPlayBtn];
    return [];
  };

  vm.runInNewContext(AUTO_PLAY_SCRIPT, sandbox);
  assert.equal(clicked.length, 1);
  assert.equal(clicked[0], realPlayBtn);
});

test('AUTO_PLAY_SCRIPT stops immediately when a video is already playing', () => {
  let intervalCreated = false;
  const { sandbox, clicked, makeElement } = createMockContext({
    videos: [{ paused: false, ended: false, readyState: 4 }],
  });
  const playBtn = makeElement();
  sandbox.setInterval = () => {
    intervalCreated = true;
    return 1;
  };
  sandbox.document.querySelectorAll = (sel) => {
    if (sel === 'video') return [{ paused: false, ended: false, readyState: 4 }];
    if (sel === '.vjs-big-play-button') return [playBtn];
    return [];
  };

  const result = vm.runInNewContext(AUTO_PLAY_SCRIPT, sandbox);
  assert.equal(result, 'already-playing');
  assert.equal(clicked.length, 0);
  assert.equal(intervalCreated, false);
  assert.equal(sandbox.window.__willstreamAutoPlayRunning, false);
});
