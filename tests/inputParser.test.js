'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStreamInput, normalizeUrl, splitMultipleInputs } = require('../src/core/inputParser');

test('parses direct HTTPS URL', () => {
  const res = parseStreamInput('https://player.example.com/live?id=42');
  assert.equal(res.url, 'https://player.example.com/live?id=42');
  assert.equal(res.fromIframe, false);
  assert.equal(res.title, 'player.example.com');
});

test('normalizes bare domain and protocol-relative URLs', () => {
  assert.equal(normalizeUrl('stream.example.com/embed/1'), 'https://stream.example.com/embed/1');
  assert.equal(normalizeUrl('//cdn.example.com/player.html'), 'https://cdn.example.com/player.html');
});

test('extracts src, allow, and title from iframe HTML snippet', () => {
  const snippet = `<div class="wrap"><iframe src="https://embed.example.com/ch/9?a=1&amp;autoplay=1" title="Main Feed" allow="autoplay; encrypted-media" allowfullscreen></iframe></div>`;
  const res = parseStreamInput(snippet);
  assert.equal(res.fromIframe, true);
  assert.equal(res.url, 'https://embed.example.com/ch/9?a=1&autoplay=1');
  assert.equal(res.title, 'Main Feed');
  assert.equal(res.allow, 'autoplay; encrypted-media');
});

test('supports single-quoted and unquoted iframe attributes', () => {
  const snippet = `<iframe src='//player.example.org/v/2' width=100% height=100%></iframe>`;
  const res = parseStreamInput(snippet);
  assert.equal(res.url, 'https://player.example.org/v/2');
});

test('rejects javascript: or file: protocols and missing src', () => {
  assert.throws(() => parseStreamInput('javascript:alert(1)'), /Unsupported URL protocol/);
  assert.throws(() => parseStreamInput('<iframe allowfullscreen></iframe>'), /missing a valid src/);
  assert.throws(() => parseStreamInput('<div>no iframe</div>'), /no <iframe> tag/);
});

test('splits multiple links across spaces, commas, newlines, and multiple iframes while keeping single iframe intact', () => {
  assert.deepEqual(
    splitMultipleInputs('https://a.example/1 https://b.example/2, https://a.example/1\nhttps://c.example/3'),
    ['https://a.example/1', 'https://b.example/2', 'https://c.example/3']
  );

  const singleIframe = '<iframe src="https://a.example/1" allow="autoplay; fullscreen"></iframe>';
  assert.deepEqual(splitMultipleInputs(singleIframe), [singleIframe]);

  const multiIframes =
    '<iframe src="https://a.example/1"></iframe> <iframe src="https://b.example/2"></iframe>';
  assert.deepEqual(splitMultipleInputs(multiIframes), [
    '<iframe src="https://a.example/1"></iframe>',
    '<iframe src="https://b.example/2"></iframe>',
  ]);
});
