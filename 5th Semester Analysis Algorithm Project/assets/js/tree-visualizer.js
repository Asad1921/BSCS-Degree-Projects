/**
 * MerkleGuard Interactive SVG Tree Visualizer
 *
 * Renders the actual computed binary Merkle Tree using plain JavaScript + SVG.
 * Supports:
 *   - Zoom in, zoom out, fit to screen, reset view, drag-to-pan, and scrolling
 *   - Differentiated Root, Internal, Promoted (odd), and Leaf nodes
 *   - Truncated hash labels with full hover tooltip & click selection
 *   - Authentication path & sibling highlighting
 *   - Tampered (red) & matched/pruned (green) branch highlighting
 *   - Safe windowing for very large trees (> 128 leaves) so the browser stays responsive
 */

import { truncateHash } from './crypto.js';
import { nodeKey } from './integrity-checker.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v !== null && v !== undefined) {
            el.setAttribute(k, String(v));
        }
    }
    return el;
}

export class MerkleTreeVisualizer {
    /**
     * @param {{
     *   viewportEl: HTMLElement,
     *   tooltipEl: HTMLElement,
     *   onNodeSelect?: (meta: object) => void
     * }} config
     */
    constructor({ viewportEl, tooltipEl, onNodeSelect }) {
        this.viewportEl = viewportEl;
        this.tooltipEl = tooltipEl;
        this.onNodeSelect = typeof onNodeSelect === 'function' ? onNodeSelect : () => {};

        this.tree = null;
        this.highlight = { mode: 'none' };
        this.selectedKey = null;

        this.scale = 1;
        this.panX = 0;
        this.panY = 0;
        this.canvasWidth = 800;
        this.canvasHeight = 500;

        this.svg = null;
        this.transformGroup = null;
        this.isDragging = false;
        this.dragMoved = false;
        this.dragStart = { x: 0, y: 0, panX: 0, panY: 0 };

        this._bindPanEvents();
    }

    _bindPanEvents() {
        this.viewportEl.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || !this.svg) return;
            // Allow clicking node cards without starting a drag unless moved
            this.isDragging = true;
            this.dragMoved = false;
            this.dragStart = {
                x: e.clientX,
                y: e.clientY,
                panX: this.panX,
                panY: this.panY
            };
        });

        window.addEventListener('pointermove', (e) => {
            if (!this.isDragging) return;
            const dx = e.clientX - this.dragStart.x;
            const dy = e.clientY - this.dragStart.y;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                this.dragMoved = true;
                this.panX = this.dragStart.panX + dx;
                this.panY = this.dragStart.panY + dy;
                this._applyTransform();
            }
        });

        window.addEventListener('pointerup', () => {
            this.isDragging = false;
        });

        this.viewportEl.addEventListener(
            'wheel',
            (e) => {
                if (!this.svg) return;
                if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    const factor = e.deltaY < 0 ? 1.12 : 0.89;
                    this.setZoom(this.scale * factor);
                }
            },
            { passive: false }
        );
    }

    _applyTransform() {
        if (!this.transformGroup) return;
        this.transformGroup.setAttribute(
            'transform',
            `translate(${this.panX.toFixed(1)}, ${this.panY.toFixed(1)}) scale(${this.scale.toFixed(3)})`
        );
    }

    zoomIn() {
        this.setZoom(this.scale * 1.2);
    }

    zoomOut() {
        this.setZoom(this.scale / 1.2);
    }

    setZoom(nextScale) {
        this.scale = Math.max(0.2, Math.min(2.8, nextScale));
        this._applyTransform();
    }

    resetView() {
        this.scale = 1;
        this.panX = 24;
        this.panY = 24;
        this._applyTransform();
    }

    fitToScreen() {
        if (!this.svg || !this.viewportEl) return;
        const rect = this.viewportEl.getBoundingClientRect();
        const availW = Math.max(300, rect.width - 40);
        const availH = Math.max(260, rect.height - 40);
        const scaleX = availW / this.canvasWidth;
        const scaleY = availH / this.canvasHeight;
        this.scale = Math.max(0.22, Math.min(1.25, Math.min(scaleX, scaleY)));
        const renderedW = this.canvasWidth * this.scale;
        const renderedH = this.canvasHeight * this.scale;
        this.panX = Math.max(16, (rect.width - renderedW) / 2);
        this.panY = Math.max(16, (rect.height - renderedH) / 2);
        this._applyTransform();
    }

    /**
     * Renders the Merkle tree into the SVG viewport.
     *
     * @param {object|null} tree
     * @param {object} [highlight]
     */
    render(tree, highlight = { mode: 'none' }) {
        this.tree = tree;
        this.highlight = highlight || { mode: 'none' };
        this.viewportEl.innerHTML = '';

        if (!tree || tree.isEmpty) {
            const empty = document.createElement('div');
            empty.className = 'tree-empty-state';
            empty.innerHTML = `
                <div class="empty-icon" aria-hidden="true">🌳</div>
                <h3>No Merkle Tree Built Yet</h3>
                <p>Build a tree from text, a file, or a sample dataset to explore levels, authentication paths, and tampered branches interactively.</p>
            `;
            this.viewportEl.appendChild(empty);
            return;
        }

        // Guard against extreme DOM SVG node counts on huge benchmark trees (> 256 leaves)
        const MAX_RENDERABLE_LEAVES = 128;
        if (tree.blockCount > MAX_RENDERABLE_LEAVES) {
            const notice = document.createElement('div');
            notice.className = 'tree-empty-state';
            const h3 = document.createElement('h3');
            h3.textContent = `Large Tree (${tree.blockCount.toLocaleString()} blocks, ${tree.totalNodes.toLocaleString()} nodes)`;
            const p = document.createElement('p');
            p.textContent =
                `Full SVG node rendering is capped at ${MAX_RENDERABLE_LEAVES} leaf blocks to keep browser layout responsive. ` +
                `All tree computations, proofs, verification, tamper detection, and updates remain 100% active for all ${tree.blockCount.toLocaleString()} blocks. ` +
                `Use a larger block size (e.g., 2048 B or 4096 B) or a <= ${MAX_RENDERABLE_LEAVES}-block dataset for interactive SVG inspection.`;
            notice.appendChild(h3);
            notice.appendChild(p);

            // Render compact level summary bars
            const summaryList = document.createElement('div');
            summaryList.className = 'large-tree-levels';
            for (let lvl = tree.levels.length - 1; lvl >= 0; lvl--) {
                const row = document.createElement('div');
                row.className = 'large-tree-level-pill';
                const label = lvl === tree.levels.length - 1 ? 'Root' : lvl === 0 ? 'Leaves' : `Level ${lvl}`;
                row.textContent = `${label}: ${tree.levels[lvl].length.toLocaleString()} node(s)`;
                summaryList.appendChild(row);
            }
            notice.appendChild(summaryList);
            this.viewportEl.appendChild(notice);
            return;
        }

        // Build lookup sets for highlighting
        const pathSet = new Set();
        const siblingSet = new Set();
        const selectedLeafSet = new Set();
        const tamperedSet = new Set();
        const matchedSet = new Set();

        if (this.highlight.mode === 'proof' && this.highlight.proof) {
            const proof = this.highlight.proof;
            selectedLeafSet.add(nodeKey(0, proof.blockIndex));
            for (const p of proof.pathNodes) {
                pathSet.add(nodeKey(p.level, p.nodeIndex));
                if (p.siblingIndex !== null) {
                    siblingSet.add(nodeKey(p.level, p.siblingIndex));
                }
            }
        } else if (this.highlight.mode === 'tamper' && this.highlight.tamperReport) {
            const rep = this.highlight.tamperReport;
            if (rep.tamperedNodeKeys) {
                rep.tamperedNodeKeys.forEach((k) => tamperedSet.add(k));
            }
            if (rep.matchedNodeKeys) {
                rep.matchedNodeKeys.forEach((k) => matchedSet.add(k));
            }
        } else if (this.highlight.mode === 'update' && this.highlight.updateReport) {
            const upd = this.highlight.updateReport;
            selectedLeafSet.add(nodeKey(0, upd.blockIndex));
            for (const step of upd.updatedPath) {
                pathSet.add(nodeKey(step.level, step.nodeIndex));
                if (step.siblingIndex !== null) {
                    siblingSet.add(nodeKey(step.level, step.siblingIndex));
                }
            }
        }

        // Layout geometry (bottom-up leaf X spacing -> top-down parent X average)
        const nodeW = 148;
        const nodeH = 56;
        const hGap = 24;
        const vGap = 62;
        const leftLabelMargin = 108;
        const padX = 28;
        const padY = 28;

        const numLevels = tree.levels.length;
        const leafCount = tree.blockCount;
        const positions = Array.from({ length: numLevels }, () => []);

        // Assign leaf X coordinates at level 0
        for (let i = 0; i < leafCount; i++) {
            const x = leftLabelMargin + padX + i * (nodeW + hGap) + nodeW / 2;
            const y = padY + (numLevels - 1) * (nodeH + vGap) + nodeH / 2;
            positions[0][i] = { x, y };
        }

        // Compute parent positions bottom-up from children centers
        for (let lvl = 1; lvl < numLevels; lvl++) {
            const y = padY + (numLevels - 1 - lvl) * (nodeH + vGap) + nodeH / 2;
            for (let idx = 0; idx < tree.nodeMeta[lvl].length; idx++) {
                const meta = tree.nodeMeta[lvl][idx];
                const leftPos = positions[lvl - 1][meta.leftChildIndex];
                const rightPos =
                    meta.rightChildIndex !== null ? positions[lvl - 1][meta.rightChildIndex] : null;
                const x = rightPos ? (leftPos.x + rightPos.x) / 2 : leftPos.x;
                positions[lvl][idx] = { x, y };
            }
        }

        this.canvasWidth = leftLabelMargin + padX * 2 + leafCount * nodeW + Math.max(0, leafCount - 1) * hGap;
        this.canvasHeight = padY * 2 + numLevels * nodeH + Math.max(0, numLevels - 1) * vGap;

        const svg = createSvgEl('svg', {
            class: 'merkle-svg',
            width: '100%',
            height: '100%',
            role: 'img',
            'aria-label': `Merkle Tree SVG with ${tree.blockCount} leaf blocks and ${tree.levels.length} levels`
        });

        const rootGroup = createSvgEl('g', { class: 'svg-viewport-group' });
        const edgesLayer = createSvgEl('g', { class: 'svg-edges-layer' });
        const labelsLayer = createSvgEl('g', { class: 'svg-labels-layer' });
        const nodesLayer = createSvgEl('g', { class: 'svg-nodes-layer' });

        // Render level labels on the left
        for (let lvl = 0; lvl < numLevels; lvl++) {
            const y = padY + (numLevels - 1 - lvl) * (nodeH + vGap) + nodeH / 2;
            const levelTitle =
                lvl === numLevels - 1
                    ? 'ROOT'
                    : lvl === 0
                    ? 'LEVEL 0 (LEAVES)'
                    : `LEVEL ${lvl}`;
            const labelEl = createSvgEl('text', {
                x: 16,
                y: y + 4,
                class: 'svg-level-label'
            });
            labelEl.textContent = levelTitle;
            labelsLayer.appendChild(labelEl);
        }

        // Render connecting edges
        for (let lvl = 1; lvl < numLevels; lvl++) {
            for (let idx = 0; idx < tree.nodeMeta[lvl].length; idx++) {
                const meta = tree.nodeMeta[lvl][idx];
                const parentPos = positions[lvl][idx];
                const parentKey = nodeKey(lvl, idx);

                const children = [
                    { childIdx: meta.leftChildIndex, promoted: meta.promoted },
                    ...(meta.rightChildIndex !== null
                        ? [{ childIdx: meta.rightChildIndex, promoted: false }]
                        : [])
                ];

                for (const ch of children) {
                    const childPos = positions[lvl - 1][ch.childIdx];
                    const childKey = nodeKey(lvl - 1, ch.childIdx);

                    const x1 = parentPos.x;
                    const y1 = parentPos.y + nodeH / 2;
                    const x2 = childPos.x;
                    const y2 = childPos.y - nodeH / 2;
                    const midY = (y1 + y2) / 2;

                    const d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;

                    let edgeClass = 'svg-edge';
                    if (ch.promoted) edgeClass += ' edge-promoted';
                    if (tamperedSet.has(parentKey) && tamperedSet.has(childKey)) {
                        edgeClass += ' edge-tampered';
                    } else if (matchedSet.has(parentKey) || matchedSet.has(childKey)) {
                        edgeClass += ' edge-matched';
                    } else if (pathSet.has(parentKey) && (pathSet.has(childKey) || siblingSet.has(childKey))) {
                        edgeClass += pathSet.has(childKey) ? ' edge-auth-path' : ' edge-sibling-link';
                    }

                    const pathEl = createSvgEl('path', { d, class: edgeClass });
                    edgesLayer.appendChild(pathEl);
                }
            }
        }

        // Render nodes
        for (let lvl = 0; lvl < numLevels; lvl++) {
            for (let idx = 0; idx < tree.nodeMeta[lvl].length; idx++) {
                const meta = tree.nodeMeta[lvl][idx];
                const pos = positions[lvl][idx];
                const key = nodeKey(lvl, idx);

                const isRoot = lvl === numLevels - 1;
                const isLeaf = lvl === 0;
                const isPromoted = meta.promoted;

                let nodeClass = 'svg-node';
                if (isRoot) nodeClass += ' node-root';
                else if (isLeaf) nodeClass += ' node-leaf';
                else if (isPromoted) nodeClass += ' node-promoted';
                else nodeClass += ' node-internal';

                if (selectedLeafSet.has(key)) nodeClass += ' state-selected-leaf';
                else if (pathSet.has(key)) nodeClass += ' state-auth-path';
                else if (siblingSet.has(key)) nodeClass += ' state-sibling';

                if (tamperedSet.has(key)) nodeClass += ' state-tampered';
                else if (matchedSet.has(key)) nodeClass += ' state-matched';

                if (this.selectedKey === key) nodeClass += ' state-focused';

                const g = createSvgEl('g', {
                    class: nodeClass,
                    transform: `translate(${pos.x - nodeW / 2}, ${pos.y - nodeH / 2})`,
                    tabindex: '0',
                    role: 'button',
                    'aria-label': `${isRoot ? 'Root' : isLeaf ? `Block ${idx}` : `Node L${lvl}:${idx}`} hash ${meta.hashHex}`
                });

                const rect = createSvgEl('rect', {
                    width: nodeW,
                    height: nodeH,
                    rx: 10,
                    ry: 10,
                    class: 'node-box'
                });
                g.appendChild(rect);

                // Header badge text
                const badgeText = isRoot
                    ? `MERKLE ROOT`
                    : isLeaf
                    ? `BLOCK #${idx} (0x00)`
                    : isPromoted
                    ? `PROMOTED L${lvl}[${idx}]`
                    : `NODE L${lvl}[${idx}] (0x01)`;

                const titleEl = createSvgEl('text', {
                    x: 10,
                    y: 20,
                    class: 'node-title'
                });
                titleEl.textContent = badgeText;
                g.appendChild(titleEl);

                // Hash text
                const hashEl = createSvgEl('text', {
                    x: 10,
                    y: 40,
                    class: 'node-hash'
                });
                hashEl.textContent = truncateHash(meta.hashHex, 8, 6);
                g.appendChild(hashEl);

                // Hover tooltip & click selection
                g.addEventListener('mouseenter', (e) => this._showTooltip(e, meta, isRoot, isLeaf));
                g.addEventListener('mousemove', (e) => this._moveTooltip(e));
                g.addEventListener('mouseleave', () => this._hideTooltip());
                g.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (this.dragMoved) return;
                    this.selectedKey = key;
                    this.render(this.tree, this.highlight);
                    this.onNodeSelect(meta);
                });
                g.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        this.selectedKey = key;
                        this.render(this.tree, this.highlight);
                        this.onNodeSelect(meta);
                    }
                });

                nodesLayer.appendChild(g);
            }
        }

        rootGroup.appendChild(labelsLayer);
        rootGroup.appendChild(edgesLayer);
        rootGroup.appendChild(nodesLayer);
        svg.appendChild(rootGroup);

        this.svg = svg;
        this.transformGroup = rootGroup;
        this.viewportEl.appendChild(svg);

        this.fitToScreen();
    }

    _showTooltip(event, meta, isRoot, isLeaf) {
        if (!this.tooltipEl) return;
        const roleLabel = isRoot
            ? 'Merkle Root'
            : isLeaf
            ? `Leaf Block #${meta.index}`
            : meta.promoted
            ? `Promoted Odd Node (Level ${meta.level}, Index ${meta.index})`
            : `Internal Node (Level ${meta.level}, Index ${meta.index})`;

        this.tooltipEl.innerHTML = '';
        const title = document.createElement('div');
        title.className = 'tooltip-title';
        title.textContent = roleLabel;

        const range = document.createElement('div');
        range.className = 'tooltip-meta';
        range.textContent =
            meta.leafStart === meta.leafEnd
                ? `Covers Block #${meta.leafStart}`
                : `Covers Blocks #${meta.leafStart}..#${meta.leafEnd}`;

        const hash = document.createElement('code');
        hash.className = 'tooltip-hash';
        hash.textContent = meta.hashHex;

        this.tooltipEl.appendChild(title);
        this.tooltipEl.appendChild(range);
        this.tooltipEl.appendChild(hash);
        this.tooltipEl.hidden = false;
        this._moveTooltip(event);
    }

    _moveTooltip(event) {
        if (!this.tooltipEl || this.tooltipEl.hidden) return;
        const rect = this.viewportEl.getBoundingClientRect();
        const x = Math.min(rect.width - 280, Math.max(12, event.clientX - rect.left + 14));
        const y = Math.min(rect.height - 96, Math.max(12, event.clientY - rect.top + 14));
        this.tooltipEl.style.left = `${x}px`;
        this.tooltipEl.style.top = `${y}px`;
    }

    _hideTooltip() {
        if (this.tooltipEl) {
            this.tooltipEl.hidden = true;
        }
    }
}
