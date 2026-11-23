import test from 'node:test';
import assert from 'node:assert/strict';
import { anonymizeText, rehydrateText } from './privacy';

test('Client-side anonymizer redacts emails, tokens, IPs, and phones before external AI calls and rehydrates accurately', () => {
  const original =
    'Contact alice.chen@acme.internal from 10.24.0.19 using token fl_live_9876543210abcdef or sk-prod1234567890abcdef and call 415-555-0199.';
  const { sanitized, redactions } = anonymizeText(original);

  assert.equal(sanitized.includes('alice.chen@acme.internal'), false);
  assert.equal(sanitized.includes('10.24.0.19'), false);
  assert.equal(sanitized.includes('fl_live_9876543210abcdef'), false);
  assert.equal(sanitized.includes('sk-prod1234567890abcdef'), false);
  assert.equal(sanitized.includes('415-555-0199'), false);
  assert.equal(redactions.length, 5);
  assert.ok(sanitized.includes('[EMAIL_1]'));
  assert.ok(sanitized.includes('[SECRET_1]'));
  assert.ok(sanitized.includes('[IP_1]'));

  const aiResponse = `Summary: Reach out to [EMAIL_1] at [IP_1] after rotating [SECRET_1] and [SECRET_2].`;
  const restored = rehydrateText(aiResponse, redactions);
  assert.ok(restored.includes('alice.chen@acme.internal'));
  assert.ok(restored.includes('10.24.0.19'));
  assert.ok(restored.includes('fl_live_9876543210abcdef'));
  assert.ok(restored.includes('sk-prod1234567890abcdef'));
});

test('Anonymizer leaves clean technical Markdown untouched', () => {
  const clean = '## CRDT Architecture\n\nHybrid Logical Clocks guarantee causal ordering across nodes.';
  const { sanitized, redactions } = anonymizeText(clean);
  assert.equal(sanitized, clean);
  assert.equal(redactions.length, 0);
});
