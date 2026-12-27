/**
 * MerkleGuard Block-Level Character / Byte Diff
 *
 * Implements a brute-force O(block_size) linear scan to find the exact bytes
 * that differ between an original block and a current block.
 *
 * For text blocks (UTF-8 decodable): decodes to strings and reports character
 * offsets with the differing characters highlighted.
 *
 * For binary blocks (PDF, DOCX, images, etc.): reports the byte offset range
 * and a hex view of the differing bytes.
 *
 * This is the simplest possible diff — not a Myers LCS diff.  It answers:
 *   "Which positions changed?" by comparing character-by-character (or byte-by-byte).
 * That is an O(max(|a|, |b|)) scan, illustrating why block-level brute force
 * is expensive compared with the O(1) leaf-hash comparison the Merkle tree uses.
 */

/**
 * Attempts to decode a Uint8Array to a UTF-8 string.
 * Returns null if the bytes contain non-UTF-8 sequences.
 *
 * @param {Uint8Array} bytes
 * @returns {string | null}
 */
function tryDecodeUtf8(bytes) {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return null;
    }
}

/**
 * Formats a byte slice as a compact hex string with spaces every byte.
 *
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} end  (exclusive)
 * @returns {string}
 */
function hexSlice(bytes, start, end) {
    const slice = bytes.subarray(start, end);
    return Array.from(slice, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

/**
 * Collapses a sorted list of changed indices into contiguous ranges.
 * e.g. [1,2,3,7,8] -> [{start:1,end:3},{start:7,end:8}]
 *
 * @param {number[]} indices
 * @returns {Array<{start: number, end: number}>}
 */
function toRanges(indices) {
    if (indices.length === 0) return [];
    const ranges = [];
    let rangeStart = indices[0];
    let prev = indices[0];
    for (let i = 1; i < indices.length; i++) {
        if (indices[i] !== prev + 1) {
            ranges.push({ start: rangeStart, end: prev });
            rangeStart = indices[i];
        }
        prev = indices[i];
    }
    ranges.push({ start: rangeStart, end: prev });
    return ranges;
}

/**
 * Computes the character / byte diff between two blocks.
 *
 * @param {Uint8Array} originalBytes
 * @param {Uint8Array} currentBytes
 * @returns {{
 *   isBinary: boolean,
 *   changedCount: number,
 *   scanLength: number,
 *
 *   // TEXT mode (isBinary = false)
 *   originalText?: string,
 *   currentText?: string,
 *   segments?: Array<{
 *     type: 'same' | 'changed' | 'added' | 'removed',
 *     originalChars: string,
 *     currentChars: string,
 *     offset: number
 *   }>,
 *
 *   // BINARY mode (isBinary = true)
 *   changedRanges?: Array<{start: number, end: number}>,
 *   hexSnippets?: Array<{
 *     offsetRange: string,
 *     originalHex: string,
 *     currentHex: string
 *   }>
 * }}
 */
export function computeBlockDiff(originalBytes, currentBytes) {
    const origText = tryDecodeUtf8(originalBytes);
    const curText  = tryDecodeUtf8(currentBytes);

    // ── TEXT MODE ──────────────────────────────────────────────────────────
    if (origText !== null && curText !== null) {
        const origChars = [...origText];   // Unicode code-point aware
        const curChars  = [...curText];
        const scanLen   = Math.max(origChars.length, curChars.length);
        let changedCount = 0;

        // Collect change indices in the LONGER sequence, then map to segments
        const segments = [];
        let i = 0;
        const pushSegment = (type, o, c, offset) => {
            if (segments.length > 0 && segments[segments.length - 1].type === type) {
                segments[segments.length - 1].originalChars += o;
                segments[segments.length - 1].currentChars  += c;
            } else {
                segments.push({ type, originalChars: o, currentChars: c, offset });
            }
        };

        while (i < origChars.length || i < curChars.length) {
            const oc = i < origChars.length ? origChars[i] : '';
            const cc = i < curChars.length  ? curChars[i]  : '';
            if (oc === cc) {
                pushSegment('same', oc, cc, i);
            } else if (oc === '') {
                changedCount++;
                pushSegment('added', '', cc, i);
            } else if (cc === '') {
                changedCount++;
                pushSegment('removed', oc, '', i);
            } else {
                changedCount++;
                pushSegment('changed', oc, cc, i);
            }
            i++;
        }

        return {
            isBinary: false,
            changedCount,
            scanLength: scanLen,
            originalText: origText,
            currentText: curText,
            segments
        };
    }

    // ── BINARY MODE ────────────────────────────────────────────────────────
    const scanLen = Math.max(originalBytes.byteLength, currentBytes.byteLength);
    const changedIndices = [];

    for (let j = 0; j < scanLen; j++) {
        const ob = j < originalBytes.byteLength ? originalBytes[j] : -1;
        const cb = j < currentBytes.byteLength  ? currentBytes[j]  : -1;
        if (ob !== cb) changedIndices.push(j);
    }

    const changedRanges = toRanges(changedIndices);

    // Show up to 8 hex snippets (each padded ±2 bytes for context)
    const hexSnippets = changedRanges.slice(0, 8).map(({ start, end }) => {
        const ctx = 2;
        const s = Math.max(0, start - ctx);
        const e = Math.min(scanLen, end + ctx + 1);
        return {
            offsetRange: `0x${start.toString(16).toUpperCase()}–0x${end.toString(16).toUpperCase()}`,
            originalHex: hexSlice(originalBytes, s, Math.min(e, originalBytes.byteLength)),
            currentHex:  hexSlice(currentBytes,  s, Math.min(e, currentBytes.byteLength))
        };
    });

    return {
        isBinary: true,
        changedCount: changedIndices.length,
        scanLength: scanLen,
        changedRanges,
        hexSnippets
    };
}

/**
 * Renders a diff result into an existing container DOM element.
 * Clears the container first.
 *
 * @param {HTMLElement} container
 * @param {ReturnType<typeof computeBlockDiff>} diff
 * @param {number} blockIndex
 */
export function renderBlockDiff(container, diff, blockIndex) {
    container.innerHTML = '';

    const header = document.createElement('p');
    header.className = 'diff-header';
    header.textContent = `Block #${blockIndex} — ${diff.changedCount} changed position(s) over ${diff.scanLength} scanned`;
    container.appendChild(header);

    if (diff.isBinary) {
        const note = document.createElement('p');
        note.className = 'diff-binary-note';
        note.textContent = 'Binary file detected (not valid UTF-8). Showing byte offsets and hex views of changed regions.';
        container.appendChild(note);

        if (diff.hexSnippets.length === 0) {
            const p = document.createElement('p');
            p.className = 'diff-none';
            p.textContent = 'No differing bytes found.';
            container.appendChild(p);
            return;
        }

        const tbl = document.createElement('table');
        tbl.className = 'data-table';
        tbl.innerHTML = `
            <thead><tr>
                <th>Byte Offset Range</th>
                <th>Original Hex (±2 B context)</th>
                <th>Current Hex (±2 B context)</th>
            </tr></thead>`;
        const tbody = document.createElement('tbody');
        for (const s of diff.hexSnippets) {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="mono">${s.offsetRange}</td>
                <td class="mono diff-removed">${s.originalHex || '—'}</td>
                <td class="mono diff-added">${s.currentHex || '—'}</td>`;
            tbody.appendChild(tr);
        }
        if (diff.changedRanges.length > 8) {
            const tr = document.createElement('tr');
            tr.innerHTML = `<td colspan="3" class="table-empty">… and ${diff.changedRanges.length - 8} more range(s)</td>`;
            tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        container.appendChild(tbl);
        return;
    }

    // ── TEXT: build two-panel view ─────────────────────────────────────────
    const wrap = document.createElement('div');
    wrap.className = 'diff-panels';

    const origPanel = document.createElement('div');
    origPanel.className = 'diff-panel diff-panel-orig';
    const origLabel = document.createElement('div');
    origLabel.className = 'diff-panel-label';
    origLabel.textContent = 'Original';
    origPanel.appendChild(origLabel);

    const curPanel = document.createElement('div');
    curPanel.className = 'diff-panel diff-panel-cur';
    const curLabel = document.createElement('div');
    curLabel.className = 'diff-panel-label';
    curLabel.textContent = 'Current';
    curPanel.appendChild(curLabel);

    const origPre = document.createElement('pre');
    origPre.className = 'diff-pre';
    const curPre = document.createElement('pre');
    curPre.className = 'diff-pre';

    for (const seg of diff.segments) {
        if (seg.type === 'same') {
            origPre.appendChild(document.createTextNode(seg.originalChars));
            curPre.appendChild(document.createTextNode(seg.currentChars));
        } else if (seg.type === 'changed') {
            const os = document.createElement('mark');
            os.className = 'diff-mark-removed';
            os.textContent = seg.originalChars;
            origPre.appendChild(os);

            const cs = document.createElement('mark');
            cs.className = 'diff-mark-added';
            cs.textContent = seg.currentChars;
            curPre.appendChild(cs);
        } else if (seg.type === 'removed') {
            const os = document.createElement('mark');
            os.className = 'diff-mark-removed';
            os.textContent = seg.originalChars;
            origPre.appendChild(os);
            // current side: nothing at this position
        } else if (seg.type === 'added') {
            // original side: nothing at this position
            const cs = document.createElement('mark');
            cs.className = 'diff-mark-added';
            cs.textContent = seg.currentChars;
            curPre.appendChild(cs);
        }
    }

    origPanel.appendChild(origPre);
    curPanel.appendChild(curPre);
    wrap.appendChild(origPanel);
    wrap.appendChild(curPanel);
    container.appendChild(wrap);
}
