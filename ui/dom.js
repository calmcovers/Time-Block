export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Render a responsive SVG donut/pie chart with center label and legend. */
export function renderPieChartCard({ title, slices, unitFormatter = (v) => String(v), centerLabel }) {
  const total = slices.reduce((sum, s) => sum + (s.value || 0), 0);
  const size = 164;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 64;
  const innerRadius = 38;

  let svgContent = '';
  if (total <= 0) {
    svgContent = `
      <circle cx="${cx}" cy="${cy}" r="${radius}" fill="#1e293b" stroke="#334155" stroke-width="2" />
      <circle cx="${cx}" cy="${cy}" r="${innerRadius}" fill="#172033" />
      <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="#94a3b8" font-size="12">No data</text>
    `;
  } else {
    const nonZero = slices.filter((s) => s.value > 0);
    if (nonZero.length === 1) {
      const only = nonZero[0];
      svgContent = `
        <circle cx="${cx}" cy="${cy}" r="${radius}" fill="${only.color}" />
        <circle cx="${cx}" cy="${cy}" r="${innerRadius}" fill="#172033" />
      `;
    } else {
      let angle = -Math.PI / 2;
      for (const s of nonZero) {
        const sliceAngle = (s.value / total) * Math.PI * 2;
        const endAngle = angle + sliceAngle;
        const x1 = cx + radius * Math.cos(angle);
        const y1 = cy + radius * Math.sin(angle);
        const x2 = cx + radius * Math.cos(endAngle);
        const y2 = cy + radius * Math.sin(endAngle);
        const largeArc = sliceAngle > Math.PI ? 1 : 0;
        const pathData = [
          `M ${cx} ${cy}`,
          `L ${x1.toFixed(2)} ${y1.toFixed(2)}`,
          `A ${radius} ${radius} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
          'Z',
        ].join(' ');
        svgContent += `<path d="${pathData}" fill="${s.color}" stroke="#172033" stroke-width="2"><title>${escapeHtml(
          s.label
        )}: ${escapeHtml(unitFormatter(s.value))}</title></path>`;
        angle = endAngle;
      }
      svgContent += `<circle cx="${cx}" cy="${cy}" r="${innerRadius}" fill="#172033" />`;
    }

    svgContent += `
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#f1f5f9" font-size="13" font-weight="700">${escapeHtml(
        centerLabel ?? unitFormatter(total)
      )}</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="#94a3b8" font-size="10">Total</text>
    `;
  }

  const legendRows = slices
    .map((s) => {
      const pct = total > 0 ? Math.round((s.value / total) * 100) : 0;
      return `
        <div class="legend-row">
          <div class="legend-left">
            <span class="legend-dot" style="background:${s.color}"></span>
            <span>${escapeHtml(s.label)}</span>
          </div>
          <span><strong>${escapeHtml(unitFormatter(s.value))}</strong> (${pct}%)</span>
        </div>
      `;
    })
    .join('');

  return `
    <div class="card pie-card">
      <h3>${escapeHtml(title)}</h3>
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(title)}">
        ${svgContent}
      </svg>
      <div class="pie-legend">${legendRows}</div>
    </div>
  `;
}
