/**
 * Month-end analytics aggregation, pie chart datasets, and CSV export.
 */

/** Return sorted list of available YYYY-MM months from logs plus `currentMonth`. */
export function getAvailableMonths(workLogs, currentMonth) {
  const set = new Set([currentMonth]);
  for (const row of workLogs) {
    if (row.month) set.add(row.month);
  }
  return [...set].sort((a, b) => b.localeCompare(a));
}

/** Build monthly summary KPIs and 3 pie-chart datasets for `selectedMonth`. */
export function buildMonthlyReport(workLogs, scheduleSummary, selectedMonth) {
  const rows = workLogs.filter((r) => r.month === selectedMonth);

  const totalWorkedMins = rows.reduce((sum, r) => sum + (r.workedSessionMins || 0), 0);
  const completedCount = rows.filter((r) => r.outcome === 'Completed').length;
  const stoppedCount = rows.filter((r) => r.outcome === 'Stopped').length;
  const unplannedCount = rows.filter((r) => r.outcome === 'Unplanned').length;

  const priorityMins = { High: 0, Medium: 0, Low: 0, Unplanned: 0 };
  for (const r of rows) {
    if (priorityMins[r.priority] !== undefined) {
      priorityMins[r.priority] += r.workedSessionMins || 0;
    }
  }

  const latestByTask = new Map();
  for (const r of rows) {
    const existing = latestByTask.get(r.taskId);
    if (!existing || (r.loggedAt || '') > (existing.loggedAt || '')) {
      latestByTask.set(r.taskId, r);
    }
  }
  let initialSum = 0;
  let dynamicSum = 0;
  for (const r of latestByTask.values()) {
    initialSum += r.initialEffortMins || 0;
    dynamicSum += r.dynamicTotalAfterMins || 0;
  }
  const effortVarianceMins = dynamicSum - initialSum;

  const priorityPie = [
    { label: 'High Priority', value: priorityMins.High, color: '#ef4444' },
    { label: 'Medium Priority', value: priorityMins.Medium, color: '#f59e0b' },
    { label: 'Low Priority', value: priorityMins.Low, color: '#14b8a6' },
    { label: 'Unplanned', value: priorityMins.Unplanned, color: '#64748b' },
  ];

  const outcomePie = [
    { label: 'Completed', value: completedCount, color: '#22c55e' },
    { label: 'Stopped (Carry-over)', value: stoppedCount, color: '#8b5cf6' },
    { label: 'Unplanned', value: unplannedCount, color: '#64748b' },
  ];

  const utilizationPie = [
    { label: 'Worked (Month)', value: totalWorkedMins, color: '#6366f1' },
    { label: 'Scheduled (Week)', value: scheduleSummary?.totalScheduledMins || 0, color: '#38bdf8' },
    { label: 'Open Availability', value: scheduleSummary?.totalFreeMins || 0, color: '#334155' },
  ];

  return {
    selectedMonth,
    rows,
    kpis: {
      totalWorkedMins,
      sessionsCount: rows.length,
      completedCount,
      stoppedCount,
      effortVarianceMins,
      tasksTouchedCount: latestByTask.size,
    },
    charts: {
      priorityPie,
      outcomePie,
      utilizationPie,
    },
  };
}

function csvEscape(val) {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** Export work logs as clean RFC-4180 CSV text. */
export function workLogsToCsv(rows) {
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

  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(
      [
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
        r.dayAvailableMins ?? 0,
        r.dayWorkedTotalMins ?? r.workedSessionMins,
        r.outcome,
        r.loggedAt,
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  return lines.join('\n');
}
