import { minsToTimeStr, parseLocalDate, timeStrToMins } from './time.js';

/**
 * Google Sheets two-way sync helpers (Option A: Apps Script Web App bridge).
 * - One master Google Sheet URL stores:
 *   1. `Tasks_Master` (clean, pivot-ready active & completed tasks)
 *   2. `Weekly_Slots` (readable weekly availability windows)
 *   3. `<YYYY-MM>_Logs` (append-only session history per month)
 *   4. `<YYYY-MM>_Report` (monthly KPIs, breakdowns, and native pie charts)
 * - Pulling from the sheet enforces strict header and row validation so corrupted
 *   or unrelated sheets never overwrite app state.
 */

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const VALID_PRIORITIES = new Set(['High', 'Medium', 'Low']);
const VALID_LOG_PRIORITIES = new Set(['High', 'Medium', 'Low', 'Unplanned']);
const VALID_STATUSES = new Set(['Pending', 'In Progress', 'Completed']);
const VALID_OUTCOMES = new Set(['Completed', 'Stopped', 'Unplanned']);

export const TASKS_MASTER_HEADERS = [
  'Task ID',
  'Task Title',
  'Priority',
  'Status',
  'Allotted?',
  'Initial Effort (mins)',
  'Worked Effort (mins)',
  'Remaining Effort (mins)',
  'Dynamic Total (mins)',
  'Overrun Delta (mins)',
  'Created Date',
  'Updated At',
  'Completed Date',
];

export const WEEKLY_SLOTS_HEADERS = [
  'Slot ID',
  'Date (YYYY-MM-DD)',
  'Day',
  'Start Time (HH:MM)',
  'End Time (HH:MM)',
  'Duration (mins)',
  'Slot Label',
];

export const WORK_LOGS_HEADERS = [
  'Log ID',
  'Date',
  'Month',
  'Task',
  'Priority',
  'Initial Estimate (mins)',
  'Remaining Before (mins)',
  'Worked This Session (mins)',
  'Remaining After (mins)',
  'Dynamic Total (mins)',
  'Daily Availability (mins)',
  'Day Worked Total (mins)',
  'Outcome',
  'Logged At',
];

/** Extract a Google Spreadsheet ID from a full URL or raw ID string. */
export function extractSpreadsheetId(urlOrId) {
  if (!urlOrId || typeof urlOrId !== 'string') return null;
  const trimmed = urlOrId.trim();
  if (!trimmed) return null;

  const urlMatch = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(trimmed);
  if (urlMatch) return urlMatch[1];

  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

/** Resolve the effective Google Sheet URL (`masterSheetUrl` takes precedence over legacy per-month links). */
export function getEffectiveSheetUrl(state, selectedMonth) {
  const master = (state.settings?.masterSheetUrl || '').trim();
  if (master) return master;
  return (state.settings?.monthlySheetLinks?.[selectedMonth] || '').trim();
}

/** Build the worksheet tab names for `selectedMonth` inside the spreadsheet. */
export function getMonthlyTabNames(selectedMonth) {
  return {
    tasksTabName: 'Tasks_Master',
    slotsTabName: 'Weekly_Slots',
    logsTabName: `${selectedMonth}_Logs`,
    reportTabName: `${selectedMonth}_Report`,
  };
}

function getSyncBucketKey(sheetId, selectedMonth) {
  return `${sheetId}:${selectedMonth}`;
}

/** Return pending (unsynced) workLog rows for `selectedMonth` and `sheetUrl`. */
export function getPendingLogsForSheet(state, selectedMonth, sheetUrl) {
  const sheetId = extractSpreadsheetId(sheetUrl);
  const monthRows = state.workLogs.filter((r) => r.month === selectedMonth);
  if (!sheetId) return monthRows;

  const bucketKey = getSyncBucketKey(sheetId, selectedMonth);
  const alreadySynced = new Set(
    state.syncedLogIdsBySheet?.[bucketKey] || state.syncedLogIdsBySheet?.[sheetId] || []
  );
  return monthRows.filter((r) => !alreadySynced.has(r.logId));
}

function formatTasksMasterRows(tasks, nowIso) {
  return tasks.map((t) => [
    t.id,
    t.title,
    t.priority,
    t.status,
    t.allotted === false ? 'No' : 'Yes',
    t.initialEffortMins,
    t.workedEffortMins,
    t.remainingEffortMins,
    t.dynamicTotalEffortMins,
    t.dynamicTotalEffortMins - t.initialEffortMins,
    (t.createdAt || nowIso).slice(0, 10),
    nowIso,
    t.completedAt ? t.completedAt.slice(0, 10) : '',
  ]);
}

function formatWeeklySlotsRows(slots) {
  return [...slots]
    .sort((a, b) => a.date.localeCompare(b.date) || a.startMins - b.startMins)
    .map((s) => {
      const dt = parseLocalDate(s.date);
      const dayName = DAY_NAMES[dt.getDay()] || '';
      return [
        s.id,
        s.date,
        dayName,
        minsToTimeStr(s.startMins),
        minsToTimeStr(s.endMins),
        Math.max(0, s.endMins - s.startMins),
        s.label || '',
      ];
    });
}

/** Build the structured JSON payload sent to the user's Apps Script Web App (`action: 'push'`). */
export function buildSheetSyncPayload({ state, report, selectedMonth, sheetUrl }) {
  const sheetId = extractSpreadsheetId(sheetUrl);
  if (!sheetId) {
    throw new Error('Invalid Google Sheet link. Paste the full spreadsheet URL.');
  }

  const nowIso = new Date().toISOString();
  const pendingRows = getPendingLogsForSheet(state, selectedMonth, sheetUrl);
  const { tasksTabName, slotsTabName, logsTabName, reportTabName } = getMonthlyTabNames(selectedMonth);

  return {
    sheetId,
    payload: {
      action: 'push',
      token: state.settings.appsScriptToken || '',
      sheetId,
      sheetUrl: sheetUrl.trim(),
      month: selectedMonth,
      tasksTabName,
      slotsTabName,
      logsTabName,
      reportTabName,
      tasksMaster: {
        headers: TASKS_MASTER_HEADERS,
        rows: formatTasksMasterRows(state.tasks, nowIso),
      },
      weeklySlots: {
        headers: WEEKLY_SLOTS_HEADERS,
        rows: formatWeeklySlotsRows(state.slots),
      },
      logsToAppend: pendingRows.map((r) => ({
        logId: r.logId,
        date: r.date,
        month: r.month,
        taskTitle: r.taskTitle,
        priority: r.priority,
        initialEffortMins: r.initialEffortMins,
        remainingBeforeMins: r.remainingBeforeMins,
        workedSessionMins: r.workedSessionMins,
        remainingAfterMins: r.remainingAfterMins,
        dynamicTotalAfterMins: r.dynamicTotalAfterMins,
        dayAvailableMins: r.dayAvailableMins ?? 0,
        dayWorkedTotalMins: r.dayWorkedTotalMins ?? r.workedSessionMins,
        outcome: r.outcome,
        loggedAt: r.loggedAt,
      })),
      monthlyReport: {
        month: selectedMonth,
        kpis: report.kpis,
        priorityBreakdown: report.charts.priorityPie.map((s) => ({
          label: s.label,
          minutes: s.value,
        })),
        outcomeBreakdown: report.charts.outcomePie.map((s) => ({
          label: s.label,
          count: s.value,
        })),
        utilizationBreakdown: report.charts.utilizationPie.map((s) => ({
          label: s.label,
          minutes: s.value,
        })),
        generatedAt: nowIso,
      },
    },
  };
}

function buildHeaderIndexMap(headers, requiredHeaders, tabName) {
  if (!Array.isArray(headers) || headers.length === 0) {
    throw new Error(`Missing or uninitialized "${tabName}" tab. Push data to this sheet first.`);
  }
  const map = new Map();
  headers.forEach((h, idx) => {
    map.set(String(h || '').trim(), idx);
  });
  for (const req of requiredHeaders) {
    if (!map.has(req)) {
      throw new Error(
        `Invalid sheet standard in "${tabName}": missing required column "${req}".`
      );
    }
  }
  return map;
}

function parseNonNegInt(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

function parseBooleanAllotted(val) {
  if (typeof val === 'boolean') return val;
  const norm = String(val || '').trim().toLowerCase();
  if (norm === 'yes' || norm === 'true' || norm === '1') return true;
  if (norm === 'no' || norm === 'false' || norm === '0') return false;
  return null;
}

/**
 * Normalize a spreadsheet time cell: accepts "HH:MM" strings, or Google Sheets Date/serial representations.
 */
function parseSheetTimeCell(val) {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const hhmm = timeStrToMins(trimmed);
    if (hhmm !== null) return hhmm;
    const isoMatch = /T(\d{2}):(\d{2})/.exec(trimmed);
    if (isoMatch) return Number(isoMatch[1]) * 60 + Number(isoMatch[2]);
  }
  if (typeof val === 'number' && val >= 0 && val <= 1) {
    return Math.round(val * 1440);
  }
  return null;
}

function parseSheetDateCell(val) {
  const str = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return str.slice(0, 10);
  return null;
}

/**
 * Strictly validate and transform pulled sheet tables into TempoBlock state collections.
 * Rejects unformatted or foreign spreadsheets before mutating any state.
 */
export function validateAndParsePulledSheetData(rawData, { expectedSheetId }) {
  if (!rawData || rawData.ok === false) {
    throw new Error(rawData?.error || 'Failed to read data from Google Sheet.');
  }
  if (expectedSheetId && rawData.sheetId && rawData.sheetId !== expectedSheetId) {
    throw new Error('Spreadsheet ID mismatch in server response.');
  }

  const warnings = [];

  // 1. Validate Tasks_Master
  const taskCols = buildHeaderIndexMap(
    rawData.tasksMaster?.headers,
    [
      'Task ID',
      'Task Title',
      'Priority',
      'Status',
      'Allotted?',
      'Initial Effort (mins)',
      'Worked Effort (mins)',
      'Remaining Effort (mins)',
    ],
    'Tasks_Master'
  );

  const tasks = [];
  const taskRows = Array.isArray(rawData.tasksMaster?.rows) ? rawData.tasksMaster.rows : [];
  taskRows.forEach((row, idx) => {
    const id = String(row[taskCols.get('Task ID')] || '').trim();
    const title = String(row[taskCols.get('Task Title')] || '').trim();
    const priority = String(row[taskCols.get('Priority')] || '').trim();
    const status = String(row[taskCols.get('Status')] || '').trim();
    const allotted = parseBooleanAllotted(row[taskCols.get('Allotted?')]);
    const initialEffortMins = parseNonNegInt(row[taskCols.get('Initial Effort (mins)')]);
    const workedEffortMins = parseNonNegInt(row[taskCols.get('Worked Effort (mins)')]);
    const remainingEffortMins = parseNonNegInt(row[taskCols.get('Remaining Effort (mins)')]);

    if (
      !id ||
      !title ||
      !VALID_PRIORITIES.has(priority) ||
      !VALID_STATUSES.has(status) ||
      allotted === null ||
      initialEffortMins === null ||
      workedEffortMins === null ||
      remainingEffortMins === null
    ) {
      warnings.push(`Skipped invalid task row #${idx + 2} in Tasks_Master`);
      return;
    }

    const createdDate = taskCols.has('Created Date')
      ? parseSheetDateCell(row[taskCols.get('Created Date')])
      : null;
    const completedDate = taskCols.has('Completed Date')
      ? parseSheetDateCell(row[taskCols.get('Completed Date')])
      : null;

    tasks.push({
      id,
      title,
      priority,
      status: remainingEffortMins === 0 ? 'Completed' : status,
      allotted,
      initialEffortMins,
      workedEffortMins,
      remainingEffortMins,
      dynamicTotalEffortMins: workedEffortMins + remainingEffortMins,
      createdAt: createdDate ? `${createdDate}T00:00:00.000Z` : new Date().toISOString(),
      completedAt: completedDate ? `${completedDate}T00:00:00.000Z` : null,
    });
  });

  // 2. Validate Weekly_Slots
  const slotCols = buildHeaderIndexMap(
    rawData.weeklySlots?.headers,
    ['Slot ID', 'Date (YYYY-MM-DD)', 'Start Time (HH:MM)', 'End Time (HH:MM)'],
    'Weekly_Slots'
  );

  const slots = [];
  const slotRows = Array.isArray(rawData.weeklySlots?.rows) ? rawData.weeklySlots.rows : [];
  slotRows.forEach((row, idx) => {
    const id = String(row[slotCols.get('Slot ID')] || '').trim();
    const date = parseSheetDateCell(row[slotCols.get('Date (YYYY-MM-DD)')]);
    const startMins = parseSheetTimeCell(row[slotCols.get('Start Time (HH:MM)')]);
    const endMins = parseSheetTimeCell(row[slotCols.get('End Time (HH:MM)')]);
    const label = slotCols.has('Slot Label') ? String(row[slotCols.get('Slot Label')] || '').trim() : '';

    if (!id || !date || startMins === null || endMins === null || endMins <= startMins) {
      warnings.push(`Skipped invalid slot row #${idx + 2} in Weekly_Slots`);
      return;
    }

    slots.push({ id, date, startMins, endMins, label });
  });

  // 3. Validate <YYYY-MM>_Logs (optional if month hasn't logged sessions yet)
  const workLogs = [];
  if (rawData.workLogs?.headers?.length) {
    const logCols = buildHeaderIndexMap(
      rawData.workLogs.headers,
      [
        'Log ID',
        'Date',
        'Month',
        'Task',
        'Priority',
        'Initial Estimate (mins)',
        'Remaining Before (mins)',
        'Worked This Session (mins)',
        'Remaining After (mins)',
        'Dynamic Total (mins)',
        'Outcome',
      ],
      rawData.logsTabName || 'Work_Logs'
    );

    const logRows = Array.isArray(rawData.workLogs.rows) ? rawData.workLogs.rows : [];
    logRows.forEach((row, idx) => {
      const logId = String(row[logCols.get('Log ID')] || '').trim();
      const date = parseSheetDateCell(row[logCols.get('Date')]);
      const month = String(row[logCols.get('Month')] || '').trim();
      const taskTitle = String(row[logCols.get('Task')] || '').trim();
      const priority = String(row[logCols.get('Priority')] || '').trim();
      const initialEffortMins = parseNonNegInt(row[logCols.get('Initial Estimate (mins)')]);
      const remainingBeforeMins = parseNonNegInt(row[logCols.get('Remaining Before (mins)')]);
      const workedSessionMins = parseNonNegInt(row[logCols.get('Worked This Session (mins)')]);
      const remainingAfterMins = parseNonNegInt(row[logCols.get('Remaining After (mins)')]);
      const dynamicTotalAfterMins = parseNonNegInt(row[logCols.get('Dynamic Total (mins)')]);
      const outcome = String(row[logCols.get('Outcome')] || '').trim();

      if (
        !logId ||
        !date ||
        !/^\d{4}-\d{2}$/.test(month) ||
        !taskTitle ||
        !VALID_LOG_PRIORITIES.has(priority) ||
        initialEffortMins === null ||
        remainingBeforeMins === null ||
        workedSessionMins === null ||
        remainingAfterMins === null ||
        dynamicTotalAfterMins === null ||
        !VALID_OUTCOMES.has(outcome)
      ) {
        warnings.push(`Skipped invalid log row #${idx + 2}`);
        return;
      }

      const dayAvailableMins = logCols.has('Daily Availability (mins)')
        ? parseNonNegInt(row[logCols.get('Daily Availability (mins)')]) ?? 0
        : 0;
      const dayWorkedTotalMins = logCols.has('Day Worked Total (mins)')
        ? parseNonNegInt(row[logCols.get('Day Worked Total (mins)')]) ?? workedSessionMins
        : workedSessionMins;
      const loggedAt = logCols.has('Logged At')
        ? String(row[logCols.get('Logged At')] || `${date}T00:00:00.000Z`)
        : `${date}T00:00:00.000Z`;

      workLogs.push({
        logId,
        date,
        month,
        slotId: null,
        taskId: tasks.find((t) => t.title === taskTitle)?.id || `sheet_${logId}`,
        taskTitle,
        priority,
        initialEffortMins,
        remainingBeforeMins,
        workedSessionMins,
        remainingAfterMins,
        dynamicTotalAfterMins,
        dayAvailableMins,
        dayWorkedTotalMins,
        outcome,
        loggedAt,
      });
    });
  }

  return {
    tasks,
    slots,
    workLogs: workLogs.reverse(), // newest first in app UI
    warnings,
    stats: {
      tasksCount: tasks.length,
      slotsCount: slots.length,
      logsCount: workLogs.length,
    },
  };
}

/**
 * Push Tasks_Master, Weekly_Slots, pending monthly logs, and monthly report snapshot to Google Sheet.
 */
export async function syncMonthToGoogleSheet({
  state,
  report,
  selectedMonth,
  sheetUrl,
  fetchImpl = fetch,
}) {
  const endpoint = (state.settings.appsScriptUrl || '').trim();
  if (!endpoint) {
    throw new Error('Set your Google Apps Script Web App URL in Settings first.');
  }

  const { sheetId, payload } = buildSheetSyncPayload({
    state,
    report,
    selectedMonth,
    sheetUrl,
  });

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`Sync failed with HTTP ${response.status}`);
  }

  const data = await response.json().catch(() => ({ ok: true }));
  if (data && data.ok === false) {
    throw new Error(data.error || 'Apps Script rejected the sync request');
  }

  const bucketKey = getSyncBucketKey(sheetId, selectedMonth);
  const prevIds = new Set(state.syncedLogIdsBySheet?.[bucketKey] || []);
  for (const row of payload.logsToAppend) {
    prevIds.add(row.logId);
  }

  return {
    nextState: {
      ...state,
      syncedLogIdsBySheet: {
        ...(state.syncedLogIdsBySheet || {}),
        [bucketKey]: [...prevIds],
      },
    },
    appendedCount: data?.appendedCount ?? payload.logsToAppend.length,
    logsTabName: payload.logsTabName,
    reportTabName: payload.reportTabName,
    sheetId,
  };
}

/**
 * Pull Tasks_Master, Weekly_Slots, and `<YYYY-MM>_Logs` from the Google Sheet,
 * strictly validating the schema before repopulating app state.
 */
export async function pullWorkspaceFromGoogleSheet({
  state,
  selectedMonth,
  sheetUrl,
  fetchImpl = fetch,
}) {
  const endpoint = (state.settings.appsScriptUrl || '').trim();
  if (!endpoint) {
    throw new Error('Set your Google Apps Script Web App URL in Settings first.');
  }

  const sheetId = extractSpreadsheetId(sheetUrl);
  if (!sheetId) {
    throw new Error('Invalid Google Sheet link. Paste the full spreadsheet URL.');
  }

  const { tasksTabName, slotsTabName, logsTabName } = getMonthlyTabNames(selectedMonth);

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'pull',
      token: state.settings.appsScriptToken || '',
      sheetId,
      month: selectedMonth,
      tasksTabName,
      slotsTabName,
      logsTabName,
    }),
  });

  if (!response.ok) {
    throw new Error(`Load failed with HTTP ${response.status}`);
  }

  const rawData = await response.json();
  const parsed = validateAndParsePulledSheetData(rawData, { expectedSheetId: sheetId });

  // Preserve logs from other months already cached locally while replacing selectedMonth logs cleanly
  const otherMonthLogs = state.workLogs.filter((r) => r.month !== selectedMonth);
  const mergedLogs = [...parsed.workLogs, ...otherMonthLogs];

  const bucketKey = getSyncBucketKey(sheetId, selectedMonth);
  const syncedIds = parsed.workLogs.map((r) => r.logId);

  return {
    nextState: {
      ...state,
      tasks: parsed.tasks,
      slots: parsed.slots,
      workLogs: mergedLogs,
      activeSession: null,
      syncedLogIdsBySheet: {
        ...(state.syncedLogIdsBySheet || {}),
        [bucketKey]: syncedIds,
      },
    },
    stats: parsed.stats,
    warnings: parsed.warnings,
    sheetId,
  };
}
