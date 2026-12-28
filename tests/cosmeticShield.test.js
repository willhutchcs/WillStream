'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { COSMETIC_SHIELD_SCRIPT } = require('../src/core/cosmeticShieldScript');

function makeStyleProxy() {
  const props = {};
  return {
    setProperty: (k, v) => {
      props[k] = v;
    },
    _props: props,
  };
}

function makeMockElement({
  tagName = 'DIV',
  className = '',
  id = '',
  attrs: initialAttrs = {},
  target = '',
  computed = {},
  rect = { width: 100, height: 50 },
  hasVideoChild = false,
  closestAnchor = null,
  closestControls = null,
  innerText = '',
  parentElement = null,
} = {}) {
  const attrs = { ...initialAttrs };
  return {
    tagName,
    className,
    id,
    target,
    innerText,
    parentElement,
    style: makeStyleProxy(),
    _computed: {
      display: 'block',
      visibility: 'visible',
      position: 'static',
      opacity: '1',
      backgroundColor: 'rgb(0, 0, 0)',
      zIndex: 'auto',
      ...computed,
    },
    getAttribute: (k) => attrs[k] ?? null,
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    getBoundingClientRect: () => rect,
    querySelector: (sel) => {
      if (sel.includes('video') && hasVideoChild) return {};
      return null;
    },
    closest: (sel) => {
      if (sel === 'a[href]') return closestAnchor;
      if (sel.includes('.vjs-control-bar')) return closestControls;
      return null;
    },
  };
}

test('COSMETIC_SHIELD_SCRIPT neutralizes window.open, hides transparent overlays, and spares player elements', () => {
  const transparentOverlay = makeMockElement({
    tagName: 'DIV',
    computed: {
      position: 'fixed',
      opacity: '0',
      backgroundColor: 'transparent',
      zIndex: '99999',
    },
    rect: { width: 800, height: 600 },
  });

  const externalBanner = makeMockElement({
    tagName: 'A',
    target: '_blank',
    attrs: { href: 'https://casino-ads.example/offer' },
    computed: {
      position: 'fixed',
      zIndex: '5000',
    },
    rect: { width: 728, height: 90 },
  });

  const realPlayerWrapper = makeMockElement({
    tagName: 'DIV',
    className: 'video-js vjs-playing',
    computed: {
      position: 'fixed',
      opacity: '1',
      zIndex: '100',
    },
    rect: { width: 800, height: 600 },
    hasVideoChild: true,
  });

  const pushPrompt = makeMockElement({
    innerText: 'Attention! Confirm that you are OVER 18 and then click "ALLOW" to view the site.',
    computed: { position: 'fixed', zIndex: '9999' },
    rect: { width: 280, height: 210 },
  });

  const appendedNodes = [];
  const sandbox = {
    URL,
    setTimeout: () => 1,
    setInterval: () => 1,
    MutationObserver: function MutationObserver() {
      return { observe: () => {} };
    },
    window: {
      innerWidth: 800,
      innerHeight: 600,
      location: { href: 'https://embed-player.example/live/1', origin: 'https://embed-player.example' },
      open: () => ({ closed: false }),
      getComputedStyle: (el) => el._computed,
    },
    document: {
      head: { appendChild: (n) => appendedNodes.push(n) },
      documentElement: { appendChild: (n) => appendedNodes.push(n) },
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      querySelectorAll: () => [transparentOverlay, externalBanner, realPlayerWrapper, pushPrompt],
    },
  };

  const status = vm.runInNewContext(COSMETIC_SHIELD_SCRIPT, sandbox);
  assert.equal(status, 'active');
  assert.equal(sandbox.window.open('https://popup.example'), null);
  assert.equal(appendedNodes.length, 1);

  assert.equal(transparentOverlay.style._props.display, 'none');
  assert.equal(externalBanner.style._props.display, 'none');
  assert.equal(realPlayerWrapper.style._props.display, undefined);
  assert.equal(pushPrompt.style._props.display, 'none');
});
