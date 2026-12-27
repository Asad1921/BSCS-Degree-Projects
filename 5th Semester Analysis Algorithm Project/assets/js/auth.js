/**
 * MerkleGuard Authentication Module
 *
 * Wraps Supabase Auth v2.  Only the publishable key is used here.
 * Passwords are never stored or logged by any custom code in this project.
 * Session JWTs are managed by the Supabase JS client (localStorage) and are
 * never touched by application code.
 *
 * The only data stored in localStorage by this project:
 *   - Supabase session JWT (managed automatically by supabase-js)
 *   - UI theme preference ("dark" | "light")
 */

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './supabase-config.js';

/** @type {import('@supabase/supabase-js').SupabaseClient | null} */
let _client = null;

/**
 * Returns the shared Supabase client, creating it on first call.
 * Must be called before router.init() so the client exists when
 * the router reads the URL hash for auth tokens.
 */
export function getSupabaseClient() {
    if (!_client) {
        _client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
            auth: {
                persistSession: true,
                autoRefreshToken: true,
                detectSessionInUrl: true
            }
        });
    }
    return _client;
}

// ── Internal state ────────────────────────────────────────────────────────

let _currentUser = null;

/**
 * Registered callbacks: (event: string, user: object|null) => void
 * `event` matches Supabase auth event names, e.g. 'SIGNED_IN',
 * 'SIGNED_OUT', 'PASSWORD_RECOVERY', 'USER_UPDATED'.
 */
const _authListeners = [];

/**
 * Registers a listener for auth state changes.
 * @param {(event: string, user: object|null) => void} fn
 */
export function onAuthStateChanged(fn) {
    _authListeners.push(fn);
}

function _notify(event, user) {
    _currentUser = user ?? null;
    for (const fn of _authListeners) {
        try { fn(event, user ?? null); } catch { /* never break auth flow */ }
    }
}

/**
 * Initialises the Supabase auth listener.
 * Must be called once at application startup, BEFORE router.init().
 * Resolves with the initial user (or null).
 *
 * @returns {Promise<object|null>}
 */
export async function initAuth() {
    const supabase = getSupabaseClient();

    supabase.auth.onAuthStateChange((event, session) => {
        _notify(event, session?.user ?? null);
    });

    const { data } = await supabase.auth.getSession();
    _currentUser = data?.session?.user ?? null;
    return _currentUser;
}

/** Returns the currently signed-in user, or null. */
export function getCurrentUser() {
    return _currentUser;
}

// ── Validation helpers (pure — testable without network) ──────────────────

/**
 * @param {string} email
 * @returns {string|null} error message or null
 */
export function validateEmail(email) {
    if (!email || typeof email !== 'string') return 'Email is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        return 'Please enter a valid email address.';
    }
    return null;
}

/**
 * @param {string} password
 * @returns {string|null}
 */
export function validatePassword(password) {
    if (!password) return 'Password is required.';
    if (password.length < 8) return 'Password must be at least 8 characters.';
    return null;
}

/**
 * Returns a password strength label: 'weak' | 'fair' | 'strong'.
 * Used for the sign-up strength hint only — not a security gate.
 * @param {string} password
 * @returns {'weak'|'fair'|'strong'}
 */
export function passwordStrength(password) {
    if (!password || password.length < 8) return 'weak';
    const hasUpper = /[A-Z]/.test(password);
    const hasLower = /[a-z]/.test(password);
    const hasDigit = /\d/.test(password);
    const hasSpecial = /[^A-Za-z0-9]/.test(password);
    const score = [hasUpper, hasLower, hasDigit, hasSpecial].filter(Boolean).length;
    if (score >= 3 && password.length >= 12) return 'strong';
    if (score >= 2) return 'fair';
    return 'weak';
}

/**
 * Maps Supabase Auth error codes/messages to friendly plain-language text.
 * @param {object|null} error
 * @returns {string}
 */
export function friendlyAuthError(error) {
    if (!error) return 'An unknown error occurred.';
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('invalid login') || msg.includes('invalid credentials') || msg.includes('invalid email or password')) {
        return 'Incorrect email or password.';
    }
    if (msg.includes('email not confirmed')) {
        return 'Your email has not been confirmed yet. Check your inbox for the confirmation link.';
    }
    if (msg.includes('user already registered') || msg.includes('already exists') || msg.includes('already been registered')) {
        return 'An account with this email already exists.';
    }
    if (msg.includes('rate limit') || msg.includes('too many') || msg.includes('over_email_send_rate_limit')) {
        return 'Too many attempts. Please wait a minute and try again.';
    }
    if (msg.includes('network') || msg.includes('fetch') || msg.includes('failed to fetch')) {
        return 'Network error. Check your internet connection and try again.';
    }
    if (msg.includes('token') && (msg.includes('expired') || msg.includes('invalid'))) {
        return 'The link has expired or is invalid. Please request a new one.';
    }
    if (msg.includes('password should be')) {
        return 'Password must be at least 8 characters.';
    }
    if (msg.includes('same password')) {
        return 'New password must be different from your current password.';
    }
    return error.message || 'Authentication failed. Please try again.';
}

// ── Auth operations ───────────────────────────────────────────────────────

/**
 * Creates a new account.
 * Returns { user, needsConfirmation, alreadyExists, error }.
 */
export async function signUp(email, password, confirmPassword) {
    const emailErr = validateEmail(email);
    if (emailErr) return { user: null, needsConfirmation: false, alreadyExists: false, error: emailErr };
    const passErr = validatePassword(password);
    if (passErr) return { user: null, needsConfirmation: false, alreadyExists: false, error: passErr };
    if (password !== confirmPassword) {
        return { user: null, needsConfirmation: false, alreadyExists: false, error: 'Passwords do not match.' };
    }

    const redirectTo = `${location.origin}${location.pathname}`;

    const { data, error } = await getSupabaseClient().auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: redirectTo }
    });

    if (error) {
        return { user: null, needsConfirmation: false, alreadyExists: false, error: friendlyAuthError(error) };
    }

    // Detect "already registered" via empty identities array
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        return { user: data.user, needsConfirmation: false, alreadyExists: true, error: null };
    }

    // No session returned = confirmation email sent
    const needsConfirmation = !data.session;
    return { user: data.user, needsConfirmation, alreadyExists: false, error: null };
}

/**
 * Signs in with email + password.
 * Returns { user, emailNotConfirmed, error }.
 */
export async function signIn(email, password) {
    const emailErr = validateEmail(email);
    if (emailErr) return { user: null, emailNotConfirmed: false, error: emailErr };
    if (!password) return { user: null, emailNotConfirmed: false, error: 'Please enter your password.' };

    const { data, error } = await getSupabaseClient().auth.signInWithPassword({
        email: email.trim(),
        password
    });

    if (error) {
        const msg = (error.message || '').toLowerCase();
        const emailNotConfirmed = msg.includes('email not confirmed');
        return { user: null, emailNotConfirmed, error: friendlyAuthError(error) };
    }
    return { user: data.user, emailNotConfirmed: false, error: null };
}

/**
 * Signs out the current user.
 * @returns {Promise<string|null>} error message or null
 */
export async function signOut() {
    const { error } = await getSupabaseClient().auth.signOut();
    return error ? friendlyAuthError(error) : null;
}

/**
 * Sends a password-reset email.
 * Always shows a neutral message to the caller so account existence is not leaked.
 * @param {string} email
 * @returns {Promise<string|null>} internal error (not shown to user) or null
 */
export async function sendPasswordResetEmail(email) {
    const emailErr = validateEmail(email);
    if (emailErr) return emailErr;

    const redirectTo = `${location.origin}${location.pathname}`;
    const { error } = await getSupabaseClient().auth.resetPasswordForEmail(
        email.trim(),
        { redirectTo }
    );
    // Don't expose whether the account exists; log internally only
    if (error) console.warn('[MerkleGuard] resetPasswordForEmail:', error.message);
    return null; // Always null so caller shows neutral message
}

/**
 * Resends the sign-up confirmation email.
 * @param {string} email
 * @returns {Promise<string|null>}
 */
export async function resendConfirmationEmail(email) {
    const redirectTo = `${location.origin}${location.pathname}`;
    const { error } = await getSupabaseClient().auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: redirectTo }
    });
    if (error) return friendlyAuthError(error);
    return null;
}

/**
 * Updates the signed-in user's password.
 * Requires re-authentication first (call signIn with current password before this).
 * @param {string} newPassword
 * @returns {Promise<string|null>}
 */
export async function updatePassword(newPassword) {
    const passErr = validatePassword(newPassword);
    if (passErr) return passErr;

    const { error } = await getSupabaseClient().auth.updateUser({ password: newPassword });
    return error ? friendlyAuthError(error) : null;
}

/**
 * Updates the signed-in user's email.
 * Supabase sends a confirmation link to the new address.
 * @param {string} newEmail
 * @returns {Promise<string|null>}
 */
export async function updateEmail(newEmail) {
    const emailErr = validateEmail(newEmail);
    if (emailErr) return emailErr;

    const redirectTo = `${location.origin}${location.pathname}`;
    const { error } = await getSupabaseClient().auth.updateUser(
        { email: newEmail.trim() },
        { emailRedirectTo: redirectTo }
    );
    return error ? friendlyAuthError(error) : null;
}

/**
 * Updates the signed-in user's display name in auth.user_metadata.
 * @param {string} displayName
 * @returns {Promise<string|null>}
 */
export async function updateDisplayName(displayName) {
    if (!displayName || !displayName.trim()) return 'Display name cannot be empty.';

    const { error } = await getSupabaseClient().auth.updateUser({
        data: { display_name: displayName.trim() }
    });
    return error ? friendlyAuthError(error) : null;
}

/**
 * Permanently deletes all of the current user's data and their account.
 *
 * Steps:
 *   1. List and remove all storage objects in the user's folder.
 *   2. Call the `delete_my_account` RPC (defined in schema.sql as SECURITY
 *      DEFINER) which deletes the auth.users row, cascading to datasets and
 *      integrity_reports.
 *   3. Sign out.
 *
 * @returns {Promise<string|null>} error message or null
 */
export async function deleteMyAccount() {
    const supabase = getSupabaseClient();
    const user = _currentUser;
    if (!user) return 'Not signed in.';

    // 1. Remove all storage objects in the user's folder
    const { data: files, error: listErr } = await supabase.storage
        .from('user-files')
        .list(user.id, { limit: 1000 });

    if (listErr) console.warn('[MerkleGuard] deleteMyAccount list storage:', listErr.message);

    if (files && files.length > 0) {
        const paths = files.map((f) => `${user.id}/${f.name}`);
        const { error: removeErr } = await supabase.storage.from('user-files').remove(paths);
        if (removeErr) console.warn('[MerkleGuard] deleteMyAccount remove storage:', removeErr.message);
    }

    // 2. Call the SECURITY DEFINER RPC that deletes auth.users (cascades to tables)
    const { error: rpcErr } = await supabase.rpc('delete_my_account');
    if (rpcErr) {
        console.error('[MerkleGuard] deleteMyAccount rpc error:', rpcErr);
        return `Account deletion failed: ${rpcErr.message}`;
    }

    // 3. Sign out
    await signOut();
    return null;
}
