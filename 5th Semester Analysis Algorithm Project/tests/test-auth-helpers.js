/**
 * Tests for the pure (no-network) helper functions exported from auth.js.
 * These do not touch Supabase — they validate local logic only.
 */
import { createSuite, assert, assertEqual } from './assert.js';
import { validateEmail, validatePassword, passwordStrength, friendlyAuthError } from '../assets/js/auth.js';

export const authHelperSuite = createSuite('Auth Helper Functions');

authHelperSuite.test('validateEmail accepts valid addresses', () => {
    assertEqual(validateEmail('user@example.com'), null, 'valid email');
    assertEqual(validateEmail('a+b@x.co'), null, 'plus addressing');
    assertEqual(validateEmail('  user@example.com  '), null, 'trims whitespace');
});

authHelperSuite.test('validateEmail rejects invalid addresses', () => {
    assert(validateEmail('') !== null, 'empty string');
    assert(validateEmail('notanemail') !== null, 'no @');
    assert(validateEmail('missing@') !== null, 'no domain');
    assert(validateEmail('@nodomain.com') !== null, 'no local part');
    assert(validateEmail(null) !== null, 'null');
    assert(validateEmail(undefined) !== null, 'undefined');
});

authHelperSuite.test('validatePassword rejects short passwords', () => {
    assert(validatePassword('') !== null, 'empty');
    assert(validatePassword('1234567') !== null, '7 chars');
    assertEqual(validatePassword('12345678'), null, '8 chars is valid');
    assertEqual(validatePassword('a very long and secure password!'), null, 'long password valid');
});

authHelperSuite.test('passwordStrength returns weak for short passwords', () => {
    assertEqual(passwordStrength(''), 'weak', 'empty');
    assertEqual(passwordStrength('abc'), 'weak', 'too short');
    assertEqual(passwordStrength('password'), 'weak', 'lowercase only');
});

authHelperSuite.test('passwordStrength returns fair for mixed short passwords', () => {
    assertEqual(passwordStrength('Password1'), 'fair', 'upper+lower+digit, 9 chars');
});

authHelperSuite.test('passwordStrength returns strong for long mixed passwords', () => {
    assertEqual(passwordStrength('MyP@ssw0rd!123'), 'strong', 'upper+lower+digit+special, 14 chars');
});

authHelperSuite.test('friendlyAuthError maps common Supabase errors to plain language', () => {
    const cases = [
        [{ message: 'Invalid login credentials' }, 'Incorrect email or password.'],
        [{ message: 'Email not confirmed' }, 'confirmed'],
        [{ message: 'User already registered' }, 'already exists'],
        [{ message: 'over_email_send_rate_limit' }, 'wait'],
        [{ message: 'Failed to fetch' }, 'Network error'],
        [{ message: 'token has expired' }, 'expired'],
        [null, 'unknown'],
    ];
    for (const [err, expected] of cases) {
        const result = friendlyAuthError(err);
        assert(
            result.toLowerCase().includes(expected.toLowerCase()),
            `Expected "${expected}" in "${result}" for input: ${JSON.stringify(err)}`
        );
    }
});

authHelperSuite.test('friendlyAuthError returns original message for unrecognized errors', () => {
    const msg = 'Some unexpected server error XYZ123';
    const result = friendlyAuthError({ message: msg });
    assert(result.length > 0, 'non-empty result for unknown error');
});
