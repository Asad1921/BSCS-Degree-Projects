/**
 * MerkleGuard UI Utilities & Chart Rendering
 *
 * Provides safe DOM element helpers, toast notifications, accessible
 * confirmation dialogs, clipboard copy helpers, and SVG charts for the
 * Benchmark Laboratory and Complexity Analyzer.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Shows a non-blocking toast notification.
 *
 * @param {string} message
 * @param {'info'|'success'|'warning'|'error'} [type='info']
 * @param {number} [durationMs=3800]
 */
export function showToast(message, type = 'info', durationMs = 3800) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', 'status');

    const iconMap = {
        info: 'ℹ️',
        success: '✅',
        warning: '⚠️',
        error: '❌'
    };

    const iconSpan = document.createElement('span');
    iconSpan.className = 'toast-icon';
    iconSpan.textContent = iconMap[type] || 'ℹ️';

    const textSpan = document.createElement('span');
    textSpan.className = 'toast-text';
    textSpan.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => toast.remove());

    toast.appendChild(iconSpan);
    toast.appendChild(textSpan);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    if (durationMs > 0) {
        setTimeout(() => {
            toast.classList.add('toast-leaving');
            setTimeout(() => toast.remove(), 220);
        }, durationMs);
    }
}

/**
 * Displays an accessible confirmation modal for destructive actions (e.g. Clear All).
 *
 * @param {{ title: string, message: string, confirmText?: string }} opts
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ title, message, confirmText = 'Confirm' }) {
    const modal = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-message');
    const okBtn = document.getElementById('confirm-modal-ok');
    const cancelBtn = document.getElementById('confirm-modal-cancel');

    if (!modal || !titleEl || !msgEl || !okBtn || !cancelBtn) {
        return Promise.resolve(true);
    }

    titleEl.textContent = title;
    msgEl.textContent = message;
    okBtn.textContent = confirmText;
    modal.hidden = false;

    return new Promise((resolve) => {
        function cleanup(result) {
            modal.hidden = true;
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            modal.removeEventListener('click', onBackdrop);
            window.removeEventListener('keydown', onKey);
            resolve(result);
        }
        function onOk() {
            cleanup(true);
        }
        function onCancel() {
            cleanup(false);
        }
        function onBackdrop(e) {
            if (e.target === modal) cleanup(false);
        }
        function onKey(e) {
            if (e.key === 'Escape') cleanup(false);
        }

        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
        modal.addEventListener('click', onBackdrop);
        window.addEventListener('keydown', onKey);
        okBtn.focus();
    });
}

/**
 * Copies text to clipboard and triggers a toast confirmation.
 *
 * @param {string} text
 * @param {string} [label='Value']
 */
export async function copyToClipboard(text, label = 'Value') {
    if (!text) {
        showToast(`Nothing to copy for ${label}.`, 'warning');
        return;
    }
    try {
        await navigator.clipboard.writeText(text);
        showToast(`${label} copied to clipboard.`, 'success');
    } catch {
        // Fallback textarea copy for restricted contexts
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(`${label} copied to clipboard.`, 'success');
    }
}

/**
 * Safely creates a table cell with textContent (prevents HTML injection).
 */
export function createCell(text, className = '') {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = text;
    return td;
}

/**
 * Renders a crisp multi-series SVG line chart comparing empirical timings
 * across block counts (e.g. Build Time vs Logarithmic Operations).
 *
 * @param {HTMLElement} container
 * @param {Array<object>} rows Benchmark rows
 * @param {'build-vs-theory' | 'log-ops'} mode
 */
export function renderBenchmarkSvgChart(container, rows, mode = 'build-vs-theory') {
    container.innerHTML = '';
    if (!rows || rows.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'chart-empty';
        empty.textContent = 'Run the benchmark suite to plot experimental execution curves.';
        container.appendChild(empty);
        return;
    }

    const width = 620;
    const height = 270;
    const pad = { top: 24, right: 24, bottom: 44, left: 58 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('class', 'benchmark-svg-chart');

    const xVals = rows.map((r) => r.blockCount);
    const maxX = Math.max(...xVals, 1);

    let series = [];
    if (mode === 'build-vs-theory') {
        const buildY = rows.map((r) => r.build.avg);
        // Scale theoretical O(n) line through first and last anchor or mean ratio
        const ratios = rows.map((r) => r.build.avg / r.blockCount);
        const avgSlope = ratios.reduce((a, b) => a + b, 0) / ratios.length;
        const theoryY = rows.map((r) => avgSlope * r.blockCount);

        series = [
            { name: 'Measured Build Avg (ms)', color: '#2563EB', values: buildY, dashed: false },
            { name: 'Theoretical Θ(n) Reference', color: '#06B6D4', values: theoryY, dashed: true }
        ];
    } else {
        series = [
            { name: 'Proof Gen (ms)', color: '#06B6D4', values: rows.map((r) => r.proofGen.avg), dashed: false },
            { name: 'Proof Verify (ms)', color: '#16A34A', values: rows.map((r) => r.proofVerify.avg), dashed: false },
            { name: 'Single-Block Update (ms)', color: '#2563EB', values: rows.map((r) => r.update.avg), dashed: false },
            { name: 'Tamper Detect 1-block (ms)', color: '#F59E0B', values: rows.map((r) => r.tamper.avg), dashed: false }
        ];
    }

    const allY = series.flatMap((s) => s.values);
    const maxY = Math.max(...allY, 0.001) * 1.15;

    const mapX = (n) => {
        if (rows.length === 1) return pad.left + plotW / 2;
        const minX = Math.min(...xVals);
        const span = Math.max(1, maxX - minX);
        return pad.left + ((n - minX) / span) * plotW;
    };
    const mapY = (val) => pad.top + plotH - (val / maxY) * plotH;

    // Horizontal grid lines & Y ticks
    for (let i = 0; i <= 4; i++) {
        const yVal = (maxY / 4) * i;
        const yPos = mapY(yVal);
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', String(pad.left));
        line.setAttribute('y1', yPos.toFixed(1));
        line.setAttribute('x2', String(pad.left + plotW));
        line.setAttribute('y2', yPos.toFixed(1));
        line.setAttribute('class', 'chart-grid-line');
        svg.appendChild(line);

        const lbl = document.createElementNS(SVG_NS, 'text');
        lbl.setAttribute('x', String(pad.left - 8));
        lbl.setAttribute('y', (yPos + 4).toFixed(1));
        lbl.setAttribute('text-anchor', 'end');
        lbl.setAttribute('class', 'chart-axis-text');
        lbl.textContent = yVal >= 10 ? yVal.toFixed(1) : yVal.toFixed(2);
        svg.appendChild(lbl);
    }

    // X ticks
    for (const r of rows) {
        const xPos = mapX(r.blockCount);
        const lbl = document.createElementNS(SVG_NS, 'text');
        lbl.setAttribute('x', xPos.toFixed(1));
        lbl.setAttribute('y', String(pad.top + plotH + 18));
        lbl.setAttribute('text-anchor', 'middle');
        lbl.setAttribute('class', 'chart-axis-text');
        lbl.textContent = r.blockCount.toLocaleString();
        svg.appendChild(lbl);
    }

    // Axis title
    const xTitle = document.createElementNS(SVG_NS, 'text');
    xTitle.setAttribute('x', String(pad.left + plotW / 2));
    xTitle.setAttribute('y', String(height - 6));
    xTitle.setAttribute('text-anchor', 'middle');
    xTitle.setAttribute('class', 'chart-axis-title');
    xTitle.textContent = 'Number of Data Blocks (n)';
    svg.appendChild(xTitle);

    const yTitle = document.createElementNS(SVG_NS, 'text');
    yTitle.setAttribute('x', '14');
    yTitle.setAttribute('y', String(pad.top + plotH / 2));
    yTitle.setAttribute('text-anchor', 'middle');
    yTitle.setAttribute('transform', `rotate(-90 14 ${pad.top + plotH / 2})`);
    yTitle.setAttribute('class', 'chart-axis-title');
    yTitle.textContent = 'Time (ms)';
    svg.appendChild(yTitle);

    // Plot series
    for (const s of series) {
        const pts = rows.map((r, idx) => `${mapX(r.blockCount).toFixed(1)},${mapY(s.values[idx]).toFixed(1)}`);
        const poly = document.createElementNS(SVG_NS, 'polyline');
        poly.setAttribute('fill', 'none');
        poly.setAttribute('stroke', s.color);
        poly.setAttribute('stroke-width', '2.4');
        if (s.dashed) poly.setAttribute('stroke-dasharray', '6 4');
        poly.setAttribute('points', pts.join(' '));
        svg.appendChild(poly);

        if (!s.dashed) {
            rows.forEach((r, idx) => {
                const cx = mapX(r.blockCount);
                const cy = mapY(s.values[idx]);
                const circle = document.createElementNS(SVG_NS, 'circle');
                circle.setAttribute('cx', cx.toFixed(1));
                circle.setAttribute('cy', cy.toFixed(1));
                circle.setAttribute('r', '4');
                circle.setAttribute('fill', s.color);
                svg.appendChild(circle);
            });
        }
    }

    container.appendChild(svg);

    // Legend
    const legend = document.createElement('div');
    legend.className = 'chart-legend';
    for (const s of series) {
        const item = document.createElement('span');
        item.className = 'chart-legend-item';
        const swatch = document.createElement('span');
        swatch.className = 'chart-legend-swatch';
        swatch.style.backgroundColor = s.color;
        if (s.dashed) swatch.classList.add('swatch-dashed');
        const txt = document.createElement('span');
        txt.textContent = s.name;
        item.appendChild(swatch);
        item.appendChild(txt);
        legend.appendChild(item);
    }
    container.appendChild(legend);
}
