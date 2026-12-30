import { formatDuration } from '../src/core/time.js';
import {
  extractSpreadsheetId,
  getEffectiveSheetUrl,
  getMonthlyTabNames,
  getPendingLogsForSheet,
} from '../src/core/sheetsSync.js';
import { escapeHtml, renderPieChartCard } from './dom.js';

export function renderReportsTab(container, { state, months, report, filterPriority, isSyncing, onAction }) {
  const { selectedMonth, rows, kpis, charts } = report;
  const savedSheetLink = getEffectiveSheetUrl(state, selectedMonth);
  const hasBridgeUrl = Boolean((state.settings.appsScriptUrl || '').trim());
  const parsedSheetId = extractSpreadsheetId(savedSheetLink);
  const pendingRows = getPendingLogsForSheet(state, selectedMonth, savedSheetLink);
  const { tasksTabName, slotsTabName, logsTabName, reportTabName } = getMonthlyTabNames(selectedMonth);

  const filteredRows =
    filterPriority && filterPriority !== 'All'
      ? rows.filter((r) => r.priority === filterPriority)
      : rows;

  const varianceSign = kpis.effortVarianceMins > 0 ? '+' : '';
  const monthOptions = months
    .map(
      (m) =>
        `<option value="${escapeHtml(m)}" ${m === selectedMonth ? 'selected' : ''}>${escapeHtml(m)}</option>`
    )
    .join('');

  const tableRowsHtml =
    filteredRows.length === 0
      ? `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:18px;">No logged sessions for ${escapeHtml(
          selectedMonth
        )} yet. Complete or stop a task to record history.</td></tr>`
      : filteredRows
          .map((r) => {
            const delta = (r.dynamicTotalAfterMins || 0) - (r.initialEffortMins || 0);
            const deltaText = delta === 0 ? '0m' : `${delta > 0 ? '+' : ''}${delta}m`;
            const dayAvail = r.dayAvailableMins ?? 0;
            const dayWorked = r.dayWorkedTotalMins ?? r.workedSessionMins;
            return `
              <tr>
                <td>${escapeHtml(r.date)}</td>
                <td><strong>${escapeHtml(r.taskTitle)}</strong></td>
                <td><span class="tag tag-${escapeHtml(r.priority)}">${escapeHtml(r.priority)}</span></td>
                <td>${r.initialEffortMins}m</td>
                <td>${r.workedSessionMins}m</td>
                <td>${r.remainingAfterMins}m</td>
                <td>${r.dynamicTotalAfterMins}m <span class="day-meta">(${deltaText})</span></td>
                <td>${dayWorked}m / ${dayAvail}m</td>
                <td><span class="tag" style="color:${
                  r.outcome === 'Completed' ? '#86efac' : r.outcome === 'Unplanned' ? '#cbd5e1' : '#ddd6fe'
                }">${escapeHtml(r.outcome)}</span></td>
              </tr>
            `;
          })
          .join('');

  container.innerHTML = `
    <div class="reports-header">
      <div>
        <h2 style="margin:0;font-size:1.1rem;">Month-End Reports &amp; History Table</h2>
        <div class="day-meta">Clean append-only session logs with daily availability tracking</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <select id="report-month-select" class="select-input" style="width:auto;">
          ${monthOptions}
        </select>
        <select id="report-priority-filter" class="select-input" style="width:auto;">
          <option value="All" ${filterPriority === 'All' ? 'selected' : ''}>All Priorities</option>
          <option value="High" ${filterPriority === 'High' ? 'selected' : ''}>High</option>
          <option value="Medium" ${filterPriority === 'Medium' ? 'selected' : ''}>Medium</option>
          <option value="Low" ${filterPriority === 'Low' ? 'selected' : ''}>Low</option>
          <option value="Unplanned" ${filterPriority === 'Unplanned' ? 'selected' : ''}>Unplanned</option>
        </select>
        <button id="export-csv-btn" class="btn btn-secondary btn-sm" type="button">Export CSV</button>
      </div>
    </div>

    <div class="card sync-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div>
          <strong>Two-Way Google Sheet Sync (${escapeHtml(selectedMonth)})</strong>
          <span class="day-meta" style="margin-left:8px;">
            ${
              !parsedSheetId
                ? `Paste one Google Sheet link — manages ${escapeHtml(tasksTabName)}, ${escapeHtml(
                    slotsTabName
                  )}, ${escapeHtml(logsTabName)}, & ${escapeHtml(reportTabName)}`
                : pendingRows.length === 0
                ? `All ${escapeHtml(selectedMonth)} logs synced · Schema-validated pull ready`
                : `${pendingRows.length} log(s) pending push -> ${escapeHtml(logsTabName)}`
            }
          </span>
        </div>
        ${
          !hasBridgeUrl
            ? `<button id="open-bridge-settings-btn" class="btn btn-secondary btn-sm" type="button">Set Apps Script URL in Settings</button>`
            : `<span class="tag" style="color:#86efac;">Apps Script Configured</span>`
        }
      </div>
      <form id="monthly-sheet-form" style="display:flex;gap:8px;flex-wrap:wrap;">
        <input
          id="monthly-sheet-link-input"
          class="text-input"
          style="flex:1;min-width:220px;"
          type="url"
          placeholder="Paste your Google Sheet link (${escapeHtml(tasksTabName)}, ${escapeHtml(
            slotsTabName
          )}, ${escapeHtml(logsTabName)})"
          value="${escapeHtml(savedSheetLink)}"
        />
        <button class="btn btn-secondary btn-sm" type="submit">Save Link</button>
        <button
          id="sync-sheet-btn"
          class="btn btn-primary btn-sm"
          type="button"
          ${isSyncing ? 'disabled' : ''}
        >
          ${isSyncing ? 'Syncing...' : 'Push All to Sheet'}
        </button>
        <button
          id="pull-sheet-btn"
          class="btn btn-success btn-sm"
          type="button"
          ${isSyncing ? 'disabled' : ''}
        >
          ${isSyncing ? 'Loading...' : 'Load from Sheet'}
        </button>
      </form>
      <div class="day-meta" style="margin-top:6px;">
        Load from Sheet strictly validates column headers (${escapeHtml(tasksTabName)} &amp; ${escapeHtml(
          slotsTabName
        )}) before repopulating the app.
      </div>
    </div>

    <div class="summary-strip">
      <div class="stat-card">
        <div class="stat-label">Total Worked (${escapeHtml(selectedMonth)})</div>
        <div class="stat-value">${formatDuration(kpis.totalWorkedMins)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Completed Sessions</div>
        <div class="stat-value" style="color:#86efac">${kpis.completedCount}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Stopped / Carry-over</div>
        <div class="stat-value" style="color:#ddd6fe">${kpis.stoppedCount}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Dynamic vs Initial Delta</div>
        <div class="stat-value" style="color:${kpis.effortVarianceMins > 0 ? '#fde68a' : '#86efac'}">
          ${varianceSign}${kpis.effortVarianceMins}m
        </div>
      </div>
    </div>

    <div class="charts-grid">
      ${renderPieChartCard({
        title: 'Worked Effort by Priority',
        slices: charts.priorityPie,
        unitFormatter: formatDuration,
      })}
      ${renderPieChartCard({
        title: 'Session Outcomes (Completed vs Stopped)',
        slices: charts.outcomePie,
        unitFormatter: (v) => `${v}x`,
      })}
      ${renderPieChartCard({
        title: 'Time Utilization (Month + Coming Week)',
        slices: charts.utilizationPie,
        unitFormatter: formatDuration,
      })}
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:6px;">
        <strong>Session History Table (${filteredRows.length} rows)</strong>
        <span class="day-meta">Day Logged / Avail = total worked on that date vs preset daily availability</span>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Task</th>
              <th>Priority</th>
              <th>Initial</th>
              <th>Worked</th>
              <th>Remaining</th>
              <th>Dynamic Total</th>
              <th>Day Logged / Avail</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>${tableRowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector('#report-month-select')?.addEventListener('change', (e) => {
    onAction('change-month', { month: e.target.value });
  });
  container.querySelector('#report-priority-filter')?.addEventListener('change', (e) => {
    onAction('change-priority', { priority: e.target.value });
  });
  container.querySelector('#export-csv-btn')?.addEventListener('click', () => {
    onAction('export-csv');
  });
  container.querySelector('#open-bridge-settings-btn')?.addEventListener('click', () => {
    onAction('open-settings');
  });
  container.querySelector('#monthly-sheet-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const link = container.querySelector('#monthly-sheet-link-input')?.value || '';
    onAction('save-sheet-link', { month: selectedMonth, sheetUrl: link });
  });
  container.querySelector('#sync-sheet-btn')?.addEventListener('click', () => {
    const link = container.querySelector('#monthly-sheet-link-input')?.value || '';
    onAction('sync-sheet', { month: selectedMonth, sheetUrl: link });
  });
  container.querySelector('#pull-sheet-btn')?.addEventListener('click', () => {
    const link = container.querySelector('#monthly-sheet-link-input')?.value || '';
    onAction('pull-sheet', { month: selectedMonth, sheetUrl: link });
  });
}
