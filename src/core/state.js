import { addDays, toLocalDateString, toLocalMonthString } from './time.js';

export const STORAGE_KEY = 'voice_timeblock_planner_v1';

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Create a new task object.
 * Newly created tasks start with `allotted: false` so they land in the Unscheduled Backlog
 * until the user runs "Auto Allot" or logs them manually in a day slot.
 */
export function createTaskRecord({ title, effortMins, priority = 'Medium', createdAt, allotted = false }) {
  const cleanEffort = Math.max(5, Math.round(Number(effortMins) || 30));
  return {
    id: uid('task'),
    title: (title || 'Untitled Task').trim(),
    priority: ['High', 'Medium', 'Low'].includes(priority) ? priority : 'Medium',
    initialEffortMins: cleanEffort,
    workedEffortMins: 0,
    remainingEffortMins: cleanEffort,
    dynamicTotalEffortMins: cleanEffort,
    status: 'Pending',
    allotted: Boolean(allotted),
    createdAt: createdAt || new Date().toISOString(),
    completedAt: null,
  };
}

/** Create an availability slot object for a specific date. */
export function createSlotRecord({ date, startMins, endMins, label = '' }) {
  return {
    id: uid('slot'),
    date,
    startMins: Math.round(Number(startMins)),
    endMins: Math.round(Number(endMins)),
    label: label.trim(),
  };
}

/** Sum preset availability minutes configured for a specific `dateStr` (YYYY-MM-DD). */
export function getDayPresetAvailabilityMins(slots, dateStr) {
  return slots
    .filter((s) => s.date === dateStr && Number(s.endMins) > Number(s.startMins))
    .reduce((sum, s) => sum + (Number(s.endMins) - Number(s.startMins)), 0);
}

/** Sum minutes already logged on `dateStr` across `workLogs`. */
export function getDayWorkedMins(workLogs, dateStr) {
  return workLogs
    .filter((r) => r.date === dateStr)
    .reduce((sum, r) => sum + (Number(r.workedSessionMins) || 0), 0);
}

/**
 * Apply a Stop or Done event to a task and append an immutable row to `workLogs`.
 * Records worked duration on `targetDateStr` against preset daily availability (`dayAvailableMins`).
 */
export function logTaskSession(
  state,
  { taskId, workedSessionMins, remainingAfterMins, nowDate = new Date(), targetDateStr = null, slotId = null }
) {
  const taskIdx = state.tasks.findIndex((t) => t.id === taskId);
  if (taskIdx === -1) {
    throw new Error(`Task not found: ${taskId}`);
  }

  const prevTask = state.tasks[taskIdx];
  const worked = Math.max(0, Math.round(Number(workedSessionMins) || 0));
  const remainingAfter = Math.max(0, Math.round(Number(remainingAfterMins) || 0));
  const remainingBefore = prevTask.remainingEffortMins;

  const newWorkedTotal = prevTask.workedEffortMins + worked;
  const newDynamicTotal = newWorkedTotal + remainingAfter;
  const isCompleted = remainingAfter === 0;
  const iso = nowDate.toISOString();

  const logDate = targetDateStr || toLocalDateString(nowDate);
  const logMonth = logDate.slice(0, 7);
  const dayAvailableMins = getDayPresetAvailabilityMins(state.slots, logDate);
  const dayWorkedBefore = getDayWorkedMins(state.workLogs, logDate);
  const dayWorkedTotalMins = dayWorkedBefore + worked;

  const updatedTask = {
    ...prevTask,
    workedEffortMins: newWorkedTotal,
    remainingEffortMins: remainingAfter,
    dynamicTotalEffortMins: newDynamicTotal,
    status: isCompleted ? 'Completed' : 'In Progress',
    completedAt: isCompleted ? iso : null,
  };

  const logRow = {
    logId: uid('log'),
    date: logDate,
    month: logMonth,
    slotId: slotId || null,
    taskId: prevTask.id,
    taskTitle: prevTask.title,
    priority: prevTask.priority,
    initialEffortMins: prevTask.initialEffortMins,
    remainingBeforeMins: remainingBefore,
    workedSessionMins: worked,
    remainingAfterMins: remainingAfter,
    dynamicTotalAfterMins: newDynamicTotal,
    dayAvailableMins,
    dayWorkedTotalMins,
    outcome: isCompleted ? 'Completed' : 'Stopped',
    loggedAt: iso,
  };

  const nextTasks = [...state.tasks];
  nextTasks[taskIdx] = updatedTask;

  return {
    state: {
      ...state,
      tasks: nextTasks,
      workLogs: [logRow, ...state.workLogs],
      activeSession: null,
    },
    updatedTask,
    logRow,
  };
}

/**
 * Log off-list / unplanned work inside a specific day/slot WITHOUT adding it to `state.tasks`.
 * Records worked duration against preset daily availability and deducts capacity from `slotId`.
 */
export function logUnplannedWorkSession(
  state,
  { title, workedSessionMins, nowDate = new Date(), targetDateStr = null, slotId = null }
) {
  const cleanTitle = (title || 'Unplanned work').trim() || 'Unplanned work';
  const worked = Math.max(1, Math.round(Number(workedSessionMins) || 0));
  const iso = nowDate.toISOString();

  const logDate = targetDateStr || toLocalDateString(nowDate);
  const logMonth = logDate.slice(0, 7);
  const dayAvailableMins = getDayPresetAvailabilityMins(state.slots, logDate);
  const dayWorkedBefore = getDayWorkedMins(state.workLogs, logDate);
  const dayWorkedTotalMins = dayWorkedBefore + worked;

  const logRow = {
    logId: uid('log'),
    date: logDate,
    month: logMonth,
    slotId: slotId || null,
    taskId: uid('unplanned'),
    taskTitle: cleanTitle,
    priority: 'Unplanned',
    initialEffortMins: worked,
    remainingBeforeMins: worked,
    workedSessionMins: worked,
    remainingAfterMins: 0,
    dynamicTotalAfterMins: worked,
    dayAvailableMins,
    dayWorkedTotalMins,
    outcome: 'Unplanned',
    loggedAt: iso,
  };

  return {
    state: {
      ...state,
      workLogs: [logRow, ...state.workLogs],
    },
    logRow,
  };
}

/**
 * Mark all active incomplete tasks as `allotted: true` so the scheduler places them
 * onto days that have preset availability slots.
 */
export function markAllActiveTasksAllotted(state) {
  return {
    ...state,
    tasks: state.tasks.map((t) =>
      t.status !== 'Completed' && t.remainingEffortMins > 0 ? { ...t, allotted: true } : t
    ),
  };
}

/** Ensure loaded persisted state includes newer settings/sync keys safely. */
export function normalizeState(raw) {
  const base = createEmptyState();
  return {
    ...base,
    ...raw,
    settings: {
      ...base.settings,
      ...(raw?.settings || {}),
      monthlySheetLinks: { ...(raw?.settings?.monthlySheetLinks || {}) },
    },
    syncedLogIdsBySheet: { ...(raw?.syncedLogIdsBySheet || {}) },
    slots: Array.isArray(raw?.slots) ? raw.slots : [],
    tasks: Array.isArray(raw?.tasks)
      ? raw.tasks.map((t) => ({ allotted: true, ...t }))
      : [],
    workLogs: Array.isArray(raw?.workLogs) ? raw.workLogs : [],
  };
}

/** Build a rich demo state anchored on `baseDate` with both allotted tasks and unscheduled backlog items. */
export function createDemoState(baseDate = new Date()) {
  const todayStr = toLocalDateString(baseDate);
  const currentMonth = toLocalMonthString(baseDate);
  const nowMins = baseDate.getHours() * 60 + baseDate.getMinutes();

  const todayStart = Math.max(0, Math.floor(nowMins / 30) * 30);
  const todayEnd = Math.min(1440, todayStart + 120);

  const slots = [
    ...(todayEnd - todayStart >= 30
      ? [createSlotRecord({ date: todayStr, startMins: todayStart, endMins: todayEnd, label: 'Current Focus Block' })]
      : []),
    createSlotRecord({ date: addDays(todayStr, 1), startMins: 9 * 60, endMins: 11 * 60, label: 'Morning Deep Work' }),
    createSlotRecord({ date: addDays(todayStr, 1), startMins: 18 * 60, endMins: 19 * 60 + 30, label: 'Evening Sprint' }),
    createSlotRecord({ date: addDays(todayStr, 2), startMins: 10 * 60, endMins: 12 * 60, label: 'Midday Block' }),
    createSlotRecord({ date: addDays(todayStr, 3), startMins: 17 * 60, endMins: 19 * 60, label: 'After-Work Slot' }),
    createSlotRecord({ date: addDays(todayStr, 5), startMins: 10 * 60, endMins: 13 * 60, label: 'Weekend Builder' }),
  ];

  const baseIso = baseDate.toISOString();
  const tasks = [
    createTaskRecord({
      title: 'Finish Q4 Tax Summary',
      effortMins: 60,
      priority: 'High',
      allotted: true,
      createdAt: new Date(baseDate.getTime() - 500000).toISOString(),
    }),
    createTaskRecord({
      title: 'Prepare Client Architecture Deck',
      effortMins: 150,
      priority: 'High',
      allotted: true,
      createdAt: new Date(baseDate.getTime() - 400000).toISOString(),
    }),
    createTaskRecord({
      title: 'Review Pull Requests & Tests',
      effortMins: 45,
      priority: 'Medium',
      allotted: true,
      createdAt: new Date(baseDate.getTime() - 300000).toISOString(),
    }),
    createTaskRecord({
      title: 'Update Weekly Budget Sheet',
      effortMins: 30,
      priority: 'Medium',
      allotted: false,
      createdAt: new Date(baseDate.getTime() - 200000).toISOString(),
    }),
    createTaskRecord({
      title: 'Organize Local Backup & Photos',
      effortMins: 40,
      priority: 'Low',
      allotted: false,
      createdAt: baseIso,
    }),
  ];

  const workLogs = [
    {
      logId: uid('log'),
      date: addDays(todayStr, -4),
      month: currentMonth,
      slotId: null,
      taskId: 'demo_hist_1',
      taskTitle: 'API Security Audit',
      priority: 'High',
      initialEffortMins: 90,
      remainingBeforeMins: 90,
      workedSessionMins: 90,
      remainingAfterMins: 0,
      dynamicTotalAfterMins: 90,
      dayAvailableMins: 120,
      dayWorkedTotalMins: 90,
      outcome: 'Completed',
      loggedAt: new Date(baseDate.getTime() - 4 * 86400000).toISOString(),
    },
    {
      logId: uid('log'),
      date: addDays(todayStr, -3),
      month: currentMonth,
      slotId: null,
      taskId: 'demo_hist_2',
      taskTitle: 'Draft Android Sync Spec',
      priority: 'High',
      initialEffortMins: 60,
      remainingBeforeMins: 60,
      workedSessionMins: 45,
      remainingAfterMins: 30,
      dynamicTotalAfterMins: 75,
      dayAvailableMins: 90,
      dayWorkedTotalMins: 45,
      outcome: 'Stopped',
      loggedAt: new Date(baseDate.getTime() - 3 * 86400000).toISOString(),
    },
    {
      logId: uid('log'),
      date: addDays(todayStr, -2),
      month: currentMonth,
      slotId: null,
      taskId: 'demo_hist_2',
      taskTitle: 'Draft Android Sync Spec',
      priority: 'High',
      initialEffortMins: 60,
      remainingBeforeMins: 30,
      workedSessionMins: 30,
      remainingAfterMins: 0,
      dynamicTotalAfterMins: 75,
      dayAvailableMins: 120,
      dayWorkedTotalMins: 90,
      outcome: 'Completed',
      loggedAt: new Date(baseDate.getTime() - 2 * 86400000).toISOString(),
    },
    {
      logId: uid('log'),
      date: addDays(todayStr, -2),
      month: currentMonth,
      slotId: null,
      taskId: 'demo_hist_3',
      taskTitle: 'Refactor Expense Parser',
      priority: 'Medium',
      initialEffortMins: 60,
      remainingBeforeMins: 60,
      workedSessionMins: 60,
      remainingAfterMins: 0,
      dynamicTotalAfterMins: 60,
      dayAvailableMins: 120,
      dayWorkedTotalMins: 90,
      outcome: 'Completed',
      loggedAt: new Date(baseDate.getTime() - 2 * 86400000).toISOString(),
    },
    {
      logId: uid('log'),
      date: addDays(todayStr, -1),
      month: currentMonth,
      slotId: null,
      taskId: 'demo_hist_4',
      taskTitle: 'Clean Downloads Folder',
      priority: 'Low',
      initialEffortMins: 30,
      remainingBeforeMins: 30,
      workedSessionMins: 25,
      remainingAfterMins: 0,
      dynamicTotalAfterMins: 25,
      dayAvailableMins: 60,
      dayWorkedTotalMins: 25,
      outcome: 'Completed',
      loggedAt: new Date(baseDate.getTime() - 86400000).toISOString(),
    },
  ];

  return {
    settings: {
      schedulingMode: 'split',
      usePocketPal: false,
      pocketPalUrl: 'http://127.0.0.1:8080',
      appsScriptUrl: '',
      appsScriptToken: '',
      masterSheetUrl: '',
      monthlySheetLinks: {},
    },
    slots,
    tasks,
    workLogs,
    syncedLogIdsBySheet: {},
    activeSession: null,
  };
}

export function createEmptyState() {
  return {
    settings: {
      schedulingMode: 'split',
      usePocketPal: false,
      pocketPalUrl: 'http://127.0.0.1:8080',
      appsScriptUrl: '',
      appsScriptToken: '',
      masterSheetUrl: '',
      monthlySheetLinks: {},
    },
    slots: [],
    tasks: [],
    workLogs: [],
    syncedLogIdsBySheet: {},
    activeSession: null,
  };
}
