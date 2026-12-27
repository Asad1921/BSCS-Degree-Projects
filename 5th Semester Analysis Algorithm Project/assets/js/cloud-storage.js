/**
 * MerkleGuard Cloud Storage Module
 *
 * Handles saving and restoring datasets and integrity reports to/from Supabase.
 * All operations are gated by Row Level Security — a user reads/writes only
 * rows where user_id = auth.uid() and storage objects inside their own folder.
 *
 * File size limit: 10 MiB per upload. Enforced before any network call.
 *
 * Privacy: SHA-256 hashing runs in the browser. Saved files are stored in the
 * user's private Supabase Storage folder ({user_id}/{dataset_id}), accessible
 * only to the owner via RLS policies.
 *
 * Auto-save uses a PER-DATASET debounce keyed on _cloudId (or a temporary
 * key) so two rapid saves of different datasets never cancel each other.
 */

import { getSupabaseClient } from './auth.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB

// ── Per-dataset debounce ──────────────────────────────────────────────────
const _debounceTimers = new Map();

function debounceById(key, fn, ms) {
    clearTimeout(_debounceTimers.get(key));
    _debounceTimers.set(key, setTimeout(() => {
        _debounceTimers.delete(key);
        fn();
    }, ms));
}

// ── Save indicator ────────────────────────────────────────────────────────

export function setSaveIndicator(state) {
    const el = document.getElementById('cloud-save-indicator');
    if (!el) return;
    if (state === 'saving') {
        el.textContent = 'Saving...';
        el.className = 'save-indicator saving';
        el.hidden = false;
    } else if (state === 'saved') {
        el.textContent = 'Saved';
        el.className = 'save-indicator saved';
        el.hidden = false;
        setTimeout(() => { if (el.textContent === 'Saved') el.hidden = true; }, 3000);
    } else if (state === 'error') {
        el.textContent = 'Save failed — changes kept in session';
        el.className = 'save-indicator error';
        el.hidden = false;
    }
}

// ── Core save ─────────────────────────────────────────────────────────────

/**
 * Saves (upserts) a dataset to Supabase:
 *   1. Upserts a row in the `datasets` table (using _cloudId when present).
 *   2. Uploads raw bytes to `user-files/{user_id}/{dataset_id}`.
 *
 * When _cloudId is present on `dataset`, the SAME row is updated.
 * When _cloudId is absent (new file), a new row is inserted and _cloudId is
 * written back onto the dataset object in place.
 *
 * @param {object} dataset
 * @param {string} userId
 * @param {{ isReference?: boolean }} [opts]
 * @returns {Promise<string>} the saved dataset UUID
 */
export async function saveDataset(dataset, userId, opts = {}) {
    const supabase = getSupabaseClient();

    if (dataset.originalSize > MAX_FILE_BYTES) {
        throw new Error(
            `File is ${(dataset.originalSize / 1024 / 1024).toFixed(1)} MiB — ` +
            `maximum allowed size is 10 MiB.`
        );
    }

    setSaveIndicator('saving');

    const row = {
        user_id: userId,
        name: dataset.name,
        source_type: dataset.sourceType,
        block_size: dataset.blockSize,
        original_size: dataset.originalSize,
        merkle_root: dataset.tree?.rootHex ?? null,
        block_count: dataset.tree?.blockCount ?? 0,
        is_reference: opts.isReference ?? false,
        updated_at: new Date().toISOString()
    };

    if (dataset._cloudId) {
        row.id = dataset._cloudId;
    }

    const { data: saved, error: rowErr } = await supabase
        .from('datasets')
        .upsert(row, { onConflict: 'id' })
        .select('id')
        .single();

    if (rowErr) {
        setSaveIndicator('error');
        console.error('[MerkleGuard] saveDataset row error:', rowErr);
        throw new Error(`Cloud save failed: ${rowErr.message}`);
    }

    const datasetId = saved.id;
    dataset._cloudId = datasetId;

    // Reconstruct bytes from in-memory blocks
    const totalBytes = dataset.blocks.reduce((s, b) => s + b.byteLength, 0);
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const block of dataset.blocks) {
        merged.set(block, offset);
        offset += block.byteLength;
    }

    const storagePath = `${userId}/${datasetId}`;
    const { error: uploadErr } = await supabase.storage
        .from('user-files')
        .upload(storagePath, merged, { upsert: true, contentType: 'application/octet-stream' });

    if (uploadErr) {
        setSaveIndicator('error');
        console.error('[MerkleGuard] saveDataset upload error:', uploadErr);
        throw new Error(`File upload failed: ${uploadErr.message}`);
    }

    await supabase
        .from('datasets')
        .update({ storage_path: storagePath })
        .eq('id', datasetId);

    setSaveIndicator('saved');
    return datasetId;
}

/**
 * Schedules a debounced auto-save keyed on the dataset's _cloudId (or a
 * temporary key). Two different datasets will never cancel each other.
 *
 * @param {object} dataset
 * @param {string} userId
 * @param {{ isReference?: boolean }} [opts]
 * @param {function} [onError]
 */
export function autoSaveDataset(dataset, userId, opts = {}, onError) {
    // Use _cloudId when known; fall back to a stable temporary key so a
    // brand-new dataset always gets its own timer slot.
    const key = dataset._cloudId || (dataset._autoSaveKey = dataset._autoSaveKey || `new-${Date.now()}-${Math.random()}`);
    debounceById(key, async () => {
        try {
            await saveDataset(dataset, userId, opts);
            // After first save _cloudId is set; re-key the slot
        } catch (err) {
            setSaveIndicator('error');
            console.error('[MerkleGuard] autoSave error:', err);
            if (onError) onError(err.message);
        }
    }, 500);
}

// ── List / open / mutate ──────────────────────────────────────────────────

/**
 * Lists all saved datasets for the current user, newest first.
 * @param {string} userId
 * @returns {Promise<Array>}
 */
export async function listDatasets(userId) {
    const { data, error } = await getSupabaseClient()
        .from('datasets')
        .select('id, name, source_type, block_size, original_size, merkle_root, block_count, is_reference, created_at, updated_at')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false });

    if (error) {
        console.error('[MerkleGuard] listDatasets error:', error);
        throw new Error(`Failed to load saved datasets: ${error.message}`);
    }
    return data ?? [];
}

/**
 * Downloads and rebuilds a saved dataset.
 * NEVER trusts the stored root — always recomputes, warns if they differ.
 *
 * @param {string} datasetId
 * @param {string} userId
 * @param {Function} buildMerkleTreeFn
 * @param {Function} chunkBytesFn
 * @returns {Promise<{ dataset: object, rootMismatch: boolean, meta: object }>}
 */
export async function openDataset(datasetId, userId, buildMerkleTreeFn, chunkBytesFn) {
    const supabase = getSupabaseClient();

    const { data: meta, error: metaErr } = await supabase
        .from('datasets')
        .select('*')
        .eq('id', datasetId)
        .eq('user_id', userId)
        .single();

    if (metaErr) {
        console.error('[MerkleGuard] openDataset meta error:', metaErr);
        throw new Error(`Could not load dataset: ${metaErr.message}`);
    }

    const storagePath = meta.storage_path || `${userId}/${datasetId}`;
    const { data: blob, error: dlErr } = await supabase.storage
        .from('user-files')
        .download(storagePath);

    if (dlErr) {
        console.error('[MerkleGuard] openDataset download error:', dlErr);
        throw new Error(`Could not download file: ${dlErr.message}`);
    }

    const rawBytes = new Uint8Array(await blob.arrayBuffer());
    const chunkResult = chunkBytesFn(rawBytes, meta.block_size);
    const tree = await buildMerkleTreeFn(chunkResult.blocks);

    const rootMismatch = !!(meta.merkle_root && tree.rootHex && meta.merkle_root !== tree.rootHex);

    return {
        meta,
        rootMismatch,
        dataset: {
            _cloudId: meta.id,
            sourceType: meta.source_type,
            name: meta.name,
            originalSize: chunkResult.originalSize,
            blockSize: meta.block_size,
            chunkInfo: chunkResult,
            blocks: chunkResult.blocks,
            tree
        }
    };
}

/**
 * Renames a dataset row.
 */
export async function renameDataset(datasetId, newName, userId) {
    const { error } = await getSupabaseClient()
        .from('datasets')
        .update({ name: newName, updated_at: new Date().toISOString() })
        .eq('id', datasetId)
        .eq('user_id', userId);

    if (error) {
        console.error('[MerkleGuard] renameDataset error:', error);
        throw new Error(`Rename failed: ${error.message}`);
    }
}

/**
 * Deletes a dataset: removes the row FIRST, then the storage object.
 * Reports any storage failure without blocking the row delete result.
 */
export async function deleteDataset(datasetId, userId) {
    const supabase = getSupabaseClient();

    // Delete the row first (cascades to integrity_reports)
    const { error: rowErr } = await supabase
        .from('datasets')
        .delete()
        .eq('id', datasetId)
        .eq('user_id', userId);

    if (rowErr) {
        console.error('[MerkleGuard] deleteDataset row error:', rowErr);
        throw new Error(`Delete failed: ${rowErr.message}`);
    }

    // Best-effort storage removal
    const { error: storageErr } = await supabase.storage
        .from('user-files')
        .remove([`${userId}/${datasetId}`]);

    if (storageErr) {
        console.warn('[MerkleGuard] deleteDataset storage removal warning:', storageErr.message);
    }
}

/**
 * Deletes multiple datasets in sequence.
 * Returns an array of { id, error } for any failures.
 */
export async function deleteDatasets(datasetIds, userId) {
    const failures = [];
    for (const id of datasetIds) {
        try {
            await deleteDataset(id, userId);
        } catch (err) {
            failures.push({ id, error: err.message });
        }
    }
    return failures;
}

/**
 * Sets a dataset as the reference baseline (clears any previous reference first).
 */
export async function setAsReference(datasetId, userId) {
    const supabase = getSupabaseClient();
    await supabase.from('datasets').update({ is_reference: false }).eq('user_id', userId);

    const { error } = await supabase
        .from('datasets')
        .update({ is_reference: true })
        .eq('id', datasetId)
        .eq('user_id', userId);

    if (error) {
        console.error('[MerkleGuard] setAsReference error:', error);
        throw new Error(`Failed to set reference: ${error.message}`);
    }
}

/**
 * Saves an integrity report to the `integrity_reports` table.
 */
export async function saveIntegrityReport(report, userId, opts = {}) {
    setSaveIndicator('saving');

    const row = {
        user_id: userId,
        reference_dataset_id: opts.referenceDatasetId ?? null,
        suspect_name: opts.suspectName ?? 'Unknown',
        intact: report.intact,
        modified_blocks: report.modifiedBlocks,
        brute_force_comparisons: report.bruteForceComparisonCount ?? null,
        merkle_comparisons: report.comparisonsCount ?? null
    };

    const { data, error } = await getSupabaseClient()
        .from('integrity_reports')
        .insert(row)
        .select('id')
        .single();

    if (error) {
        setSaveIndicator('error');
        console.error('[MerkleGuard] saveIntegrityReport error:', error);
        throw new Error(`Failed to save report: ${error.message}`);
    }

    setSaveIndicator('saved');
    return data.id;
}

/**
 * Returns total storage bytes used by the user (sums original_size from datasets table).
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function getUserStorageStats(userId) {
    const { data, error } = await getSupabaseClient()
        .from('datasets')
        .select('original_size, block_count')
        .eq('user_id', userId);

    if (error) return { totalBytes: 0, datasetCount: 0 };
    const totalBytes = (data ?? []).reduce((s, r) => s + (r.original_size || 0), 0);
    return { totalBytes, datasetCount: (data ?? []).length };
}
