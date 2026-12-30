import { getComingWeekDates } from './time.js';
import { getDayPresetAvailabilityMins, getDayWorkedMins } from './state.js';

const PRIORITY_RANK = { High: 0, Medium: 1, Low: 2 };

/** Sort active tasks by Priority (High -> Medium -> Low), then FIFO creation time. */
export function sortTasksForScheduling(tasks) {
  return [...tasks]
    .filter((t) => t.status !== 'Completed' && t.remainingEffortMins > 0)
    .sort((a, b) => {
      const pDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
      if (pDiff !== 0) return pDiff;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });
}

/**
 * Compute minutes already logged manually inside each slot (`slotId`).
 */
function getUsedMinsBySlot(workLogs) {
  const map = new Map();
  for (const row of workLogs) {
    if (!row.slotId) continue;
    map.set(row.slotId, (map.get(row.slotId) || 0) + (Number(row.workedSessionMins) || 0));
  }
  return map;
}

/**
 * Normalize and merge overlapping/adjacent availability slots ONLY on days
 * that actually have availability data entered, trimming elapsed time and
 * subtracting any manual work already logged in a specific slot.
 */
export function buildEffectiveIntervals(slots, weekDates, now, workLogs = []) {
  const validDates = new Set(weekDates.map((d) => d.date));
  const usedBySlot = getUsedMinsBySlot(workLogs);
  const byDate = new Map();

  for (const slot of slots) {
    if (!validDates.has(slot.date)) continue;
    if (slot.date < now.date) continue;

    let startMins = Number(slot.startMins);
    const endMins = Number(slot.endMins);
    if (!Number.isFinite(startMins) || !Number.isFinite(endMins) || endMins <= startMins) continue;

    // Advance start past manually logged duration in this specific slot
    const usedInSlot = usedBySlot.get(slot.id) || 0;
    startMins += usedInSlot;

    if (slot.date === now.date && startMins < now.mins) {
      startMins = now.mins;
    }
    if (endMins <= startMins) continue;

    if (!byDate.has(slot.date)) byDate.set(slot.date, []);
    byDate.get(slot.date).push({
      date: slot.date,
      startMins,
      endMins,
      label: slot.label || '',
    });
  }

  const merged = [];
  for (const day of weekDates) {
    const items = (byDate.get(day.date) || []).sort((a, b) => a.startMins - b.startMins);
    for (const item of items) {
      const prev = merged[merged.length - 1];
      if (prev && prev.date === item.date && item.startMins <= prev.endMins) {
        prev.endMins = Math.max(prev.endMins, item.endMins);
        if (item.label && !prev.label.includes(item.label)) {
          prev.label = prev.label ? `${prev.label} + ${item.label}` : item.label;
        }
      } else {
        merged.push({ ...item });
      }
    }
  }

  return merged;
}

function makeBlock(task, date, startMins, endMins, partIndex) {
  return {
    blockId: `${task.id}_${date}_${startMins}`,
    taskId: task.id,
    taskTitle: task.title,
    priority: task.priority,
    date,
    startMins,
    endMins,
    durationMins: endMins - startMins,
    partIndex,
    totalParts: 1,
    isSplit: false,
    initialEffortMins: task.initialEffortMins,
    workedEffortMins: task.workedEffortMins,
    remainingEffortMins: task.remainingEffortMins,
    dynamicTotalEffortMins: task.dynamicTotalEffortMins,
  };
}

function packSplitMode(tasks, intervals) {
  const blocks = [];
  const queue = tasks.map((t) => ({ task: t, left: t.remainingEffortMins, partCount: 0 }));

  for (const interval of intervals) {
    let cursor = interval.startMins;
    while (cursor < interval.endMins && queue.length > 0) {
      const head = queue[0];
      const available = interval.endMins - cursor;
      const alloc = Math.min(head.left, available);
      head.partCount += 1;
      blocks.push(makeBlock(head.task, interval.date, cursor, cursor + alloc, head.partCount));
      cursor += alloc;
      head.left -= alloc;
      if (head.left <= 0) {
        queue.shift();
      }
    }
  }

  const countsByTask = new Map();
  for (const b of blocks) {
    countsByTask.set(b.taskId, (countsByTask.get(b.taskId) || 0) + 1);
  }
  for (const b of blocks) {
    const total = countsByTask.get(b.taskId) || 1;
    b.totalParts = total;
    b.isSplit = total > 1;
  }

  const overflow = queue.map((item) => ({
    ...item.task,
    unscheduledMins: item.left,
    reason:
      intervals.length === 0
        ? 'No availability slots entered for coming week'
        : 'Availability slots full — add more slots or log manually',
  }));

  return { blocks, overflow };
}

function packWholeMode(tasks, intervals) {
  const blocks = [];
  const remainingTasks = [...tasks];
  const maxIntervalMins = intervals.reduce((max, iv) => Math.max(max, iv.endMins - iv.startMins), 0);

  for (const interval of intervals) {
    let cursor = interval.startMins;
    while (cursor < interval.endMins && remainingTasks.length > 0) {
      const available = interval.endMins - cursor;
      const matchIdx = remainingTasks.findIndex((t) => t.remainingEffortMins <= available);
      if (matchIdx === -1) break;

      const [chosen] = remainingTasks.splice(matchIdx, 1);
      blocks.push(makeBlock(chosen, interval.date, cursor, cursor + chosen.remainingEffortMins, 1));
      cursor += chosen.remainingEffortMins;
    }
  }

  const overflow = remainingTasks.map((t) => ({
    ...t,
    unscheduledMins: t.remainingEffortMins,
    reason:
      intervals.length === 0
        ? 'No availability slots entered for coming week'
        : t.remainingEffortMins > maxIntervalMins
        ? `Exceeds largest single slot (${maxIntervalMins}m) — switch to Split or add a longer slot`
        : 'No remaining slot fits this whole task',
  }));

  return { blocks, overflow };
}

/**
 * Generate the dynamic weekly schedule.
 * - Only `allotted` active tasks are placed into days that have availability slots.
 * - Tasks with `allotted === false` stay in `unscheduled` (Unscheduled Backlog) until "Auto Allot".
 */
export function buildWeeklySchedule({ tasks, slots, workLogs = [], now, mode = 'split', startDate = now.date }) {
  const weekDates = getComingWeekDates(startDate);
  const activeSorted = sortTasksForScheduling(tasks);

  const allottedTasks = activeSorted.filter((t) => t.allotted !== false);
  const unallottedTasks = activeSorted.filter((t) => t.allotted === false);

  const intervals = buildEffectiveIntervals(slots, weekDates, now, workLogs);

  const { blocks, overflow } =
    mode === 'whole' ? packWholeMode(allottedTasks, intervals) : packSplitMode(allottedTasks, intervals);

  const unallottedBacklog = unallottedTasks.map((t) => ({
    ...t,
    unscheduledMins: t.remainingEffortMins,
    reason: 'In backlog — click "Auto Allot" or log in a day slot',
  }));

  const unscheduled = [...unallottedBacklog, ...overflow];

  const dayGroups = weekDates.map((day) => {
    const daySlots = slots
      .filter((s) => s.date === day.date)
      .sort((a, b) => a.startMins - b.startMins);
    const dayBlocks = blocks.filter((b) => b.date === day.date);
    const effectiveDayIntervals = intervals.filter((iv) => iv.date === day.date);
    const availableMins = effectiveDayIntervals.reduce((acc, iv) => acc + (iv.endMins - iv.startMins), 0);
    const presetAvailableMins = getDayPresetAvailabilityMins(slots, day.date);
    const loggedWorkedMins = getDayWorkedMins(workLogs, day.date);
    const scheduledMins = dayBlocks.reduce((acc, b) => acc + b.durationMins, 0);

    return {
      ...day,
      slots: daySlots,
      effectiveIntervals: effectiveDayIntervals,
      blocks: dayBlocks,
      presetAvailableMins,
      loggedWorkedMins,
      availableMins,
      scheduledMins,
      freeMins: Math.max(0, availableMins - scheduledMins),
    };
  });

  const totalAvailableMins = dayGroups.reduce((acc, d) => acc + d.availableMins, 0);
  const totalScheduledMins = blocks.reduce((acc, b) => acc + b.durationMins, 0);
  const totalUnscheduledMins = unscheduled.reduce((acc, t) => acc + t.unscheduledMins, 0);

  return {
    mode,
    weekDates,
    intervals,
    blocks,
    dayGroups,
    unscheduled,
    summary: {
      totalAvailableMins,
      totalScheduledMins,
      totalFreeMins: Math.max(0, totalAvailableMins - totalScheduledMins),
      totalUnscheduledMins,
    },
  };
}

/**
 * Find what the user should work on right now given the generated weekly schedule.
 */
export function findCurrentTodo(schedule, now) {
  const activeBlock = schedule.blocks.find(
    (b) => b.date === now.date && b.startMins <= now.mins && now.mins < b.endMins
  );
  if (activeBlock) {
    return { status: 'active_now', block: activeBlock };
  }

  const nextBlock = schedule.blocks.find(
    (b) => b.date > now.date || (b.date === now.date && b.startMins >= now.mins)
  );
  if (nextBlock) {
    return { status: 'upcoming', block: nextBlock };
  }

  return { status: 'clear', block: null };
}
