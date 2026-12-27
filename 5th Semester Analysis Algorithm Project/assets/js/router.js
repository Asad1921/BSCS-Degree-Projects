/**
 * MerkleGuard Client-Side View Router
 *
 * IMPORTANT — Supabase auth callback handling:
 * After email confirmation or password-reset links, Supabase puts tokens in
 * the URL hash, e.g. #access_token=...&type=recovery. The router MUST:
 *   1. NOT treat these hashes as route names.
 *   2. NOT overwrite the hash before supabase-js has processed the tokens.
 *   3. After supabase-js processes the hash (initAuth resolves), clean the
 *      URL with history.replaceState so tokens do not remain in browser history.
 *
 * The Supabase client must be created (getSupabaseClient called) BEFORE
 * router.init() is called, so detectSessionInUrl can process the token first.
 */

/** Hashes that belong to Supabase auth callbacks, not to our route names. */
function isAuthCallbackHash(hash) {
    if (!hash) return false;
    return (
        hash.includes('access_token=') ||
        hash.includes('token_hash=') ||
        hash.includes('type=recovery') ||
        hash.includes('type=signup') ||
        hash.includes('type=magiclink') ||
        hash.includes('error=') ||
        hash.includes('error_code=') ||
        hash.includes('code=')
    );
}

export const ROUTE_META = Object.freeze({
    dashboard: {
        title: 'Dashboard',
        subtitle: 'Current Merkle root, quick actions, and session activity'
    },
    builder: {
        title: 'Build Merkle Tree',
        subtitle: 'Input text or files, configure chunk size, inspect tree levels'
    },
    explorer: {
        title: 'Tree Explorer',
        subtitle: 'Interactive SVG binary Merkle tree with path and tamper highlighting'
    },
    integrity: {
        title: 'Integrity Checker',
        subtitle: 'Compare data and localize modified blocks via O(k log n) pruning'
    },
    'proof-gen': {
        title: 'Proof Generator',
        subtitle: 'Generate O(log n) sibling audit paths and export JSON proofs'
    },
    'proof-verify': {
        title: 'Proof Verifier',
        subtitle: 'Step-by-step independent Merkle proof verification'
    },
    updater: {
        title: 'Block Updater',
        subtitle: 'Recompute only O(log n) ancestor hashes on a single block change'
    },
    complexity: {
        title: 'Complexity Analysis',
        subtitle: 'Brute force vs divide and conquer, Master Theorem, proof scaling'
    },
    export: {
        title: 'Export Center',
        subtitle: 'Download JSON roots, tree metadata, proofs, and integrity reports'
    },
    'saved-work': {
        title: 'My Saved Work',
        subtitle: 'Datasets saved to your private cloud account'
    },
    profile: {
        title: 'Profile',
        subtitle: 'Display name, password, email, and account management'
    }
});

export class Router {
    constructor(onRouteChange) {
        this.onRouteChange = typeof onRouteChange === 'function' ? onRouteChange : () => {};
        this.currentRoute = 'dashboard';
    }

    init() {
        // Wire nav links
        document.querySelectorAll('[data-route-link]').forEach((el) => {
            el.addEventListener('click', (e) => {
                e.preventDefault();
                const target = el.getAttribute('data-route-link');
                if (target) this.navigate(target);
            });
        });

        // Hash change listener — ignore Supabase auth callback hashes
        window.addEventListener('hashchange', () => {
            const raw = window.location.hash.replace(/^#/, '');
            if (isAuthCallbackHash(raw)) return; // Supabase will handle it
            if (raw && ROUTE_META[raw] && raw !== this.currentRoute) {
                this.navigate(raw, { updateHash: false });
            }
        });

        // Initial navigation — ignore auth callback hashes
        const raw = window.location.hash.replace(/^#/, '');
        if (isAuthCallbackHash(raw)) {
            // Leave hash alone; navigate to dashboard without touching the URL
            this._applyRoute('dashboard', false);
        } else {
            this.navigate(ROUTE_META[raw] ? raw : 'dashboard', { updateHash: !raw });
        }
    }

    navigate(route, { updateHash = true } = {}) {
        const target = ROUTE_META[route] ? route : 'dashboard';
        this._applyRoute(target, updateHash);
    }

    _applyRoute(target, updateHash) {
        this.currentRoute = target;

        if (updateHash) {
            history.replaceState(null, '', `#${target}`);
        }

        document.querySelectorAll('.module-view').forEach((sec) => {
            const active = sec.id === `view-${target}`;
            sec.classList.toggle('is-active', active);
            sec.hidden = !active;
        });

        document.querySelectorAll('.nav-item[data-route-link]').forEach((btn) => {
            const active = btn.getAttribute('data-route-link') === target;
            btn.classList.toggle('is-active', active);
            if (active) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
        });

        const meta = ROUTE_META[target];
        const titleEl = document.getElementById('page-title');
        const subtitleEl = document.getElementById('page-subtitle');
        if (titleEl && meta) titleEl.textContent = meta.title;
        if (subtitleEl && meta) subtitleEl.textContent = meta.subtitle;

        document.body.classList.remove('sidebar-open');
        this.onRouteChange(target);
    }

    /** Cleans Supabase auth tokens from the URL after they have been processed. */
    static clearAuthCallbackHash() {
        if (isAuthCallbackHash(window.location.hash.replace(/^#/, ''))) {
            history.replaceState(null, '', window.location.pathname + window.location.search);
        }
    }
}
