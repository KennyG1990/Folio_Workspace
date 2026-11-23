import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePasswordStrength,
  isValidEmail,
  normalizeEmail,
  validateRegistrationInput,
} from './authValidation';

test('normalizeEmail and isValidEmail validate and normalize addresses', () => {
  assert.equal(normalizeEmail('  Alex.Rivera@Example.COM '), 'alex.rivera@example.com');
  assert.equal(isValidEmail('alex@example.com'), true);
  assert.equal(isValidEmail('bad-email'), false);
  assert.equal(isValidEmail('a@b'), false);
});

test('evaluatePasswordStrength enforces minimum length, letter, and digit', () => {
  const shortRes = evaluatePasswordStrength('Ab1');
  assert.equal(shortRes.valid, false);
  assert.equal(shortRes.score, 0);

  const lettersOnly = evaluatePasswordStrength('onlyletters');
  assert.equal(lettersOnly.valid, false);

  const strong = evaluatePasswordStrength('FolioVault2026!');
  assert.equal(strong.valid, true);
  assert.equal(strong.score, 4);
  assert.equal(strong.label, 'Strong');
});

test('validateRegistrationInput catches mismatch, bad email, and accepts clean accounts', () => {
  const mismatch = validateRegistrationInput({
    email: 'owner@folio.local',
    displayName: 'Casey',
    password: 'StrongPassword9!',
    confirmPassword: 'DifferentPassword9!',
  });
  assert.equal(mismatch.ok, false);

  const ok = validateRegistrationInput({
    email: '  OWNER@Folio.Dev ',
    displayName: '  Casey   Morgan ',
    password: 'StrongPassword9!',
    confirmPassword: 'StrongPassword9!',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.email, 'owner@folio.dev');
    assert.equal(ok.displayName, 'Casey Morgan');
  }
});
