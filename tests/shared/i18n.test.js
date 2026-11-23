import test from 'node:test';
import assert from 'node:assert/strict';

import { createI18n } from '../../public/src/shared/i18n.js';

const messages = {
  en: {
    app: { name: 'Windows Harness' },
    chat: { threads: '{count} messages', copyMessage: 'Copy message' },
  },
  de: {
    app: { name: 'Windows-Harness' },
    chat: { threads: '{count} Nachrichten' },
  },
};

test('resolves dot-path keys and interpolates params', () => {
  const i18n = createI18n({ locale: 'en', messages });
  assert.equal(i18n.t('app.name'), 'Windows Harness');
  assert.equal(i18n.t('chat.threads', { count: 12 }), '12 messages');
  assert.equal(i18n.t('chat.copyMessage'), 'Copy message');
});

test('missing keys fall back to the key itself', () => {
  const i18n = createI18n({ locale: 'en', messages });
  assert.equal(i18n.t('nope.deep'), 'nope.deep');
  assert.equal(i18n.has('nope.deep'), false);
  assert.equal(i18n.has('app.name'), true);
});

test('unmatched params are left as the placeholder', () => {
  const i18n = createI18n({ locale: 'en', messages });
  assert.equal(i18n.t('chat.threads', {}), '{count} messages');
});

test('setLocale switches locale', () => {
  const i18n = createI18n({ locale: 'en', messages });
  i18n.setLocale('de');
  assert.equal(i18n.locale, 'de');
  assert.equal(i18n.t('chat.threads', { count: 1 }), '1 Nachrichten');
});

test('ignores unknown locales', () => {
  const i18n = createI18n({ locale: 'en', messages });
  i18n.setLocale('fr');
  assert.equal(i18n.locale, 'en');
});
