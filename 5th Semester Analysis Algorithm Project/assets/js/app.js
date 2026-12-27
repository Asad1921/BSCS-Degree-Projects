/**
 * MerkleGuard Main Application Controller
 */

import { ensureWebCrypto, utf8ToBytes, bytesToSafePreview, truncateHash, isValidSha256Hex } from './crypto.js';
import {
    initAuth, getCurrentUser, onAuthStateChanged,
    signIn, signUp, signOut,
    sendPasswordResetEmail, resendConfirmationEmail,
    updatePassword, updateEmail, updateDisplayName,
    deleteMyAccount, passwordStrength, validateEmail, validatePassword,
    friendlyAuthError, getSupabaseClient
} from './auth.js';
import {
    saveDataset, autoSaveDataset, listDatasets, openDataset,
    renameDataset, deleteDataset, deleteDatasets, setAsReference,
    saveIntegrityReport, getUserStorageStats, setSaveIndicator
} from './cloud-storage.js';
import { DEFAULT_BLOCK_SIZE, chunkBytes, readFileAsBytes, formatByteSize, validateBlockSize } from './chunker.js';
import { buildMerkleTree, updateBlockInTree } from './merkle-tree.js';
import { generateMerkleProof, serializeProofToJson } from './proof-generator.js';
import { verifyMerkleProof, validateImportedProofJson } from './proof-verifier.js';
import { compareTrees, bruteForceCompare } from './integrity-checker.js';
import { computeBlockDiff, renderBlockDiff } from './block-diff.js';
import { MerkleTreeVisualizer } from './tree-visualizer.js';
import { buildRootExportJson, buildTreeExportJson, buildIntegrityReportJson, validateImportedArtifactJson, downloadTextFile } from './exporter.js';
import { SAMPLE_DATASETS, getSampleDatasetById } from './samples.js';
import { createInitialState, loadThemePreference, saveThemePreference } from './storage.js';
import { Router } from './router.js';
import { showToast, confirmDialog, copyToClipboard, createCell } from './ui.js';

const state = createInitialState();
let builderInputMode = 'text';
let builderSelectedFile = null;
let integrityInputMode = 'text';
let integritySelectedFile = null;
let proofVerifyBlockMode = 'dataset';
let proofVerifySelectedFile = null;
let updaterReplacementFile = null;
let visualizer = null;
let router = null;

// ── Theme ─────────────────────────────────────────────────────────────────

function initTheme() {
    applyTheme(loadThemePreference());
    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
        const next = (document.documentElement.getAttribute('data-theme') || 'dark') === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        saveThemePreference(next);
    });
}

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    // Sun/moon toggle is now an SVG icon, label text only
    const label = document.getElementById('theme-toggle-label');
    if (label) label.textContent = theme === 'dark' ? 'Light' : 'Dark';
}

function initMobileMenu() {
    document.getElementById('mobile-menu-toggle')?.addEventListener('click', () => {
        document.body.classList.toggle('sidebar-open');
    });
}

// ── Core dataset pipeline ─────────────────────────────────────────────────

async function processDataset({ sourceType, name, rawBytes, blockSize, saveAsReference, operationLabel }) {
    ensureWebCrypto();
    const validSize = validateBlockSize(blockSize);
    const chunkInfo = chunkBytes(rawBytes, validSize);
    const tree = await buildMerkleTree(chunkInfo.blocks);

    // Carry over _cloudId when rebuilding same dataset (same name + same blockSize)
    const prevDataset = state.currentDataset;
    const inheritCloudId = prevDataset &&
        prevDataset.name === name &&
        prevDataset.blockSize === validSize &&
        prevDataset._cloudId;

    const dataset = {
        _cloudId: inheritCloudId || undefined,
        sourceType, name,
        originalSize: chunkInfo.originalSize,
        blockSize: validSize, chunkInfo,
        blocks: chunkInfo.blocks, tree
    };

    state.currentDataset = dataset;
    state.blockSize = validSize;
    state.filesProcessedCount++;
    state.operationsCount++;
    state.lastOperation = operationLabel || `Built Merkle Tree (${chunkInfo.totalBlocks} blocks, ${validSize} B chunks)`;

    if (saveAsReference) {
        state.referenceDataset = { ...dataset, blocks: dataset.blocks.map(b => b.slice()) };
    }

    state.explorerHighlight = { mode: 'none', selectedNode: null };
    state.lastIntegrityReport = null;
    syncAllViews();

    const user = getCurrentUser();
    if (user) {
        autoSaveDataset(dataset, user.id, { isReference: saveAsReference }, msg => {
            showToast(`Cloud save failed — changes kept in session. ${msg}`, 'warning');
        });
    }
    return dataset;
}

// ── View sync ─────────────────────────────────────────────────────────────

function syncAllViews() {
    syncDashboard();
    syncBuilderOutputs();
    syncBlockSelectors();
    syncIntegrityReference();
    syncTreeExplorer();
}

function syncDashboard() {
    const ds = state.currentDataset;
    if (ds?.tree) {
        document.getElementById('dash-root-value').textContent = ds.tree.rootHex || 'Empty Tree';
        document.getElementById('dash-root-sub').textContent = ds.tree.isEmpty ? '0 blocks' : 'SHA-256 (0x00/0x01)';
        document.getElementById('dash-blocks-value').textContent = ds.tree.blockCount.toLocaleString();
        document.getElementById('dash-height-sub').textContent = `Height: ${ds.tree.height} (${ds.tree.totalNodes.toLocaleString()} nodes)`;
        document.getElementById('dash-blocksize-badge').textContent = `${ds.blockSize} B/block`;
        document.getElementById('dash-size-value').textContent = formatByteSize(ds.originalSize);
        document.getElementById('dash-source-badge').textContent = ds.sourceType.toUpperCase();
        document.getElementById('dash-dataset-name').textContent = ds.name;
    } else {
        document.getElementById('dash-root-value').textContent = '—';
        document.getElementById('dash-root-sub').textContent = 'No dataset processed yet';
        document.getElementById('dash-blocks-value').textContent = '0';
        document.getElementById('dash-height-sub').textContent = 'Tree height: —';
        document.getElementById('dash-size-value').textContent = '0 B';
        document.getElementById('dash-dataset-name').textContent = 'Waiting for text or file';
    }

    const intBadge = document.getElementById('dash-integrity-badge');
    const intValue = document.getElementById('dash-integrity-value');
    const intSub = document.getElementById('dash-integrity-sub');
    if (state.lastIntegrityReport) {
        const r = state.lastIntegrityReport;
        if (intBadge) { intBadge.className = `badge ${r.intact ? 'badge-green' : 'badge-red'}`; intBadge.textContent = r.intact ? 'Verified' : 'Tampered'; }
        if (intValue) intValue.textContent = r.status;
        if (intSub) intSub.textContent = `${r.modificationCount} modification(s)`;
    } else if (state.referenceDataset) {
        if (intBadge) { intBadge.className = 'badge badge-blue'; intBadge.textContent = 'Reference Ready'; }
        if (intValue) intValue.textContent = 'Baseline Stored';
        if (intSub) intSub.textContent = `Ref: ${state.referenceDataset.name}`;
    } else {
        if (intBadge) { intBadge.className = 'badge badge-neutral'; intBadge.textContent = 'Idle'; }
        if (intValue) intValue.textContent = 'Not Checked';
        if (intSub) intSub.textContent = 'Save a reference tree to compare';
    }

    const sf = document.getElementById('dash-session-files');
    const rs = document.getElementById('dash-ref-status');
    const lo = document.getElementById('dash-last-op');
    if (sf) sf.textContent = String(state.filesProcessedCount);
    if (rs) rs.textContent = state.referenceDataset ? `${state.referenceDataset.name} (${state.referenceDataset.tree.blockCount} blocks)` : 'None';
    if (lo) lo.textContent = state.lastOperation;

    // Show first-time hint if user has no saved work yet
    const hint = document.getElementById('dash-first-time-hint');
    if (hint) hint.hidden = state.filesProcessedCount > 0;
}

function syncBuilderOutputs() {
    const ds = state.currentDataset;
    if (!ds) {
        document.getElementById('builder-root-output')?.textContent && (document.getElementById('builder-root-output').textContent = 'Build a tree to compute the Merkle Root...');
        const levelsWrap = document.getElementById('builder-levels-summary');
        if (levelsWrap) levelsWrap.innerHTML = '<span class="muted-sm">No levels yet.</span>';
        const tbody = document.getElementById('builder-blocks-tbody');
        if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="table-empty">No blocks yet.</td></tr>';
        return;
    }
    const { tree, chunkInfo, blocks } = ds;
    const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setText('build-stat-size', formatByteSize(chunkInfo.originalSize));
    setText('build-stat-blocksize', `${chunkInfo.blockSize} B`);
    setText('build-stat-blocks', tree.blockCount.toLocaleString());
    setText('build-stat-finalblock', `${chunkInfo.finalBlockSize} B`);
    setText('build-stat-height', String(tree.height));
    setText('build-stat-ops', `${tree.hashOpsCount.toLocaleString()} / ${tree.promotedCount}`);
    const rootOut = document.getElementById('builder-root-output');
    if (rootOut) rootOut.textContent = tree.isEmpty ? 'Empty Tree (0 bytes → 0 blocks → root = null)' : tree.rootHex;

    const levelsWrap = document.getElementById('builder-levels-summary');
    if (levelsWrap) {
        levelsWrap.innerHTML = '';
        for (let lvl = 0; lvl < tree.levels.length; lvl++) {
            const pill = document.createElement('span');
            pill.className = 'level-pill';
            const tag = lvl === tree.levels.length - 1 ? 'Root' : lvl === 0 ? 'Leaves' : `Level ${lvl}`;
            pill.textContent = `${tag}: ${tree.levels[lvl].length.toLocaleString()}`;
            levelsWrap.appendChild(pill);
        }
    }

    const tbody = document.getElementById('builder-blocks-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (tree.isEmpty) { tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Empty input (0 bytes) produced 0 blocks.</td></tr>'; return; }
    const limit = Math.min(tree.blockCount, 250);
    for (let i = 0; i < limit; i++) {
        const tr = document.createElement('tr');
        const preview = bytesToSafePreview(blocks[i], 48);
        tr.appendChild(createCell(`#${i}`));
        tr.appendChild(createCell(`${blocks[i].byteLength} B`));
        tr.appendChild(createCell(preview.textPreview, 'mono'));
        tr.appendChild(createCell(truncateHash(tree.hexLevels[0][i], 12, 10), 'mono'));
        const actionTd = document.createElement('td');
        const wrap = document.createElement('div'); wrap.className = 'btn-group-sm';
        const proofBtn = document.createElement('button'); proofBtn.type = 'button'; proofBtn.className = 'btn btn-secondary btn-xs'; proofBtn.textContent = 'Proof';
        proofBtn.addEventListener('click', () => { document.getElementById('pg-block-select').value = String(i); router.navigate('proof-gen'); runProofGeneration(i); });
        const updBtn = document.createElement('button'); updBtn.type = 'button'; updBtn.className = 'btn btn-secondary btn-xs'; updBtn.textContent = 'Update';
        updBtn.addEventListener('click', () => { document.getElementById('upd-block-select').value = String(i); updateUpdaterPreview(); router.navigate('updater'); });
        wrap.appendChild(proofBtn); wrap.appendChild(updBtn); actionTd.appendChild(wrap); tr.appendChild(actionTd);
        tbody.appendChild(tr);
    }
    if (tree.blockCount > limit) {
        const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 5; td.className = 'table-empty';
        td.textContent = `Showing first ${limit} of ${tree.blockCount.toLocaleString()} blocks.`; tr.appendChild(td); tbody.appendChild(tr);
    }
}

function syncBlockSelectors() {
    const ds = state.currentDataset;
    for (const id of ['explorer-leaf-select', 'pg-block-select', 'pv-dataset-block-select', 'upd-block-select']) {
        const sel = document.getElementById(id); if (!sel) continue;
        const prev = sel.value; sel.innerHTML = '';
        if (!ds || ds.tree.isEmpty) {
            sel.appendChild(Object.assign(document.createElement('option'), { value: '', textContent: 'No blocks available' }));
            sel.disabled = true;
        } else {
            sel.disabled = false;
            const lim = Math.min(ds.tree.blockCount, 500);
            for (let i = 0; i < lim; i++) {
                sel.appendChild(Object.assign(document.createElement('option'), { value: String(i), textContent: `Block #${i} (${ds.blocks[i].byteLength} B)` }));
            }
            if (prev !== '' && Number(prev) < lim) sel.value = prev;
        }
    }
    updateVerifierDatasetPreview();
    updateUpdaterPreview();
}

function syncIntegrityReference() {
    const ref = state.referenceDataset;
    const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    if (!ref) { setText('int-ref-name', 'None stored'); setText('int-ref-blocks', '—'); setText('int-ref-root', 'Build a tree and click "Use Current Tree"'); return; }
    setText('int-ref-name', ref.name);
    setText('int-ref-blocks', `${ref.tree.blockCount.toLocaleString()} blocks (${ref.blockSize} B/block)`);
    setText('int-ref-root', ref.tree.rootHex || 'Empty Tree');
}

function syncTreeExplorer() {
    if (!visualizer) return;
    visualizer.render(state.currentDataset?.tree || null, state.explorerHighlight);
}

// ── Builder ───────────────────────────────────────────────────────────────

function initBuilderModule() {
    const textInput = document.getElementById('builder-text-input');
    const textBytesLabel = document.getElementById('builder-text-bytes');
    const fileInput = document.getElementById('builder-file-input');
    const dropzone = document.getElementById('builder-dropzone');
    const fileInfo = document.getElementById('builder-file-info');
    const sampleSelect = document.getElementById('builder-sample-select');
    const sampleDesc = document.getElementById('builder-sample-desc');
    const blockSizeSelect = document.getElementById('builder-block-size');

    if (sampleSelect) {
        SAMPLE_DATASETS.forEach(s => { const o = document.createElement('option'); o.value = s.id; o.textContent = s.title; sampleSelect.appendChild(o); });
        const updateDesc = () => { const s = getSampleDatasetById(sampleSelect.value); if (sampleDesc) sampleDesc.textContent = s.description; };
        sampleSelect.addEventListener('change', updateDesc); updateDesc();
    }

    document.querySelectorAll('[data-input-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-input-tab'); builderInputMode = mode;
            document.querySelectorAll('[data-input-tab]').forEach(b => { b.classList.toggle('is-active', b === btn); b.setAttribute('aria-selected', String(b === btn)); });
            ['text', 'file', 'sample'].forEach(p => { const el = document.getElementById(`input-pane-${p}`); if (el) el.hidden = p !== mode; });
        });
    });

    textInput?.addEventListener('input', () => { if (textBytesLabel) textBytesLabel.textContent = `${utf8ToBytes(textInput.value).byteLength.toLocaleString()} UTF-8 bytes`; });

    document.getElementById('builder-load-4block-text-btn')?.addEventListener('click', () => {
        const s = getSampleDatasetById('proposal-4-blocks'); const txt = s.buildText();
        if (textInput) textInput.value = txt; if (blockSizeSelect) blockSizeSelect.value = String(s.recommendedBlockSize);
        if (textBytesLabel) textBytesLabel.textContent = `${utf8ToBytes(txt).byteLength.toLocaleString()} UTF-8 bytes`;
        showToast('Loaded 4-block sample. Click "Build Merkle Tree".', 'info');
    });

    const handleFile = async file => {
        if (!file) return;
        try { const bytes = await readFileAsBytes(file); builderSelectedFile = { name: file.name, bytes }; if (fileInfo) fileInfo.textContent = `${file.name} (${formatByteSize(bytes.byteLength)})`; showToast(`Loaded "${file.name}" locally.`, 'success'); }
        catch (err) { showToast(`Failed to read file: ${err.message}`, 'error'); }
    };
    fileInput?.addEventListener('change', e => handleFile(e.target.files?.[0]));
    dropzone?.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('is-dragover'); });
    dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
    dropzone?.addEventListener('drop', e => { e.preventDefault(); dropzone.classList.remove('is-dragover'); handleFile(e.dataTransfer?.files?.[0]); });

    document.getElementById('builder-apply-sample-btn')?.addEventListener('click', async () => {
        const s = getSampleDatasetById(sampleSelect.value); const text = s.buildText();
        if (textInput) textInput.value = text; if (textBytesLabel) textBytesLabel.textContent = `${utf8ToBytes(text).byteLength.toLocaleString()} UTF-8 bytes`;
        if (blockSizeSelect) blockSizeSelect.value = String(s.recommendedBlockSize);
        await processDataset({ sourceType: 'sample', name: s.title, rawBytes: utf8ToBytes(text), blockSize: s.recommendedBlockSize, saveAsReference: document.getElementById('builder-save-ref-cb')?.checked ?? true, operationLabel: `Built sample "${s.title}"` });
        showToast(`Built tree for "${s.title}".`, 'success');
    });

    document.getElementById('builder-process-btn')?.addEventListener('click', async () => {
        try {
            const blockSize = Number(blockSizeSelect?.value || DEFAULT_BLOCK_SIZE);
            const saveRef = document.getElementById('builder-save-ref-cb')?.checked ?? true;
            if (builderInputMode === 'file') {
                if (!builderSelectedFile) { showToast('Select a file first.', 'warning'); return; }
                await processDataset({ sourceType: 'file', name: builderSelectedFile.name, rawBytes: builderSelectedFile.bytes, blockSize, saveAsReference: saveRef, operationLabel: `Hashed "${builderSelectedFile.name}"` });
                showToast(`Tree built for "${builderSelectedFile.name}".`, 'success');
            } else if (builderInputMode === 'sample') {
                const s = getSampleDatasetById(sampleSelect.value); const rawBytes = utf8ToBytes(s.buildText());
                await processDataset({ sourceType: 'sample', name: s.title, rawBytes, blockSize, saveAsReference: saveRef, operationLabel: `Built sample "${s.title}"` });
                showToast(`Tree built for "${s.title}".`, 'success');
            } else {
                const rawBytes = utf8ToBytes(textInput?.value || '');
                await processDataset({ sourceType: 'text', name: `Text (${rawBytes.byteLength} B)`, rawBytes, blockSize, saveAsReference: saveRef, operationLabel: `Hashed text (${rawBytes.byteLength} bytes)` });
                showToast(rawBytes.byteLength === 0 ? 'Empty input (0 blocks).' : 'Tree built.', rawBytes.byteLength === 0 ? 'warning' : 'success');
            }
        } catch (err) { showToast(`Build failed: ${err.message}`, 'error'); }
    });

    document.getElementById('builder-clear-btn')?.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: 'Clear Input?', message: 'Clears the text box, selected file, and active Merkle tree.', confirmText: 'Clear' });
        if (!ok) return;
        if (textInput) textInput.value = ''; if (textBytesLabel) textBytesLabel.textContent = '0 UTF-8 bytes';
        builderSelectedFile = null; if (fileInput) fileInput.value = ''; if (fileInfo) fileInfo.textContent = 'Raw bytes — never uploaded';
        state.currentDataset = null; state.lastGeneratedProof = null; state.lastOperation = 'Cleared working input';
        syncAllViews(); showToast('Cleared.', 'info');
    });

    document.getElementById('builder-copy-root-btn')?.addEventListener('click', () => copyToClipboard(state.currentDataset?.tree?.rootHex, 'Merkle Root'));
    document.getElementById('dash-copy-root-btn')?.addEventListener('click', () => copyToClipboard(state.currentDataset?.tree?.rootHex, 'Merkle Root'));
}

// ── Tree Explorer ─────────────────────────────────────────────────────────

function initExplorerModule() {
    const viewport = document.getElementById('tree-svg-viewport');
    const tooltip = document.getElementById('tree-svg-tooltip');
    if (!viewport) return;
    visualizer = new MerkleTreeVisualizer({ viewportEl: viewport, tooltipEl: tooltip, onNodeSelect: showNodeInspector });
    document.getElementById('svg-zoom-in-btn')?.addEventListener('click', () => visualizer.zoomIn());
    document.getElementById('svg-zoom-out-btn')?.addEventListener('click', () => visualizer.zoomOut());
    document.getElementById('svg-fit-btn')?.addEventListener('click', () => visualizer.fitToScreen());
    document.getElementById('svg-reset-btn')?.addEventListener('click', () => visualizer.resetView());
    document.getElementById('explorer-leaf-select')?.addEventListener('change', e => {
        const idx = Number(e.target.value); const ds = state.currentDataset;
        if (!ds || ds.tree.isEmpty || !Number.isInteger(idx)) return;
        state.explorerHighlight = { mode: 'proof', proof: generateMerkleProof(ds.tree, idx) }; syncTreeExplorer();
    });
    document.getElementById('explorer-clear-highlight-btn')?.addEventListener('click', () => { state.explorerHighlight = { mode: 'none' }; syncTreeExplorer(); });
}

function showNodeInspector(meta) {
    const ds = state.currentDataset; if (!ds || !meta) return;
    document.getElementById('inspector-hint').hidden = true;
    document.getElementById('inspector-details').hidden = false;
    const isRoot = meta.level === ds.tree.levels.length - 1; const isLeaf = meta.level === 0;
    document.getElementById('insp-role').textContent = isRoot ? 'Merkle Root' : isLeaf ? `Leaf Block #${meta.index}` : meta.promoted ? 'Promoted Odd Node' : 'Internal Node';
    document.getElementById('insp-pos').textContent = `Level ${meta.level}, Index ${meta.index}`;
    document.getElementById('insp-range').textContent = meta.leafStart === meta.leafEnd ? `Block #${meta.leafStart}` : `Blocks #${meta.leafStart}..#${meta.leafEnd}`;
    document.getElementById('insp-promoted').textContent = meta.promoted ? 'Yes' : 'No';
    document.getElementById('insp-hash').textContent = meta.hashHex;
    const previewEl = document.getElementById('insp-preview'); const previewLbl = document.getElementById('insp-preview-label');
    const proofBtn = document.getElementById('insp-gen-proof-btn'); const updBtn = document.getElementById('insp-update-block-btn');
    if (isLeaf && ds.blocks[meta.index]) {
        const p = bytesToSafePreview(ds.blocks[meta.index], 120);
        previewLbl.hidden = false; previewEl.hidden = false; previewEl.textContent = p.textPreview;
        proofBtn.hidden = false; updBtn.hidden = false;
        proofBtn.onclick = () => { document.getElementById('pg-block-select').value = String(meta.index); router.navigate('proof-gen'); runProofGeneration(meta.index); };
        updBtn.onclick = () => { document.getElementById('upd-block-select').value = String(meta.index); updateUpdaterPreview(); router.navigate('updater'); };
    } else { previewLbl.hidden = true; previewEl.hidden = true; proofBtn.hidden = true; updBtn.hidden = true; }
    document.getElementById('insp-copy-hash-btn').onclick = () => copyToClipboard(meta.hashHex, 'Node Hash');
}

// ── Integrity Checker ─────────────────────────────────────────────────────

function initIntegrityModule() {
    document.querySelectorAll('[data-int-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-int-tab'); integrityInputMode = mode;
            document.querySelectorAll('[data-int-tab]').forEach(b => b.classList.toggle('is-active', b === btn));
            document.getElementById('int-pane-text').hidden = mode !== 'text';
            document.getElementById('int-pane-file').hidden = mode !== 'file';
        });
    });
    document.getElementById('int-use-current-ref-btn')?.addEventListener('click', () => {
        if (!state.currentDataset) { showToast('Build a tree first.', 'warning'); return; }
        state.referenceDataset = { ...state.currentDataset, blocks: state.currentDataset.blocks.map(b => b.slice()) };
        syncIntegrityReference(); syncDashboard(); showToast('Saved as Reference Baseline.', 'success');
    });
    document.getElementById('int-suspect-file')?.addEventListener('change', async e => {
        const file = e.target.files?.[0]; if (!file) return;
        try { const bytes = await readFileAsBytes(file); integritySelectedFile = { name: file.name, bytes }; document.getElementById('int-suspect-file-info').textContent = `${file.name} (${formatByteSize(bytes.byteLength)})`; }
        catch (err) { showToast(`Failed to read file: ${err.message}`, 'error'); }
    });
    document.getElementById('int-load-tamper-demo-btn')?.addEventListener('click', () => runOneClickDemo({ navigateToIntegrity: true }));
    document.getElementById('dash-run-demo-btn')?.addEventListener('click', () => runOneClickDemo({ navigateToIntegrity: true }));
    document.getElementById('int-compare-btn')?.addEventListener('click', async () => {
        if (!state.referenceDataset) { showToast('No Reference Tree stored. Build one first.', 'warning'); return; }
        try {
            let suspectBytes, suspectName;
            if (integrityInputMode === 'file') {
                if (!integritySelectedFile) { showToast('Select a suspect file first.', 'warning'); return; }
                suspectBytes = integritySelectedFile.bytes; suspectName = integritySelectedFile.name;
            } else { suspectBytes = utf8ToBytes(document.getElementById('int-suspect-text').value); suspectName = `Suspect Text (${suspectBytes.byteLength} B)`; }
            await runIntegrityComparison(suspectName, suspectBytes);
        } catch (err) { showToast(`Integrity check failed: ${err.message}`, 'error'); }
    });
    document.getElementById('int-highlight-explorer-btn')?.addEventListener('click', () => {
        if (!state.lastIntegrityReport) return;
        state.explorerHighlight = { mode: 'tamper', tamperReport: state.lastIntegrityReport };
        router.navigate('explorer'); syncTreeExplorer();
    });
    document.getElementById('int-export-report-btn')?.addEventListener('click', () => {
        if (!state.lastIntegrityReport) return;
        const json = buildIntegrityReportJson(state.lastIntegrityReport, { blockSize: state.referenceDataset?.blockSize, referenceName: state.referenceDataset?.name, currentName: state.currentDataset?.name });
        downloadTextFile('merkleguard-integrity-report.json', JSON.stringify(json, null, 2));
        showToast('Exported Integrity Report JSON.', 'success');
    });
}

async function runIntegrityComparison(suspectName, suspectBytes) {
    const ref = state.referenceDataset;
    const chunkInfo = chunkBytes(suspectBytes, ref.blockSize);
    const currentTree = await buildMerkleTree(chunkInfo.blocks);
    state.currentDataset = { sourceType: 'verification', name: suspectName, originalSize: chunkInfo.originalSize, blockSize: ref.blockSize, chunkInfo, blocks: chunkInfo.blocks, tree: currentTree };
    state.filesProcessedCount++;
    const report = compareTrees(ref.tree, currentTree, ref.blocks, chunkInfo.blocks);
    state.lastIntegrityReport = report;
    state.lastOperation = `Integrity check: ${report.status} (${report.modificationCount} mod(s))`;
    state.explorerHighlight = { mode: 'tamper', tamperReport: report };
    renderIntegrityResults(report); syncAllViews();
    const user = getCurrentUser();
    if (user) { try { await saveIntegrityReport(report, user.id, { referenceDatasetId: ref._cloudId, suspectName, blockSize: ref.blockSize }); } catch { /* non-fatal */ } }
    showToast(report.intact ? 'DATA INTEGRITY VERIFIED — roots match.' : `DATA INTEGRITY COMPROMISED — ${report.modificationCount} difference(s) localized.`, report.intact ? 'success' : 'error');
    return report;
}

function renderIntegrityResults(report) {
    const panel = document.getElementById('int-results-panel'); if (!panel) return;
    panel.hidden = false;
    const banner = document.getElementById('int-status-banner');
    banner.className = `status-banner ${report.intact ? 'is-success' : 'is-danger'}`;
    document.getElementById('int-status-title').textContent = report.status;
    document.getElementById('int-status-desc').textContent = report.summary;
    document.getElementById('int-res-modcount').textContent = String(report.modificationCount);
    document.getElementById('int-res-comps').textContent = String(report.comparisonsCount);
    document.getElementById('int-res-pruned').textContent = String(report.prunedSubtrees);
    document.getElementById('int-res-algo').textContent = report.algorithmUsed;

    const cards = document.getElementById('int-comparison-cards');
    if (cards) {
        const bf = report.bruteForceComparisonCount ?? 0; const mk = report.comparisonsCount;
        const su = bf > 0 && mk > 0 ? (bf / mk).toFixed(1) : null;
        cards.hidden = false;
        cards.innerHTML = `<div class="comparison-card card-brute"><div class="comparison-card-label">Brute Force — O(n)</div><div class="comparison-card-value">${bf.toLocaleString()} comparisons</div><div class="comparison-card-sub">Scans every block hash one by one</div></div><div class="comparison-card card-merkle"><div class="comparison-card-label">Merkle Tree — O(k log n)</div><div class="comparison-card-value">${mk.toLocaleString()} comparisons</div><div class="comparison-card-sub">Prunes matching subtrees</div>${su ? `<span class="speedup-badge">${su}x fewer</span>` : ''}</div>`;
    }

    const tbody = document.getElementById('int-modified-tbody'); tbody.innerHTML = '';
    if (report.modifiedBlocks.length === 0) { tbody.innerHTML = '<tr><td colspan="7" class="table-empty">No modifications detected.</td></tr>'; return; }
    for (const item of report.modifiedBlocks) {
        const tr = document.createElement('tr');
        tr.appendChild(createCell(`Block #${item.blockIndex}`));
        const sTd = document.createElement('td'); const badge = document.createElement('span');
        badge.className = `badge ${item.status === 'MODIFIED' ? 'badge-red' : item.status === 'ADDED' ? 'badge-amber' : 'badge-neutral'}`; badge.textContent = item.status; sTd.appendChild(badge); tr.appendChild(sTd);
        tr.appendChild(createCell(item.originalSize !== null ? `${item.originalSize} B` : '—'));
        tr.appendChild(createCell(item.currentSize !== null ? `${item.currentSize} B` : '—'));
        tr.appendChild(createCell(item.originalHash ? truncateHash(item.originalHash, 10, 8) : '—', 'mono'));
        tr.appendChild(createCell(item.currentHash ? truncateHash(item.currentHash, 10, 8) : '—', 'mono'));
        const aTd = document.createElement('td');
        if (item.status === 'MODIFIED') { const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-secondary btn-xs'; btn.textContent = 'View Changes'; btn.addEventListener('click', () => showBlockDiff(item.blockIndex, tr)); aTd.appendChild(btn); }
        tr.appendChild(aTd); tbody.appendChild(tr);
    }
}

function showBlockDiff(blockIndex, tableRow) {
    const existing = tableRow.nextElementSibling;
    if (existing?.classList.contains('diff-inline-row')) { existing.remove(); return; }
    const ref = state.referenceDataset; const cur = state.currentDataset;
    if (!ref || !cur) return;
    const origBytes = ref.blocks[blockIndex]; const curBytes = cur.blocks[blockIndex];
    if (!origBytes || !curBytes) return;
    const diff = computeBlockDiff(origBytes, curBytes);
    const diffTr = document.createElement('tr'); diffTr.className = 'diff-inline-row';
    const diffTd = document.createElement('td'); diffTd.colSpan = 7;
    const container = document.createElement('div'); container.className = 'diff-container';
    renderBlockDiff(container, diff, blockIndex); diffTd.appendChild(container); diffTr.appendChild(diffTd);
    tableRow.insertAdjacentElement('afterend', diffTr);
}

async function runOneClickDemo({ navigateToIntegrity = true } = {}) {
    const sample = getSampleDatasetById('proposal-4-blocks');
    const textBox = document.getElementById('builder-text-input'); const bsSelect = document.getElementById('builder-block-size');
    if (textBox) textBox.value = sample.buildText(); if (bsSelect) bsSelect.value = String(sample.recommendedBlockSize);
    await processDataset({ sourceType: 'sample', name: `${sample.title} (Reference)`, rawBytes: utf8ToBytes(sample.buildText()), blockSize: sample.recommendedBlockSize, saveAsReference: true, operationLabel: 'Loaded 4-block reference' });
    state.lastGeneratedProof = generateMerkleProof(state.referenceDataset.tree, 1);
    const intText = document.getElementById('int-suspect-text'); if (intText) intText.value = sample.buildTamperedText();
    if (navigateToIntegrity) router.navigate('integrity');
    await runIntegrityComparison(`${sample.title} (Tampered #1)`, utf8ToBytes(sample.buildTamperedText()));
}

// ── Proof Generator ───────────────────────────────────────────────────────

function initProofGeneratorModule() {
    document.getElementById('pg-generate-btn')?.addEventListener('click', () => runProofGeneration(Number(document.getElementById('pg-block-select').value)));
    document.getElementById('pg-export-json-btn')?.addEventListener('click', () => {
        if (!state.lastGeneratedProof || !state.currentDataset) return;
        const preview = bytesToSafePreview(state.currentDataset.blocks[state.lastGeneratedProof.blockIndex], 80).textPreview;
        downloadTextFile(`merkleguard-proof-block-${state.lastGeneratedProof.blockIndex}.json`, JSON.stringify(serializeProofToJson(state.lastGeneratedProof, { blockSize: state.currentDataset.blockSize, datasetName: state.currentDataset.name, blockPreview: preview }), null, 2));
        showToast('Exported Proof JSON.', 'success');
    });
    document.getElementById('pg-highlight-btn')?.addEventListener('click', () => { if (!state.lastGeneratedProof) return; state.explorerHighlight = { mode: 'proof', proof: state.lastGeneratedProof }; router.navigate('explorer'); syncTreeExplorer(); });
    document.getElementById('pg-send-to-verifier-btn')?.addEventListener('click', () => { if (!state.lastGeneratedProof) return; loadProofIntoVerifier(state.lastGeneratedProof); router.navigate('proof-verify'); });
}

function runProofGeneration(blockIndex) {
    const ds = state.currentDataset;
    if (!ds || ds.tree.isEmpty) { showToast('Build a non-empty tree first.', 'warning'); return; }
    try {
        const proof = generateMerkleProof(ds.tree, blockIndex); state.lastGeneratedProof = proof;
        state.lastOperation = `Generated proof for Block #${blockIndex}`;
        document.getElementById('pg-output-area').hidden = false; document.getElementById('pg-export-json-btn').disabled = false;
        document.getElementById('pg-out-index').textContent = `Block #${proof.blockIndex} of ${proof.blockCount}`;
        document.getElementById('pg-out-len').textContent = `${proof.actualProofLength} hash(es)`;
        document.getElementById('pg-out-bound').textContent = `${proof.maxPossibleProofLength} max`;
        document.getElementById('pg-out-leaf').textContent = proof.leafHashHex;
        document.getElementById('pg-out-root').textContent = proof.rootHex;
        document.getElementById('pg-out-preview').textContent = bytesToSafePreview(ds.blocks[blockIndex], 140).textPreview;
        const tbody = document.getElementById('pg-steps-tbody'); tbody.innerHTML = '';
        if (proof.proofSteps.length === 0) { tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Single-block tree: leaf hash = Merkle root, 0 siblings.</td></tr>'; }
        else {
            for (const s of proof.proofSteps) {
                const tr = document.createElement('tr');
                tr.appendChild(createCell(`Step ${s.step}`)); tr.appendChild(createCell(`Level ${s.level}`)); tr.appendChild(createCell(`Node #${s.siblingIndex}`));
                const sTd = document.createElement('td'); const b = document.createElement('span'); b.className = `badge ${s.side === 'LEFT' ? 'badge-blue' : 'badge-cyan'}`; b.textContent = s.side; sTd.appendChild(b); tr.appendChild(sTd);
                tr.appendChild(createCell(s.siblingHashHex, 'mono')); tbody.appendChild(tr);
            }
        }
        syncDashboard(); showToast(`Generated proof for Block #${blockIndex}.`, 'success');
    } catch (err) { showToast(`Proof error: ${err.message}`, 'error'); }
}

// ── Proof Verifier ────────────────────────────────────────────────────────

function initProofVerifierModule() {
    document.querySelectorAll('[data-pv-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const mode = btn.getAttribute('data-pv-tab'); proofVerifyBlockMode = mode;
            document.querySelectorAll('[data-pv-tab]').forEach(b => b.classList.toggle('is-active', b === btn));
            ['dataset', 'text', 'file'].forEach(p => { document.getElementById(`pv-pane-${p}`).hidden = p !== mode; });
        });
    });
    document.getElementById('pv-dataset-block-select')?.addEventListener('change', updateVerifierDatasetPreview);
    document.getElementById('pv-load-last-btn')?.addEventListener('click', () => { if (!state.lastGeneratedProof) { showToast('No proof generated yet.', 'warning'); return; } loadProofIntoVerifier(state.lastGeneratedProof); showToast('Loaded last proof.', 'info'); });
    document.getElementById('pv-import-file')?.addEventListener('change', async e => {
        const file = e.target.files?.[0]; if (!file) return;
        try {
            const parsed = JSON.parse(await file.text()); const v = validateImportedProofJson(parsed);
            if (!v.validSchema) { showToast(`Invalid proof JSON: ${v.error}`, 'error'); return; }
            document.getElementById('pv-proof-json').value = JSON.stringify(parsed, null, 2);
            document.getElementById('pv-expected-root').value = v.normalized.expectedRoot;
            showToast(`Imported proof from "${file.name}".`, 'success');
        } catch (err) { showToast(`Failed to import: ${err.message}`, 'error'); }
    });
    document.getElementById('pv-block-file')?.addEventListener('change', async e => {
        const file = e.target.files?.[0]; if (!file) return;
        try { const bytes = await readFileAsBytes(file); proofVerifySelectedFile = { name: file.name, bytes }; document.getElementById('pv-block-file-info').textContent = `${file.name} (${formatByteSize(bytes.byteLength)})`; }
        catch (err) { showToast(`Failed to read: ${err.message}`, 'error'); }
    });
    document.getElementById('pv-verify-btn')?.addEventListener('click', runProofVerification);
}

function loadProofIntoVerifier(proof) {
    const ds = state.currentDataset;
    document.getElementById('pv-proof-json').value = JSON.stringify(serializeProofToJson(proof, { blockSize: ds?.blockSize, datasetName: ds?.name }), null, 2);
    document.getElementById('pv-expected-root').value = proof.rootHex;
    if (ds && proof.blockIndex < ds.tree.blockCount) { document.getElementById('pv-dataset-block-select').value = String(proof.blockIndex); updateVerifierDatasetPreview(); }
}

function updateVerifierDatasetPreview() {
    const sel = document.getElementById('pv-dataset-block-select'); const pre = document.getElementById('pv-dataset-block-preview'); const ds = state.currentDataset;
    if (!sel || !pre) return;
    if (!ds || ds.tree.isEmpty || sel.value === '') { pre.textContent = 'No active dataset.'; return; }
    const blk = ds.blocks[Number(sel.value)]; if (blk) pre.textContent = bytesToSafePreview(blk, 140).textPreview;
}

async function runProofVerification() {
    try {
        const rawJsonText = document.getElementById('pv-proof-json').value.trim();
        if (!rawJsonText) { showToast('Supply or import a Proof JSON payload.', 'warning'); return; }
        let parsed; try { parsed = JSON.parse(rawJsonText); } catch (err) { showToast(`Malformed JSON: ${err.message}`, 'error'); return; }
        const sc = validateImportedProofJson(parsed); if (!sc.validSchema) { showToast(`Invalid proof schema: ${sc.error}`, 'error'); return; }
        const expectedRoot = document.getElementById('pv-expected-root').value.trim() || sc.normalized.expectedRoot;
        if (!isValidSha256Hex(expectedRoot)) { showToast('Expected root must be 64 hex chars.', 'error'); return; }
        let candidateBytes;
        if (proofVerifyBlockMode === 'dataset') {
            const ds = state.currentDataset; const idx = document.getElementById('pv-dataset-block-select').value;
            if (!ds || idx === '') { showToast('No block selected.', 'warning'); return; }
            candidateBytes = ds.blocks[Number(idx)];
        } else if (proofVerifyBlockMode === 'file') {
            if (!proofVerifySelectedFile) { showToast('Select a block file first.', 'warning'); return; }
            candidateBytes = proofVerifySelectedFile.bytes;
        } else { candidateBytes = utf8ToBytes(document.getElementById('pv-custom-text').value); }
        const result = await verifyMerkleProof(candidateBytes, sc.normalized.proofSteps, expectedRoot);
        state.lastVerificationReport = result; state.lastOperation = `Verified proof: ${result.status}`;
        const panel = document.getElementById('pv-results-panel'); panel.hidden = false;
        document.getElementById('pv-status-banner').className = `status-banner ${result.valid ? 'is-success' : 'is-danger'}`;
        document.getElementById('pv-status-title').textContent = result.status;
        document.getElementById('pv-status-desc').textContent = result.valid ? `Computed root matches in ${result.hashOpsCount} SHA-256 operation(s).` : `Computed root does NOT match (${result.hashOpsCount} SHA-256 operation(s)).`;
        document.getElementById('pv-res-computed').textContent = result.computedRootHex;
        document.getElementById('pv-res-expected').textContent = result.expectedRootHex;
        const tbody = document.getElementById('pv-trace-tbody'); tbody.innerHTML = '';
        for (const s of result.steps) {
            const tr = document.createElement('tr');
            tr.appendChild(createCell(`Step ${s.step}`)); tr.appendChild(createCell(s.operation, 'mono')); tr.appendChild(createCell(s.side));
            tr.appendChild(createCell(s.siblingHashHex ? truncateHash(s.siblingHashHex, 10, 8) : '—', 'mono')); tr.appendChild(createCell(truncateHash(s.outputHashHex, 12, 10), 'mono'));
            tbody.appendChild(tr);
        }
        syncDashboard(); showToast(result.status, result.valid ? 'success' : 'error');
    } catch (err) { showToast(`Verification error: ${err.message}`, 'error'); }
}

// ── Block Updater ─────────────────────────────────────────────────────────

function initBlockUpdaterModule() {
    document.getElementById('upd-block-select')?.addEventListener('change', updateUpdaterPreview);
    document.getElementById('upd-new-file')?.addEventListener('change', async e => {
        const file = e.target.files?.[0]; if (!file) return;
        try { const bytes = await readFileAsBytes(file); updaterReplacementFile = { name: file.name, bytes }; document.getElementById('upd-file-badge').textContent = `${file.name} (${bytes.byteLength} B)`; }
        catch (err) { showToast(`Failed to read: ${err.message}`, 'error'); }
    });
    document.getElementById('upd-apply-btn')?.addEventListener('click', async () => {
        const ds = state.currentDataset;
        if (!ds || ds.tree.isEmpty) { showToast('Build a tree first.', 'warning'); return; }
        const blockIndex = Number(document.getElementById('upd-block-select').value);
        const newBytes = updaterReplacementFile ? updaterReplacementFile.bytes : utf8ToBytes(document.getElementById('upd-new-text').value);
        try {
            const upd = await updateBlockInTree(ds.tree, ds.blocks, blockIndex, newBytes);
            ds.tree = upd.tree; ds.blocks = upd.blocks; ds.chunkInfo.blockSizes[blockIndex] = newBytes.byteLength; ds.originalSize = upd.blocks.reduce((s, b) => s + b.byteLength, 0);
            state.lastUpdateReport = upd; state.lastOperation = `Updated Block #${blockIndex} (${upd.hashesRecomputed} hashes)`;
            state.explorerHighlight = { mode: 'update', updateReport: upd };
            updaterReplacementFile = null; document.getElementById('upd-file-badge').textContent = '';
            renderUpdateResults(upd); syncAllViews();
            // Auto-save updated tree
            const user = getCurrentUser();
            if (user) autoSaveDataset(ds, user.id, {}, msg => showToast(`Cloud save failed: ${msg}`, 'warning'));
            showToast(`Updated Block #${blockIndex}: ${upd.hashesRecomputed} hash(es) recomputed.`, 'success');
        } catch (err) { showToast(`Update failed: ${err.message}`, 'error'); }
    });
    document.getElementById('upd-highlight-explorer-btn')?.addEventListener('click', () => { if (!state.lastUpdateReport) return; state.explorerHighlight = { mode: 'update', updateReport: state.lastUpdateReport }; router.navigate('explorer'); syncTreeExplorer(); });
}

function updateUpdaterPreview() {
    const sel = document.getElementById('upd-block-select'); const pre = document.getElementById('upd-current-preview'); const ds = state.currentDataset;
    if (!sel || !pre) return;
    if (!ds || ds.tree.isEmpty || sel.value === '') { pre.textContent = 'Build a tree first.'; return; }
    const blk = ds.blocks[Number(sel.value)]; if (blk) pre.textContent = bytesToSafePreview(blk, 140).textPreview;
}

function renderUpdateResults(upd) {
    document.getElementById('upd-results-area').hidden = false;
    document.getElementById('upd-res-recomputed').textContent = String(upd.hashesRecomputed);
    document.getElementById('upd-res-preserved').textContent = String(upd.preservedNodesCount);
    document.getElementById('upd-res-total').textContent = String(upd.totalTreeNodes);
    document.getElementById('upd-prev-block-hash').textContent = upd.previousBlockHash;
    document.getElementById('upd-new-block-hash').textContent = upd.updatedBlockHash;
    document.getElementById('upd-prev-root').textContent = upd.previousRoot;
    document.getElementById('upd-new-root').textContent = upd.updatedRoot;
    const tbody = document.getElementById('upd-path-tbody'); tbody.innerHTML = '';
    for (const s of upd.updatedPath) {
        const tr = document.createElement('tr');
        tr.appendChild(createCell(`Level ${s.level}`)); tr.appendChild(createCell(`Node #${s.nodeIndex}`));
        tr.appendChild(createCell(s.level === 0 ? 'Leaf Rehashed (0x00)' : s.promoted ? 'Promoted Unchanged' : 'Internal Rehashed (0x01)'));
        tr.appendChild(createCell(truncateHash(s.oldHashHex, 10, 8), 'mono')); tr.appendChild(createCell(truncateHash(s.newHashHex, 10, 8), 'mono'));
        tbody.appendChild(tr);
    }
}

// ── Complexity ────────────────────────────────────────────────────────────

function initComplexityModule() {
    const nInput = document.getElementById('comp-n-input');
    const update = () => {
        const n = Math.max(1, Math.floor(Number(nInput?.value) || 1));
        const h = n === 1 ? 0 : Math.ceil(Math.log2(n));
        document.getElementById('comp-out-height').textContent = String(h);
        document.getElementById('comp-out-nodes').textContent = (2 * n - 1).toLocaleString();
        document.getElementById('comp-out-proofbytes').textContent = `${(h * 32).toLocaleString()} B (${h} hashes)`;
        document.getElementById('comp-out-verifyops').textContent = `${h + 1} hashes`;
    };
    nInput?.addEventListener('input', update);
    document.getElementById('comp-preset-1gib-btn')?.addEventListener('click', () => { if (nInput) nInput.value = '1048576'; update(); });
    update();
}

// ── Export ────────────────────────────────────────────────────────────────

function initExportModule() {
    document.getElementById('exp-root-btn')?.addEventListener('click', () => {
        if (!state.currentDataset) { showToast('Build a tree first.', 'warning'); return; }
        downloadTextFile('merkleguard-root.json', JSON.stringify(buildRootExportJson(state.currentDataset), null, 2));
        showToast('Exported root JSON.', 'success');
    });
    document.getElementById('exp-tree-btn')?.addEventListener('click', () => {
        if (!state.currentDataset) { showToast('Build a tree first.', 'warning'); return; }
        downloadTextFile('merkleguard-tree.json', JSON.stringify(buildTreeExportJson(state.currentDataset), null, 2));
        showToast('Exported tree JSON.', 'success');
    });
    document.getElementById('exp-proof-btn')?.addEventListener('click', () => {
        if (!state.lastGeneratedProof || !state.currentDataset) { showToast('Generate a proof first.', 'warning'); return; }
        downloadTextFile('merkleguard-proof.json', JSON.stringify(serializeProofToJson(state.lastGeneratedProof, { blockSize: state.currentDataset.blockSize, datasetName: state.currentDataset.name }), null, 2));
        showToast('Exported proof JSON.', 'success');
    });
    document.getElementById('exp-integrity-btn')?.addEventListener('click', () => {
        if (!state.lastIntegrityReport) { showToast('Run an integrity check first.', 'warning'); return; }
        downloadTextFile('merkleguard-integrity-report.json', JSON.stringify(buildIntegrityReportJson(state.lastIntegrityReport, { blockSize: state.referenceDataset?.blockSize, referenceName: state.referenceDataset?.name, currentName: state.currentDataset?.name }), null, 2));
        showToast('Exported integrity report JSON.', 'success');
    });
    document.getElementById('exp-import-file')?.addEventListener('change', async e => {
        const file = e.target.files?.[0]; if (!file) return;
        const out = document.getElementById('exp-inspect-output'); const badge = document.getElementById('exp-inspect-status'); const pre = document.getElementById('exp-inspect-pre');
        try {
            const text = await file.text(); const res = validateImportedArtifactJson(text); out.hidden = false;
            if (!res.valid) { badge.className = 'badge badge-red mb-8'; badge.textContent = `Invalid: ${res.error}`; pre.textContent = text.slice(0, 1200); showToast(res.error, 'error'); }
            else { badge.className = 'badge badge-green mb-8'; badge.textContent = `Valid JSON (${res.exportType})`; pre.textContent = JSON.stringify(res.data, null, 2); showToast(`Validated "${file.name}".`, 'success'); }
        } catch (err) { showToast(`Failed to inspect: ${err.message}`, 'error'); }
    });
}

// ── My Saved Work ─────────────────────────────────────────────────────────

let _savedWorkData = []; // cached list for filtering/sorting
let _selectedIds = new Set();

function initSavedWorkModule() {
    document.getElementById('saved-work-refresh-btn')?.addEventListener('click', loadSavedWork);
    document.getElementById('saved-work-search')?.addEventListener('input', renderSavedWork);
    document.getElementById('saved-work-sort')?.addEventListener('change', renderSavedWork);
    document.getElementById('saved-work-retry-btn')?.addEventListener('click', loadSavedWork);
    document.getElementById('saved-work-delete-selected-btn')?.addEventListener('click', deleteSelected);
    document.getElementById('saved-work-delete-all-btn')?.addEventListener('click', deleteAll);
}

async function loadSavedWork() {
    const user = getCurrentUser();
    const list = document.getElementById('saved-work-list');
    const loadingEl = document.getElementById('saved-work-loading');
    const errorEl = document.getElementById('saved-work-error');
    const emptyEl = document.getElementById('saved-work-empty');
    if (!list) return;

    if (!user) { list.innerHTML = ''; if (emptyEl) { emptyEl.hidden = false; emptyEl.querySelector('p').textContent = 'Sign in to see your saved datasets.'; } return; }

    if (loadingEl) loadingEl.hidden = false;
    if (errorEl) errorEl.hidden = true;
    if (emptyEl) emptyEl.hidden = true;
    list.innerHTML = '';
    _selectedIds.clear();
    updateBulkDeleteBtn();

    try {
        _savedWorkData = await listDatasets(user.id);
        if (loadingEl) loadingEl.hidden = true;
        renderSavedWork();
    } catch (err) {
        if (loadingEl) loadingEl.hidden = true;
        if (errorEl) {
            errorEl.hidden = false;
            const msgEl = document.getElementById('saved-work-error-msg');
            if (msgEl) msgEl.textContent = err.message;
        }
    }
}

function renderSavedWork() {
    const list = document.getElementById('saved-work-list');
    const emptyEl = document.getElementById('saved-work-empty');
    if (!list) return;

    const query = (document.getElementById('saved-work-search')?.value || '').toLowerCase().trim();
    const sort = document.getElementById('saved-work-sort')?.value || 'newest';

    let items = _savedWorkData.filter(d => !query || d.name.toLowerCase().includes(query));
    if (sort === 'oldest') items = [...items].sort((a, b) => new Date(a.updated_at) - new Date(b.updated_at));
    else if (sort === 'name') items = [...items].sort((a, b) => a.name.localeCompare(b.name));

    list.innerHTML = '';
    if (items.length === 0) { if (emptyEl) emptyEl.hidden = false; return; }
    if (emptyEl) emptyEl.hidden = true;

    for (const ds of items) {
        list.appendChild(buildSavedWorkCard(ds));
    }
}

function buildSavedWorkCard(ds) {
    const user = getCurrentUser();
    const card = document.createElement('div');
    card.className = 'saved-work-card mt-12';
    card.dataset.id = ds.id;

    const date = new Date(ds.updated_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    const sizeStr = ds.original_size > 0 ? formatByteSize(ds.original_size) : '—';

    card.innerHTML = `
        <div class="saved-work-card-header">
            <div class="saved-work-cb-wrap">
                <input type="checkbox" class="saved-work-cb" data-id="${ds.id}" aria-label="Select ${ds.name}">
                <span class="saved-work-card-title">${ds.name}</span>
                ${ds.is_reference ? '<span class="badge badge-blue">Reference</span>' : ''}
            </div>
            <div class="saved-work-card-meta">
                <span>${date}</span>
                <span>${ds.block_count} blocks</span>
                <span>${ds.block_size} B/block</span>
                <span>${sizeStr}</span>
            </div>
        </div>
        <div class="saved-work-root-box">
            <span class="saved-work-root-hex">${ds.merkle_root || '—'}</span>
            <button type="button" class="btn btn-secondary btn-xs copy-root-btn" data-root="${ds.merkle_root || ''}">Copy</button>
        </div>
        <div class="saved-work-card-actions">
            <button type="button" class="btn btn-primary btn-sm open-btn">Open</button>
            <button type="button" class="btn btn-secondary btn-sm verify-btn">Verify a file</button>
            <button type="button" class="btn btn-secondary btn-sm set-ref-btn">Set as reference</button>
            <button type="button" class="btn btn-secondary btn-sm rename-btn">Rename</button>
            <button type="button" class="btn btn-danger btn-sm delete-btn">Delete</button>
        </div>
        <div class="verify-file-wrap" hidden>
            <div class="inline-form-row mt-8">
                <label class="btn btn-secondary btn-sm file-btn-label">Choose file to verify<input type="file" class="visually-hidden verify-file-input"></label>
                <span class="muted-sm verify-file-name"></span>
            </div>
            <div class="verify-result-area mt-8"></div>
        </div>`;

    // Checkbox
    card.querySelector('.saved-work-cb').addEventListener('change', e => {
        if (e.target.checked) _selectedIds.add(ds.id); else _selectedIds.delete(ds.id);
        updateBulkDeleteBtn();
    });

    // Copy root
    card.querySelector('.copy-root-btn').addEventListener('click', () => copyToClipboard(ds.merkle_root, 'Merkle Root'));

    // Open
    card.querySelector('.open-btn').addEventListener('click', async () => {
        const btn = card.querySelector('.open-btn'); btn.disabled = true; btn.textContent = 'Loading...';
        try {
            const { dataset, rootMismatch } = await openDataset(ds.id, user.id, buildMerkleTree, chunkBytes);
            state.currentDataset = dataset; state.blockSize = dataset.blockSize;
            state.filesProcessedCount++; state.lastOperation = `Opened "${ds.name}"`;
            state.explorerHighlight = { mode: 'none' };
            syncAllViews(); router.navigate('builder');
            if (rootMismatch) showToast(`Warning: recomputed root differs from stored root for "${ds.name}". File may have been modified.`, 'error', 7000);
            else showToast(`Opened "${ds.name}".`, 'success');
        } catch (err) { showToast(`Failed to open: ${err.message}`, 'error'); }
        finally { btn.disabled = false; btn.textContent = 'Open'; }
    });

    // Verify a file
    const verifyWrap = card.querySelector('.verify-file-wrap');
    card.querySelector('.verify-btn').addEventListener('click', () => { verifyWrap.hidden = !verifyWrap.hidden; });
    card.querySelector('.verify-file-input').addEventListener('change', async e => {
        const file = e.target.files?.[0]; if (!file) return;
        card.querySelector('.verify-file-name').textContent = file.name;
        const resultArea = card.querySelector('.verify-result-area');
        resultArea.innerHTML = '<span class="muted-sm">Verifying...</span>';
        try {
            const rawBytes = await readFileAsBytes(file);
            const chunkResult = chunkBytes(rawBytes, ds.block_size);
            const suspectTree = await buildMerkleTree(chunkResult.blocks);
            const match = suspectTree.rootHex === ds.merkle_root;
            const banner = document.createElement('div');
            banner.className = `verify-result-banner ${match ? 'match' : 'mismatch'}`;
            banner.innerHTML = `<div class="verify-result-title">${match ? 'ROOT MATCH' : 'ROOT MISMATCH'}</div><p>${match ? 'The file produces the same Merkle root as the saved dataset.' : 'The roots differ. The file has changed since it was saved.'}</p>`;
            resultArea.innerHTML = ''; resultArea.appendChild(banner);

            if (!match && ds.merkle_root) {
                // Run block-level comparison if bytes available
                const verifyArea = document.getElementById('saved-work-verify-area');
                const verifyResult = document.getElementById('saved-work-verify-result');
                const verifyDiff = document.getElementById('saved-work-verify-diff');
                if (verifyArea && verifyResult) {
                    verifyArea.hidden = false;
                    try {
                        const { dataset: refDs } = await openDataset(ds.id, user.id, buildMerkleTree, chunkBytes);
                        const report = compareTrees(refDs.tree, suspectTree, refDs.blocks, chunkResult.blocks);
                        verifyResult.innerHTML = '';
                        const b2 = document.createElement('div'); b2.className = 'status-banner is-danger';
                        b2.innerHTML = `<div class="status-banner-title">DATA INTEGRITY COMPROMISED</div><p class="status-banner-desc">${report.summary}</p>`;
                        verifyResult.appendChild(b2);
                        // Inline diff for first modified block
                        if (verifyDiff && report.modifiedBlocks.length > 0) {
                            const first = report.modifiedBlocks.find(m => m.status === 'MODIFIED');
                            if (first) {
                                const diff = computeBlockDiff(refDs.blocks[first.blockIndex], chunkResult.blocks[first.blockIndex]);
                                const container = document.createElement('div'); container.className = 'diff-container';
                                renderBlockDiff(container, diff, first.blockIndex);
                                verifyDiff.innerHTML = ''; verifyDiff.appendChild(container);
                            }
                        }
                    } catch { /* could not download ref bytes — skip inline diff */ }
                }
            }
        } catch (err) { card.querySelector('.verify-result-area').innerHTML = `<span class="auth-error is-visible">${err.message}</span>`; }
    });

    // Set as reference
    card.querySelector('.set-ref-btn').addEventListener('click', async () => {
        try {
            await setAsReference(ds.id, user.id);
            // Also update session if this dataset is loaded
            if (state.currentDataset?._cloudId === ds.id) {
                state.referenceDataset = { ...state.currentDataset, blocks: state.currentDataset.blocks.map(b => b.slice()) };
                syncIntegrityReference(); syncDashboard();
            }
            showToast(`"${ds.name}" set as reference.`, 'success');
            // Refresh to update badge
            await loadSavedWork();
        } catch (err) { showToast(`Failed: ${err.message}`, 'error'); }
    });

    // Rename
    card.querySelector('.rename-btn').addEventListener('click', async () => {
        const newName = prompt('New name:', ds.name); if (!newName || newName === ds.name) return;
        try { await renameDataset(ds.id, newName, user.id); showToast('Renamed.', 'success'); await loadSavedWork(); }
        catch (err) { showToast(`Failed: ${err.message}`, 'error'); }
    });

    // Delete
    card.querySelector('.delete-btn').addEventListener('click', async () => {
        const ok = await confirmDialog({ title: `Delete "${ds.name}"?`, message: 'Permanently removes the dataset and its file.', confirmText: 'Delete' });
        if (!ok) return;
        try { await deleteDataset(ds.id, user.id); showToast(`"${ds.name}" deleted.`, 'success'); await loadSavedWork(); }
        catch (err) { showToast(`Delete failed: ${err.message}`, 'error'); }
    });

    return card;
}

function updateBulkDeleteBtn() {
    const btn = document.getElementById('saved-work-delete-selected-btn');
    if (btn) { btn.disabled = _selectedIds.size === 0; btn.textContent = _selectedIds.size > 0 ? `Delete selected (${_selectedIds.size})` : 'Delete selected'; }
}

async function deleteSelected() {
    if (_selectedIds.size === 0) return;
    const ok = await confirmDialog({ title: `Delete ${_selectedIds.size} dataset(s)?`, message: 'This permanently removes them and their files.', confirmText: 'Delete' });
    if (!ok) return;
    const user = getCurrentUser(); if (!user) return;
    const failures = await deleteDatasets([..._selectedIds], user.id);
    if (failures.length > 0) showToast(`${failures.length} deletion(s) failed. See console.`, 'error');
    else showToast(`Deleted ${_selectedIds.size} dataset(s).`, 'success');
    _selectedIds.clear(); await loadSavedWork();
}

async function deleteAll() {
    const user = getCurrentUser(); if (!user) return;
    const ok = await confirmDialog({ title: 'Delete ALL saved data?', message: 'This permanently deletes every dataset and file in your account. This cannot be undone.', confirmText: 'Delete Everything' });
    if (!ok) return;
    const ids = _savedWorkData.map(d => d.id);
    const failures = await deleteDatasets(ids, user.id);
    if (failures.length > 0) showToast(`${failures.length} deletion(s) failed. See console.`, 'error');
    else showToast('All saved data deleted.', 'success');
    await loadSavedWork();
}

// ── Profile ───────────────────────────────────────────────────────────────

function initProfileModule() {
    document.getElementById('profile-save-name-btn')?.addEventListener('click', async () => {
        const name = document.getElementById('profile-display-name')?.value?.trim();
        if (!name) { showToast('Enter a display name.', 'warning'); return; }
        const err = await updateDisplayName(name);
        if (err) showToast(err, 'error'); else { showToast('Display name updated.', 'success'); refreshTopbarUserInfo(); }
    });

    document.getElementById('profile-save-email-btn')?.addEventListener('click', async () => {
        const email = document.getElementById('profile-new-email')?.value?.trim();
        const err = await updateEmail(email);
        if (err) showToast(err, 'error'); else showToast('Confirmation sent to new address.', 'success');
    });

    const pwError = id => { const el = document.getElementById('profile-pw-error'); if (el) { el.textContent = id || ''; el.classList.toggle('is-visible', !!id); } };
    document.getElementById('profile-save-pw-btn')?.addEventListener('click', async () => {
        const cur = document.getElementById('profile-current-pw')?.value;
        const nw = document.getElementById('profile-new-pw')?.value;
        const conf = document.getElementById('profile-confirm-pw')?.value;
        pwError('');
        if (!cur) { pwError('Enter your current password.'); return; }
        if (nw !== conf) { pwError('New passwords do not match.'); return; }
        const passErr = validatePassword(nw); if (passErr) { pwError(passErr); return; }
        // Re-authenticate first
        const user = getCurrentUser(); if (!user) return;
        const { error: signInErr } = await getSupabaseClient().auth.signInWithPassword({ email: user.email, password: cur });
        if (signInErr) { pwError('Current password is incorrect.'); return; }
        const err = await updatePassword(nw);
        if (err) pwError(err); else { showToast('Password changed.', 'success'); document.getElementById('profile-current-pw').value = ''; document.getElementById('profile-new-pw').value = ''; document.getElementById('profile-confirm-pw').value = ''; }
    });

    // Delete account with type-to-confirm
    const deleteBtn = document.getElementById('profile-delete-account-btn');
    const cancelBtn = document.getElementById('profile-delete-cancel-btn');
    const confirmWrap = document.getElementById('profile-delete-confirm-wrap');
    let deleteStage = 0;
    deleteBtn?.addEventListener('click', async () => {
        if (deleteStage === 0) {
            deleteStage = 1; if (confirmWrap) confirmWrap.hidden = false; if (cancelBtn) cancelBtn.hidden = false;
            deleteBtn.textContent = 'Confirm deletion'; return;
        }
        const input = document.getElementById('profile-delete-confirm-input')?.value;
        if (input !== 'DELETE') { showToast('Type DELETE to confirm.', 'warning'); return; }
        const err = await deleteMyAccount();
        if (err) showToast(`Delete failed: ${err}`, 'error');
        else showToast('Account deleted.', 'info');
    });
    cancelBtn?.addEventListener('click', () => {
        deleteStage = 0; if (confirmWrap) confirmWrap.hidden = true; if (cancelBtn) cancelBtn.hidden = true;
        if (deleteBtn) deleteBtn.textContent = 'Delete my account';
        const input = document.getElementById('profile-delete-confirm-input'); if (input) input.value = '';
    });
}

async function loadProfileStats() {
    const user = getCurrentUser(); if (!user) return;
    document.getElementById('profile-stat-email').textContent = user.email || '—';
    document.getElementById('profile-stat-since').textContent = new Date(user.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long' });
    const displayName = user.user_metadata?.display_name || '';
    const nameInput = document.getElementById('profile-display-name'); if (nameInput && displayName) nameInput.value = displayName;
    try {
        const stats = await getUserStorageStats(user.id);
        document.getElementById('profile-stat-datasets').textContent = String(stats.datasetCount);
        document.getElementById('profile-stat-storage').textContent = formatByteSize(stats.totalBytes);
    } catch { /* non-fatal */ }
}

// ── Auth Screen ───────────────────────────────────────────────────────────

function showAuth(pane, infoBanner = null) {
    ['signin', 'signup', 'check-email', 'forgot', 'new-password'].forEach(p => {
        const el = document.getElementById(`auth-pane-${p}`);
        if (el) el.classList.toggle('is-active', p === pane);
    });
    const banner = document.getElementById('auth-info-banner');
    if (banner) {
        if (infoBanner) { banner.textContent = infoBanner.text; banner.className = `auth-info-banner ${infoBanner.type || 'info-blue'}`; banner.hidden = false; }
        else banner.hidden = true;
    }
    // Slide overlay
    const container = document.getElementById('auth-container');
    if (container) container.classList.toggle('show-signup', pane === 'signup');

    // Update overlay text
    const title = document.getElementById('auth-overlay-title');
    const sub = document.getElementById('auth-overlay-sub');
    const btn = document.getElementById('auth-overlay-btn');
    if (pane === 'signup') {
        if (title) title.textContent = 'Welcome back'; if (sub) sub.textContent = 'Already have an account?'; if (btn) btn.textContent = 'Sign in';
    } else {
        if (title) title.textContent = 'New here?'; if (sub) sub.textContent = "Don't have an account yet?"; if (btn) btn.textContent = 'Sign up';
    }
}

function setAuthError(id, msg) {
    const el = document.getElementById(id); if (!el) return;
    el.textContent = msg || ''; el.classList.toggle('is-visible', !!msg);
}

function setAuthBtnLoading(id, loading, label) {
    const btn = document.getElementById(id); if (!btn) return;
    btn.disabled = loading; if (label) btn.textContent = loading ? 'Please wait...' : label;
}

// Password show/hide
function initPasswordToggle(inputId, btnId) {
    document.getElementById(btnId)?.addEventListener('click', () => {
        const input = document.getElementById(inputId); if (!input) return;
        const show = input.type === 'password'; input.type = show ? 'text' : 'password';
    });
}

// Cooldown timer helper
let _resendTimer = null;
function startResendCooldown(btnId, labelId, seconds = 60) {
    const btn = document.getElementById(btnId); const lbl = document.getElementById(labelId);
    if (btn) btn.disabled = true; let remaining = seconds;
    if (lbl) lbl.textContent = `Resend available in ${remaining}s`;
    clearInterval(_resendTimer);
    _resendTimer = setInterval(() => {
        remaining--;
        if (remaining <= 0) {
            clearInterval(_resendTimer); if (btn) btn.disabled = false; if (lbl) lbl.textContent = '';
        } else { if (lbl) lbl.textContent = `Resend available in ${remaining}s`; }
    }, 1000);
}

function initAuthModule() {
    // Password toggles
    initPasswordToggle('auth-signin-password', 'auth-signin-pw-toggle');
    initPasswordToggle('auth-signup-password', 'auth-signup-pw-toggle');

    // Password strength
    document.getElementById('auth-signup-password')?.addEventListener('input', () => {
        const pw = document.getElementById('auth-signup-password').value;
        const row = document.getElementById('auth-strength-row');
        const bars = document.getElementById('auth-strength-bars');
        const lbl = document.getElementById('auth-strength-label');
        if (!pw) { if (row) row.hidden = true; return; }
        if (row) row.hidden = false;
        const str = passwordStrength(pw);
        if (bars) bars.className = `auth-strength-bars strength-${str}`;
        if (lbl) lbl.textContent = str.charAt(0).toUpperCase() + str.slice(1);
    });

    // Overlay slide buttons
    document.getElementById('auth-overlay-btn')?.addEventListener('click', () => {
        const container = document.getElementById('auth-container');
        const isSignup = container?.classList.contains('show-signup');
        showAuth(isSignup ? 'signin' : 'signup');
    });

    // Enter to submit
    document.getElementById('auth-signin-password')?.addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('auth-signin-btn')?.click(); });
    document.getElementById('auth-signup-confirm')?.addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('auth-signup-btn')?.click(); });
    document.getElementById('auth-reset-email')?.addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('auth-reset-btn')?.click(); });

    // Sign In
    document.getElementById('auth-signin-btn')?.addEventListener('click', async () => {
        const email = document.getElementById('auth-signin-email').value;
        const password = document.getElementById('auth-signin-password').value;
        setAuthError('auth-signin-error', '');
        document.getElementById('auth-resend-from-signin-btn').hidden = true;
        setAuthBtnLoading('auth-signin-btn', true, 'Sign in');
        const { error, emailNotConfirmed } = await signIn(email, password);
        setAuthBtnLoading('auth-signin-btn', false, 'Sign in');
        if (error) {
            setAuthError('auth-signin-error', error);
            if (emailNotConfirmed) {
                const resendBtn = document.getElementById('auth-resend-from-signin-btn');
                if (resendBtn) {
                    resendBtn.hidden = false;
                    resendBtn.onclick = async () => {
                        const e = await resendConfirmationEmail(email);
                        if (e) showToast(e, 'error'); else { showToast('Confirmation email resent.', 'success'); startResendCooldown('auth-resend-from-signin-btn', '', 60); }
                    };
                }
            }
        }
        // Success: onAuthStateChange fires → app shows
    });

    // Sign Up
    document.getElementById('auth-signup-btn')?.addEventListener('click', async () => {
        const email = document.getElementById('auth-signup-email').value;
        const password = document.getElementById('auth-signup-password').value;
        const confirm = document.getElementById('auth-signup-confirm').value;
        setAuthError('auth-signup-error', '');
        setAuthBtnLoading('auth-signup-btn', true, 'Create account');
        const { needsConfirmation, alreadyExists, error } = await signUp(email, password, confirm);
        setAuthBtnLoading('auth-signup-btn', false, 'Create account');
        if (error && !alreadyExists) { setAuthError('auth-signup-error', error); return; }
        if (alreadyExists) {
            setAuthError('auth-signup-error', 'An account with this email already exists.');
            showAuth('signin', { text: 'An account already exists for this email. Sign in instead.', type: 'info-blue' });
            return;
        }
        if (needsConfirmation) {
            const addrEl = document.getElementById('auth-check-email-addr'); if (addrEl) addrEl.textContent = email;
            showAuth('check-email');
            startResendCooldown('auth-resend-btn', 'auth-resend-cooldown', 60);
        }
    });

    // Resend from check-email pane
    document.getElementById('auth-resend-btn')?.addEventListener('click', async () => {
        const email = document.getElementById('auth-signup-email')?.value;
        const e = await resendConfirmationEmail(email || '');
        if (e) showToast(e, 'error'); else { showToast('Confirmation email resent.', 'success'); startResendCooldown('auth-resend-btn', 'auth-resend-cooldown', 60); }
    });

    // Go to sign in from check-email
    document.getElementById('auth-goto-signin-btn')?.addEventListener('click', () => showAuth('signin'));

    // Forgot password
    document.getElementById('auth-forgot-btn')?.addEventListener('click', () => showAuth('forgot'));
    document.getElementById('auth-back-signin-btn')?.addEventListener('click', () => { showAuth('signin'); setAuthError('auth-reset-error', ''); document.getElementById('auth-reset-sent-msg').hidden = true; });

    document.getElementById('auth-reset-btn')?.addEventListener('click', async () => {
        const email = document.getElementById('auth-reset-email').value;
        const emailErr = validateEmail(email); if (emailErr) { setAuthError('auth-reset-error', emailErr); return; }
        setAuthError('auth-reset-error', '');
        setAuthBtnLoading('auth-reset-btn', true, 'Send reset link');
        await sendPasswordResetEmail(email); // always null — we never leak account existence
        setAuthBtnLoading('auth-reset-btn', false, 'Send reset link');
        const sentMsg = document.getElementById('auth-reset-sent-msg'); if (sentMsg) sentMsg.hidden = false;
    });

    // Set new password (after PASSWORD_RECOVERY event)
    document.getElementById('auth-newpw-btn')?.addEventListener('click', async () => {
        const pw = document.getElementById('auth-newpw-password').value;
        const conf = document.getElementById('auth-newpw-confirm').value;
        setAuthError('auth-newpw-error', '');
        if (pw !== conf) { setAuthError('auth-newpw-error', 'Passwords do not match.'); return; }
        const passErr = validatePassword(pw); if (passErr) { setAuthError('auth-newpw-error', passErr); return; }
        setAuthBtnLoading('auth-newpw-btn', true, 'Set password');
        const err = await updatePassword(pw);
        setAuthBtnLoading('auth-newpw-btn', false, 'Set password');
        if (err) { setAuthError('auth-newpw-error', err); return; }
        showToast('Password updated. You are now signed in.', 'success');
        // onAuthStateChange will fire SIGNED_IN → hide auth screen
    });

    // Topbar avatar menu
    document.getElementById('topbar-avatar-btn')?.addEventListener('click', e => {
        e.stopPropagation();
        const menu = document.getElementById('user-menu-dropdown');
        if (menu) { const isOpen = !menu.hidden; menu.hidden = isOpen; document.getElementById('topbar-avatar-btn')?.setAttribute('aria-expanded', String(!isOpen)); }
    });
    document.addEventListener('click', () => { const menu = document.getElementById('user-menu-dropdown'); if (menu) menu.hidden = true; });
    document.getElementById('user-menu-profile-btn')?.addEventListener('click', () => { router.navigate('profile'); loadProfileStats(); });
    document.getElementById('user-menu-signout-btn')?.addEventListener('click', async () => {
        const err = await signOut();
        if (err) showToast(`Sign out failed: ${err}`, 'error');
    });
}

function refreshTopbarUserInfo() {
    const user = getCurrentUser(); if (!user) return;
    const info = document.getElementById('topbar-user-info'); if (info) info.hidden = false;
    const initials = document.getElementById('topbar-avatar-initials');
    const displayName = user.user_metadata?.display_name || '';
    if (initials) initials.textContent = displayName ? displayName[0].toUpperCase() : (user.email?.[0]?.toUpperCase() || '?');
    document.getElementById('user-menu-email').textContent = user.email || '';
    document.getElementById('user-menu-name').textContent = displayName || user.email || '';
}

// ── Bootstrap ─────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
    initTheme();
    initMobileMenu();

    // Create Supabase client BEFORE router.init() so detectSessionInUrl can process tokens
    getSupabaseClient();

    router = new Router(route => {
        if (route === 'explorer') syncTreeExplorer();
        if (route === 'saved-work') loadSavedWork();
        if (route === 'profile') loadProfileStats();
    });

    initBuilderModule();
    initExplorerModule();
    initIntegrityModule();
    initProofGeneratorModule();
    initProofVerifierModule();
    initBlockUpdaterModule();
    initComplexityModule();
    initExportModule();
    initSavedWorkModule();
    initProfileModule();
    initAuthModule();

    // Auth state listener — fires before initAuth resolves for page-refresh sessions
    onAuthStateChanged((event, user) => {
        if (event === 'PASSWORD_RECOVERY') {
            // Show set-new-password pane, clean URL
            Router.clearAuthCallbackHash();
            document.getElementById('auth-screen').hidden = false;
            document.getElementById('app-shell').hidden = true;
            showAuth('new-password');
            return;
        }
        if (event === 'SIGNED_IN' || (event === 'INITIAL_SESSION' && user)) {
            Router.clearAuthCallbackHash();
            document.getElementById('auth-screen').hidden = true;
            document.getElementById('app-shell').hidden = false;
            refreshTopbarUserInfo();
            loadSavedWork();
        } else if (!user) {
            document.getElementById('auth-screen').hidden = false;
            document.getElementById('app-shell').hidden = true;
            const info = document.getElementById('topbar-user-info'); if (info) info.hidden = true;
        }
        if (event === 'USER_UPDATED') {
            refreshTopbarUserInfo();
            showToast('Profile updated.', 'success');
        }
    });

    // Check for existing session (page refresh)
    const user = await initAuth();
    router.init(); // init AFTER initAuth so auth callback hashes are processed first

    // Check if the confirmed-email redirect happened
    const hash = window.location.hash;
    if (hash.includes('type=signup') || hash.includes('token_hash')) {
        // Supabase processed the token; show signin with confirmation banner
        Router.clearAuthCallbackHash();
        showAuth('signin', { text: 'Email confirmed. Please sign in.', type: 'info-green' });
        document.getElementById('auth-screen').hidden = false;
        document.getElementById('app-shell').hidden = true;
        return;
    }

    if (user) {
        document.getElementById('auth-screen').hidden = true;
        document.getElementById('app-shell').hidden = false;
        refreshTopbarUserInfo();
        syncAllViews();
        loadSavedWork();
    } else {
        document.getElementById('auth-screen').hidden = false;
        document.getElementById('app-shell').hidden = true;
        showAuth('signin');
    }
});
