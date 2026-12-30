import test from 'node:test';
import assert from 'node:assert/strict';

import { parseBotIntent, parseEffortMinutes, parseTaskText } from '../src/core/parser.js';
import { buildWeeklySchedule, findCurrentTodo } from '../src/core/scheduler.js';
import {
  createDemoState,
  createEmptyState,
  createSlotRecord,
  createTaskRecord,
  logTaskSession,
  logUnplannedWorkSession,
  markAllActiveTasksAllotted,
} from '../src/core/state.js';
import { buildMonthlyReport, workLogsToCsv } from '../src/core/analytics.js';
import {
  WORK_LOGS_HEADERS,
  buildSheetSyncPayload,
  extractSpreadsheetId,
  getEffectiveSheetUrl,
  getPendingLogsForSheet,
  pullWorkspaceFromGoogleSheet,
  syncMonthToGoogleSheet,
  validateAndParsePulledSheetData,
} from '../src/core/sheetsSync.js';
import { addDays, toLocalDateString, toLocalMonthString } from '../src/core/time.js';

test('parses spoken task durations, priorities, and bot intents (with or without apostrophe)', () => {
  assert.equal(parseEffortMinutes('45m'), 45);
  assert.equal(parseEffortMinutes('1.5 hours'), 90);
  assert.equal(parseEffortMinutes('an hour and a half'), 90);
  assert.equal(parseEffortMinutes('thirty minutes'), 30);

  const t1 = parseTaskText('Finish tax summary 60 minutes high priority');
  assert.equal(t1.title, 'Finish tax summary');
  assert.equal(t1.effortMins, 60);
  assert.equal(t1.priority, 'High');

  assert.equal(parseBotIntent("What's my to-do?").intent, 'ask_todo');
  assert.equal(parseBotIntent('whats my to do?').intent, 'ask_todo');
  assert.equal(parseBotIntent('I stopped working on taxes').intent, 'stop_task');
  assert.equal(parseBotIntent('Finished it').intent, 'complete_task');
  assert.equal(parseBotIntent('Clean inbox 20m medium').intent, 'add_task');
});

test('new tasks land in unscheduled backlog until Auto Allot, using only days with availability', () => {
  const today = '2026-12-23';
  const now = { date: today, mins: 9 * 60 };

  const slots = [
    createSlotRecord({ date: addDays(today, 1), startMins: 10 * 60, endMins: 12 * 60 }), // only Day+1 has availability
  ];

  let state = createEmptyState();
  state = {
    ...state,
    slots,
    tasks: [
      createTaskRecord({ title: 'Backlog Task A', effortMins: 60, priority: 'High' }), // allotted: false by default
      createTaskRecord({ title: 'Backlog Task B', effortMins: 45, priority: 'Low' }),
    ],
  };

  // Before Auto Allot: 0 scheduled blocks, both tasks in Unscheduled Backlog
  const before = buildWeeklySchedule({
    tasks: state.tasks,
    slots: state.slots,
    workLogs: state.workLogs,
    now,
    mode: 'split',
    startDate: today,
  });
  assert.equal(before.blocks.length, 0);
  assert.equal(before.unscheduled.length, 2);

  // Run Auto Allot: scheduled strictly onto Day+1 (only day with availability)
  state = markAllActiveTasksAllotted(state);
  const after = buildWeeklySchedule({
    tasks: state.tasks,
    slots: state.slots,
    workLogs: state.workLogs,
    now,
    mode: 'split',
    startDate: today,
  });
  assert.equal(after.blocks.length, 2);
  assert.equal(after.blocks[0].date, addDays(today, 1));
  assert.equal(after.blocks[1].date, addDays(today, 1));
  assert.equal(after.unscheduled.length, 0);
});

test('Path 2 manual slot logging records daily availability & reduces slot capacity without double-booking', () => {
  const today = '2026-12-23';
  const day2 = addDays(today, 1);
  const slot = createSlotRecord({ date: day2, startMins: 9 * 60, endMins: 11 * 60, label: 'Morning' }); // 120m preset

  let state = createEmptyState();
  const manualTask = createTaskRecord({ title: 'Ad-hoc Audit', effortMins: 60, priority: 'Low' });
  const allottedTask = createTaskRecord({
    title: 'Planned Build',
    effortMins: 90,
    priority: 'High',
    allotted: true,
  });

  state = {
    ...state,
    slots: [slot],
    tasks: [manualTask, allottedTask],
  };

  // Log 45m manually in Day 2's 120m slot with 20m remaining
  const logged = logTaskSession(state, {
    taskId: manualTask.id,
    workedSessionMins: 45,
    remainingAfterMins: 20,
    nowDate: new Date(2026, 11, 23, 13, 0, 0),
    targetDateStr: day2,
    slotId: slot.id,
  });
  state = logged.state;

  assert.equal(logged.logRow.date, day2);
  assert.equal(logged.logRow.dayAvailableMins, 120);
  assert.equal(logged.logRow.dayWorkedTotalMins, 45);
  assert.equal(logged.updatedTask.dynamicTotalEffortMins, 65);

  // Remaining capacity in slot is 120 - 45 = 75m (09:45..11:00)
  const schedule = buildWeeklySchedule({
    tasks: state.tasks,
    slots: state.slots,
    workLogs: state.workLogs,
    now: { date: today, mins: 13 * 60 },
    mode: 'split',
    startDate: today,
  });
  assert.equal(schedule.blocks.length, 1);
  assert.equal(schedule.blocks[0].startMins, 9 * 60 + 45);
  assert.equal(schedule.blocks[0].durationMins, 75);
  assert.equal(schedule.dayGroups[1].presetAvailableMins, 120);
  assert.equal(schedule.dayGroups[1].loggedWorkedMins, 45);
});

test('updates initial 60m to 45m worked + 30m remaining (75m dynamic) and builds CSV', () => {
  const baseDate = new Date(2026, 11, 23, 10, 0, 0);
  const today = toLocalDateString(baseDate);
  let state = createEmptyState();
  const task = createTaskRecord({ title: 'Tax Summary', effortMins: 60, priority: 'High', allotted: true });
  state = {
    ...state,
    slots: [createSlotRecord({ date: today, startMins: 10 * 60, endMins: 12 * 60 })],
    tasks: [task],
  };

  const stopRes = logTaskSession(state, {
    taskId: task.id,
    workedSessionMins: 45,
    remainingAfterMins: 30,
    nowDate: new Date(2026, 11, 23, 10, 45, 0),
  });
  state = stopRes.state;

  assert.equal(stopRes.updatedTask.workedEffortMins, 45);
  assert.equal(stopRes.updatedTask.remainingEffortMins, 30);
  assert.equal(stopRes.updatedTask.dynamicTotalEffortMins, 75);
  assert.equal(stopRes.logRow.dayAvailableMins, 120);

  const month = toLocalMonthString(baseDate);
  const schedule = buildWeeklySchedule({
    tasks: state.tasks,
    slots: state.slots,
    workLogs: state.workLogs,
    now: { date: today, mins: 10 * 60 + 45 },
    mode: 'split',
    startDate: today,
  });
  const report = buildMonthlyReport(state.workLogs, schedule.summary, month);
  const csv = workLogsToCsv(report.rows);
  assert.match(csv, /Daily Availability \(mins\)/);
  assert.match(csv, /Day Worked Total \(mins\)/);
});

test('Google Sheets sync extracts ID, deduplicates rows per sheet, and pushes monthly report', async () => {
  const baseDate = new Date(2026, 11, 23, 12, 0, 0);
  const month = toLocalMonthString(baseDate);
  let state = createDemoState(baseDate);
  state.settings.appsScriptUrl = 'https://script.google.com/macros/s/demo123/exec';
  state.settings.appsScriptToken = 'secret-xyz';

  const sheetUrl = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz1234567890/edit#gid=0';
  state.settings.masterSheetUrl = sheetUrl;
  assert.equal(extractSpreadsheetId(sheetUrl), '1AbCdEfGhIjKlMnOpQrStUvWxYz1234567890');
  assert.equal(getEffectiveSheetUrl(state, month), sheetUrl);
  assert.equal(getEffectiveSheetUrl(state, '2027-01'), sheetUrl);

  const schedule = buildWeeklySchedule({
    tasks: state.tasks,
    slots: state.slots,
    workLogs: state.workLogs,
    now: { date: toLocalDateString(baseDate), mins: 12 * 60 },
    mode: 'split',
  });
  const report = buildMonthlyReport(state.workLogs, schedule.summary, month);

  const pendingBefore = getPendingLogsForSheet(state, month, sheetUrl);
  assert.equal(pendingBefore.length, 5);

  const { payload } = buildSheetSyncPayload({ state, report, selectedMonth: month, sheetUrl });
  assert.equal(payload.token, 'secret-xyz');
  assert.equal(payload.logsTabName, `${month}_Logs`);
  assert.equal(payload.reportTabName, `${month}_Report`);
  assert.equal(payload.logsToAppend.length, 5);
  assert.equal(payload.monthlyReport.month, month);

  let capturedBody = null;
  const fakeFetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({ ok: true, appendedCount: capturedBody.logsToAppend.length }),
    };
  };

  const syncRes = await syncMonthToGoogleSheet({
    state,
    report,
    selectedMonth: month,
    sheetUrl,
    fetchImpl: fakeFetch,
  });

  assert.equal(syncRes.appendedCount, 5);
  assert.equal(getPendingLogsForSheet(syncRes.nextState, month, sheetUrl).length, 0);

  // Syncing again appends 0 duplicate logs
  const secondSync = await syncMonthToGoogleSheet({
    state: syncRes.nextState,
    report,
    selectedMonth: month,
    sheetUrl,
    fetchImpl: fakeFetch,
  });
  assert.equal(secondSync.appendedCount, 0);
});

test('Whole mode respects single-slot fit and findCurrentTodo locates active block', () => {
  const today = '2026-12-23';
  const now = { date: today, mins: 10 * 60 };
  const slots = [createSlotRecord({ date: today, startMins: 10 * 60, endMins: 11 * 60 })];
  const tasks = [
    createTaskRecord({ title: 'Too Big', effortMins: 90, priority: 'High', allotted: true }),
    createTaskRecord({ title: 'Fits Fine', effortMins: 45, priority: 'Medium', allotted: true }),
  ];

  const whole = buildWeeklySchedule({ tasks, slots, now, mode: 'whole', startDate: today });
  assert.equal(whole.blocks.length, 1);
  assert.equal(whole.blocks[0].taskTitle, 'Fits Fine');
  assert.equal(whole.unscheduled.length, 1);
  assert.equal(findCurrentTodo(whole, now).block.taskTitle, 'Fits Fine');
});

test('two-way Sheet push -> pull round-trip restores readable Tasks_Master, Weekly_Slots, and Logs', async () => {
  const baseDate = new Date(2026, 11, 23, 12, 0, 0);
  const month = toLocalMonthString(baseDate);
  const sourceState = createDemoState(baseDate);
  sourceState.settings.appsScriptUrl = 'https://script.google.com/macros/s/demo123/exec';
  const sheetUrl = 'https://docs.google.com/spreadsheets/d/1RoundTripSheetId1234567890/edit';
  const sheetId = extractSpreadsheetId(sheetUrl);

  const schedule = buildWeeklySchedule({
    tasks: sourceState.tasks,
    slots: sourceState.slots,
    workLogs: sourceState.workLogs,
    now: { date: toLocalDateString(baseDate), mins: 12 * 60 },
    mode: 'split',
  });
  const report = buildMonthlyReport(sourceState.workLogs, schedule.summary, month);
  const { payload } = buildSheetSyncPayload({
    state: sourceState,
    report,
    selectedMonth: month,
    sheetUrl,
  });

  // Verify human-readable columns in payload
  assert.ok(payload.tasksMaster.headers.includes('Allotted?'));
  assert.ok(payload.tasksMaster.headers.includes('Overrun Delta (mins)'));
  assert.ok(payload.weeklySlots.headers.includes('Day'));
  assert.ok(payload.weeklySlots.headers.includes('Duration (mins)'));

  // Simulate Apps Script pull response from the pushed data
  const emptyTarget = createEmptyState();
  emptyTarget.settings.appsScriptUrl = sourceState.settings.appsScriptUrl;

  const pullRes = await pullWorkspaceFromGoogleSheet({
    state: emptyTarget,
    selectedMonth: month,
    sheetUrl,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        sheetId,
        logsTabName: `${month}_Logs`,
        tasksMaster: payload.tasksMaster,
        weeklySlots: payload.weeklySlots,
        workLogs: {
          headers: WORK_LOGS_HEADERS,
          rows: payload.logsToAppend.map((r) => [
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
            r.dayAvailableMins,
            r.dayWorkedTotalMins,
            r.outcome,
            r.loggedAt,
          ]),
        },
      }),
    }),
  });

  assert.equal(pullRes.stats.tasksCount, sourceState.tasks.length);
  assert.equal(pullRes.stats.slotsCount, sourceState.slots.length);
  assert.equal(pullRes.stats.logsCount, sourceState.workLogs.length);
  assert.equal(pullRes.warnings.length, 0);
  assert.equal(pullRes.nextState.tasks[0].title, sourceState.tasks[0].title);
  assert.equal(pullRes.nextState.tasks[3].allotted, false);
});

test('pull validator strictly rejects uninitialized or malformed Google Sheets', () => {
  // Missing Tasks_Master headers -> rejected
  assert.throws(
    () =>
      validateAndParsePulledSheetData(
        {
          ok: true,
          sheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
          tasksMaster: { headers: [], rows: [] },
          weeklySlots: { headers: [], rows: [] },
        },
        { expectedSheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz' }
      ),
    /Missing or uninitialized "Tasks_Master"/
  );

  // Wrong column schema -> rejected
  assert.throws(
    () =>
      validateAndParsePulledSheetData(
        {
          ok: true,
          sheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
          tasksMaster: { headers: ['RandomCol1', 'RandomCol2'], rows: [] },
          weeklySlots: { headers: [], rows: [] },
        },
        { expectedSheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz' }
      ),
    /Invalid sheet standard in "Tasks_Master"/
  );
});

test('logs unplanned off-list work without polluting tasks, deducts slot capacity, and validates on Sheet pull', () => {
  const baseDate = new Date(2026, 11, 30, 10, 0, 0);
  const today = toLocalDateString(baseDate);
  const month = toLocalMonthString(baseDate);
  const slot = createSlotRecord({ date: today, startMins: 10 * 60, endMins: 12 * 60, label: 'Focus' });

  let state = createEmptyState();
  state = {
    ...state,
    slots: [slot],
    tasks: [createTaskRecord({ title: 'Planned Feature', effortMins: 90, priority: 'High', allotted: true })],
  };

  const res = logUnplannedWorkSession(state, {
    title: 'Unexpected family errand',
    workedSessionMins: 40,
    nowDate: baseDate,
    targetDateStr: today,
    slotId: slot.id,
  });
  state = res.state;

  // Task pool unchanged (does NOT pollute Tasks_Master)
  assert.equal(state.tasks.length, 1);
  assert.equal(res.logRow.priority, 'Unplanned');
  assert.equal(res.logRow.outcome, 'Unplanned');
  assert.equal(res.logRow.dayAvailableMins, 120);
  assert.equal(res.logRow.dayWorkedTotalMins, 40);

  // Slot remaining capacity reduced from 120m to 80m (10:40..12:00)
  const schedule = buildWeeklySchedule({
    tasks: state.tasks,
    slots: state.slots,
    workLogs: state.workLogs,
    now: { date: today, mins: 10 * 60 },
    mode: 'split',
    startDate: today,
  });
  assert.equal(schedule.blocks[0].startMins, 10 * 60 + 40);
  assert.equal(schedule.blocks[0].durationMins, 80);

  // Analytics pie chart includes Unplanned slice
  const report = buildMonthlyReport(state.workLogs, schedule.summary, month);
  const unplannedSlice = report.charts.priorityPie.find((s) => s.label === 'Unplanned');
  assert.equal(unplannedSlice.value, 40);

  // Sheet pull validator accepts Unplanned priority and outcome cleanly
  const { payload } = buildSheetSyncPayload({
    state,
    report,
    selectedMonth: month,
    sheetUrl: 'https://docs.google.com/spreadsheets/d/1UnplannedSheetTest123456789/edit',
  });
  const validated = validateAndParsePulledSheetData(
    {
      ok: true,
      sheetId: '1UnplannedSheetTest123456789',
      logsTabName: `${month}_Logs`,
      tasksMaster: payload.tasksMaster,
      weeklySlots: payload.weeklySlots,
      workLogs: {
        headers: WORK_LOGS_HEADERS,
        rows: payload.logsToAppend.map((r) => [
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
          r.dayAvailableMins,
          r.dayWorkedTotalMins,
          r.outcome,
          r.loggedAt,
        ]),
      },
    },
    { expectedSheetId: '1UnplannedSheetTest123456789' }
  );
  assert.equal(validated.warnings.length, 0);
  assert.equal(validated.workLogs[0].priority, 'Unplanned');
});
