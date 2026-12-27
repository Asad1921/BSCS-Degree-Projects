/**
 * MerkleGuard Session State Manager
 *
 * Maintains in-memory session state for the current browser tab.
 *
 * Privacy: SHA-256 hashing runs entirely in the browser (Web Crypto API).
 * When a user is signed in, datasets and integrity reports are saved to their
 * private Supabase account (cloud-storage.js) and protected by Row Level
 * Security — each user can only access their own rows and storage objects.
 * File bytes are uploaded to a private Storage bucket folder named after the
 * user's own ID; no other user can read or write those objects.
 *
 * The only data stored in localStorage is the UI theme preference
 * ("dark" | "light") and the Supabase session JWT (managed automatically
 * by the Supabase JS client — never stored by custom code here).
 * Passwords are never stored or logged by any code in this project.
 */

import { DEFAULT_BLOCK_SIZE } from './chunker.js';

const THEME_STORAGE_KEY = 'merkleguard_theme_preference';

export function createInitialState() {
    return {
        sessionStartedAt: new Date().toISOString(),
        filesProcessedCount: 0,
        operationsCount: 0,
        lastOperation: 'Session initialized — waiting for input',
        blockSize: DEFAULT_BLOCK_SIZE,

        // Current active dataset & tree
        currentDataset: null,
        // { _cloudId?: string, sourceType, name, originalSize, blockSize, chunkInfo, blocks, tree }

        // Stored reference dataset & tree for Integrity Checker
        referenceDataset: null,

        // Last computed artifacts in session
        lastIntegrityReport: null,
        lastGeneratedProof: null,
        lastVerificationReport: null,
        lastUpdateReport: null,
        lastBenchmarkRun: null,

        // Tree Explorer highlight state
        explorerHighlight: {
            mode: 'none', // 'none' | 'proof' | 'tamper' | 'update'
            selectedNode: null,
            proof: null,
            tamperReport: null,
            updateReport: null
        }
    };
}

export function loadThemePreference() {
    try {
        const saved = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
        return saved === 'light' ? 'light' : 'dark';
    } catch {
        return 'dark';
    }
}

export function saveThemePreference(theme) {
    try {
        globalThis.localStorage?.setItem(THEME_STORAGE_KEY, theme === 'light' ? 'light' : 'dark');
    } catch {
        // Ignore storage restrictions in private browsing
    }
}
