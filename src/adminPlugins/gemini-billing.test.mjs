import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GEMINI_BILLING_PLUGIN_ID,
  GEMINI_BILLING_PLUGIN_LABEL,
  GEMINI_GCP_PROJECT_ID,
  geminiBillingLinks,
  renderGeminiBillingPane,
} from './gemini-billing.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));

class Node {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attrs = {};
    this._text = '';
    this.href = '';
    this.target = '';
    this.rel = '';
    this.id = '';
    this.className = '';
    this.dataset = {};
  }

  get textContent() {
    return this.children.length ? this.children.map((child) => child.textContent).join('') : this._text;
  }

  set textContent(value) {
    this._text = String(value ?? '');
    this.children = [];
  }

  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  querySelector(selector) {
    const id = selector.startsWith('#') ? selector.slice(1) : '';
    for (const child of this.children) {
      if (id && child.id === id) return child;
      const nested = child.querySelector?.(selector);
      if (nested) return nested;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children || []) {
        if (selector === 'a' && child.tagName === 'a') out.push(child);
        if (selector.startsWith('.') && String(child.className || '').split(/\s+/).includes(selector.slice(1))) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

function makeDocument() {
  const document = {
    createElement(tagName) {
      return new Node(tagName, document);
    },
  };
  return document;
}

test('manifest registers Gemini Billing ADMIN plugin', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
  const entry = manifest.find((item) => item.id === GEMINI_BILLING_PLUGIN_ID);
  assert.ok(entry);
  assert.equal(entry.label, GEMINI_BILLING_PLUGIN_LABEL);
  assert.equal(entry.module, './gemini-billing.js');
});

test('billing links include AI Studio credits + Cloud Console project pages', () => {
  const links = geminiBillingLinks(GEMINI_GCP_PROJECT_ID);
  const byId = Object.fromEntries(links.map((l) => [l.id, l]));
  assert.equal(byId['aistudio-billing'].href, 'https://aistudio.google.com/billing');
  assert.equal(byId['aistudio-usage'].href, 'https://aistudio.google.com/usage');
  assert.match(byId['cloud-genlang-metrics'].href, /skillful-summer-281620/);
  assert.match(byId['cloud-billing-reports'].href, /billing\/reports/);
});

test('plugin renders every link with target=_blank and noopener', () => {
  const document = makeDocument();
  const container = document.createElement('div');
  renderGeminiBillingPane(container, { document });
  assert.match(container.textContent, new RegExp(GEMINI_BILLING_PLUGIN_LABEL));
  const billing = container.querySelector('#admin-gemini-billing-aistudio-billing');
  assert.ok(billing);
  assert.equal(billing.target, '_blank');
  assert.equal(billing.rel, 'noopener noreferrer');
  assert.equal(billing.href, 'https://aistudio.google.com/billing');
  const anchors = container.querySelectorAll('a');
  assert.ok(anchors.length >= 8);
  for (const a of anchors) {
    assert.equal(a.target, '_blank');
    assert.equal(a.rel, 'noopener noreferrer');
    assert.match(a.href, /^https:\/\//);
  }
});
