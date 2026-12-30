/**
 * TempoBlock Two-Way Google Sheets Sync Bridge (Apps Script Web App)
 *
 * Manages 4 clean, analysis-ready tabs in one Google Spreadsheet:
 * - Tasks_Master: All tasks with priority, status, allotted flag, effort, and overrun delta
 * - Weekly_Slots: All preset availability windows with readable dates, day names, and HH:MM times
 * - <YYYY-MM>_Logs: Append-only session history rows per month
 * - <YYYY-MM>_Report: Monthly KPIs, breakdowns, and native Google Sheets pie charts
 *
 * Setup:
 * 1. Go to https://script.google.com -> New project.
 * 2. Paste this file into Code.gs and set SYNC_TOKEN below to your own secret phrase.
 * 3. Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone).
 * 4. Copy the Web App URL and SYNC_TOKEN into TempoBlock -> Settings.
 * 5. Paste your Google Sheet link into TempoBlock -> Reports and click "Push All to Sheet"
 *    (or "Load from Sheet" on another device).
 */

const SYNC_TOKEN = 'CHANGE_ME_TO_A_SECRET_TOKEN';

function jsonReply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getOrCreateSheet(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function writeTableSheet(ss, tabName, tablePayload, textColIndices) {
  const sheet = getOrCreateSheet(ss, tabName);
  const headers = tablePayload.headers || [];
  const rows = tablePayload.rows || [];

  sheet.clearContents();
  if (headers.length === 0) return;

  const allValues = [headers].concat(rows);
  const range = sheet.getRange(1, 1, allValues.length, headers.length);

  // Keep date/time columns as crisp text ("YYYY-MM-DD", "HH:MM") for human readability & reliable pull
  if (textColIndices && textColIndices.length > 0 && rows.length > 0) {
    for (var c = 0; c < textColIndices.length; c++) {
      sheet.getRange(2, textColIndices[c], rows.length, 1).setNumberFormat('@');
    }
  }

  range.setValues(allValues);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function syncWorkLogsTab(ss, tabName, logsToAppend) {
  const sheet = getOrCreateSheet(ss, tabName);
  const headers = [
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

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }

  const existingIds = new Set();
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const idValues = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (var i = 0; i < idValues.length; i++) {
      if (idValues[i][0]) existingIds.add(String(idValues[i][0]));
    }
  }

  const newRows = [];
  for (var j = 0; j < logsToAppend.length; j++) {
    var r = logsToAppend[j];
    if (existingIds.has(String(r.logId))) continue;
    newRows.push([
      r.logId,
      r.date,
      r.month,
      r.taskTitle,
      r.priority,
      r.initialEffortMins,
      r.remainingBeforeMins,
      r.workedSessionMins,
      r.remainingAfterMins,
      r.dynamicTotalAfterMins,
      r.dayAvailableMins || 0,
      r.dayWorkedTotalMins || r.workedSessionMins,
      r.outcome,
      r.loggedAt,
    ]);
  }

  if (newRows.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    // Keep Date and Month columns formatted as clean text
    sheet.getRange(startRow, 2, newRows.length, 2).setNumberFormat('@');
    sheet.getRange(startRow, 1, newRows.length, headers.length).setValues(newRows);
  }

  return newRows.length;
}

function syncMonthlyReportTab(ss, tabName, report) {
  const sheet = getOrCreateSheet(ss, tabName);
  sheet.clearContents();

  const rows = [
    ['TempoBlock Monthly Report', report.month, 'Generated At', report.generatedAt],
    [],
    ['KPI Metric', 'Value'],
    ['Total Worked (mins)', report.kpis.totalWorkedMins],
    ['Sessions Logged', report.kpis.sessionsCount],
    ['Completed Sessions', report.kpis.completedCount],
    ['Stopped Sessions', report.kpis.stoppedCount],
    ['Dynamic vs Initial Variance (mins)', report.kpis.effortVarianceMins],
    [],
    ['Worked Effort by Priority', 'Minutes'],
  ];

  for (var i = 0; i < report.priorityBreakdown.length; i++) {
    rows.push([report.priorityBreakdown[i].label, report.priorityBreakdown[i].minutes]);
  }

  rows.push([]);
  rows.push(['Session Outcomes', 'Count']);
  for (var j = 0; j < report.outcomeBreakdown.length; j++) {
    rows.push([report.outcomeBreakdown[j].label, report.outcomeBreakdown[j].count]);
  }

  rows.push([]);
  rows.push(['Time Utilization', 'Minutes']);
  for (var k = 0; k < report.utilizationBreakdown.length; k++) {
    rows.push([report.utilizationBreakdown[k].label, report.utilizationBreakdown[k].minutes]);
  }

  for (var rIdx = 0; rIdx < rows.length; rIdx++) {
    if (rows[rIdx].length > 0) {
      sheet.getRange(rIdx + 1, 1, 1, rows[rIdx].length).setValues([rows[rIdx]]);
    }
  }

  sheet.getRange(1, 1, 1, 4).setFontWeight('bold');
  sheet.getRange(3, 1, 1, 2).setFontWeight('bold');
  sheet.getRange(10, 1, 1, 2).setFontWeight('bold');

  if (sheet.getCharts().length === 0) {
    const priorityChart = sheet
      .newChart()
      .setChartType(Charts.ChartType.PIE)
      .addRange(sheet.getRange('A10:B14'))
      .setPosition(3, 4, 0, 0)
      .setOption('title', report.month + ' — Worked Effort by Priority')
      .build();

    const outcomeChart = sheet
      .newChart()
      .setChartType(Charts.ChartType.PIE)
      .addRange(sheet.getRange('A16:B19'))
      .setPosition(18, 4, 0, 0)
      .setOption('title', report.month + ' — Session Outcomes')
      .build();

    sheet.insertChart(priorityChart);
    sheet.insertChart(outcomeChart);
  }
}

function readTableTab(ss, tabName) {
  const sheet = ss.getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() === 0) {
    return { headers: [], rows: [] };
  }
  const values = sheet.getDataRange().getDisplayValues();
  return {
    headers: values[0] || [],
    rows: values.slice(1),
  };
}

function handlePull(ss, body) {
  const monthKey = body.month || 'General';
  const tasksTabName = body.tasksTabName || 'Tasks_Master';
  const slotsTabName = body.slotsTabName || 'Weekly_Slots';
  const logsTabName = body.logsTabName || monthKey + '_Logs';

  return jsonReply({
    ok: true,
    sheetId: body.sheetId,
    logsTabName: logsTabName,
    tasksMaster: readTableTab(ss, tasksTabName),
    weeklySlots: readTableTab(ss, slotsTabName),
    workLogs: readTableTab(ss, logsTabName),
  });
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    if (SYNC_TOKEN && body.token !== SYNC_TOKEN) {
      return jsonReply({ ok: false, error: 'Invalid sync token' });
    }
    if (!body.sheetId) {
      return jsonReply({ ok: false, error: 'Missing sheetId' });
    }

    const ss = SpreadsheetApp.openById(body.sheetId);

    if (body.action === 'pull') {
      return handlePull(ss, body);
    }

    const monthKey = body.month || 'General';
    const tasksTabName = body.tasksTabName || 'Tasks_Master';
    const slotsTabName = body.slotsTabName || 'Weekly_Slots';
    const logsTabName = body.logsTabName || monthKey + '_Logs';
    const reportTabName = body.reportTabName || monthKey + '_Report';

    if (body.tasksMaster) {
      // Columns 11 (Created Date), 12 (Updated At), 13 (Completed Date) kept as text
      writeTableSheet(ss, tasksTabName, body.tasksMaster, [11, 12, 13]);
    }
    if (body.weeklySlots) {
      // Columns 2 (Date), 4 (Start HH:MM), 5 (End HH:MM) kept as text
      writeTableSheet(ss, slotsTabName, body.weeklySlots, [2, 4, 5]);
    }

    const appendedCount = syncWorkLogsTab(ss, logsTabName, body.logsToAppend || []);
    if (body.monthlyReport) {
      syncMonthlyReportTab(ss, reportTabName, body.monthlyReport);
    }

    return jsonReply({
      ok: true,
      appendedCount: appendedCount,
      tasksTabName: tasksTabName,
      slotsTabName: slotsTabName,
      logsTabName: logsTabName,
      reportTabName: reportTabName,
    });
  } catch (err) {
    return jsonReply({ ok: false, error: String(err) });
  }
}
