import { formatDuration, minsToTimeStr } from '../src/core/time.js';
import { escapeHtml } from './dom.js';

export function renderCalendarTab(container, { state, schedule, onAction }) {
  const { summary, dayGroups, unscheduled, mode } = schedule;
  const activeTasks = state.tasks.filter((t) => t.status !== 'Completed' && t.remainingEffortMins > 0);

  const summaryHtml = `
    <div class="summary-strip">
      <div class="stat-card">
        <div class="stat-label">Week Availability</div>
        <div class="stat-value">${formatDuration(summary.totalAvailableMins)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Scheduled Blocks</div>
        <div class="stat-value">${formatDuration(summary.totalScheduledMins)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Open Free Time</div>
        <div class="stat-value">${formatDuration(summary.totalFreeMins)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Backlog / Unscheduled</div>
        <div class="stat-value" style="color:${summary.totalUnscheduledMins > 0 ? '#fde68a' : '#86efac'}">
          ${formatDuration(summary.totalUnscheduledMins)}
        </div>
      </div>
    </div>
  `;

  const toolbarHtml = `
    <div class="calendar-toolbar">
      <div>
        <strong>Dynamic Coming Week</strong>
        <span class="day-meta" style="margin-left:8px;">
          Packing: <strong>${mode === 'split' ? 'Split across slots' : 'Whole tasks only'}</strong>
        </span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-primary btn-sm" data-cal-action="open-bot-add">+ Speak / Add Task</button>
        <button class="btn btn-secondary btn-sm" data-cal-action="open-add-slot">+ Add Availability Slot</button>
      </div>
    </div>
  `;

  const taskSelectOptions =
    `<option value="__unplanned__">+ Unplanned / Other work (not in to-do)</option>` +
    activeTasks
      .map(
        (t) =>
          `<option value="${escapeHtml(t.id)}" data-rem="${t.remainingEffortMins}">${escapeHtml(t.title)} (${escapeHtml(
            t.priority
          )} · Rem ${t.remainingEffortMins}m)</option>`
      )
      .join('');

  const daysHtml = dayGroups
    .map((day) => {
      const slotItems =
        day.slots.length === 0
          ? `<div class="empty-slot-hint">No availability entered</div>`
          : day.slots
              .map((slot) => {
                const slotBlocks = day.blocks.filter(
                  (b) => b.startMins >= slot.startMins && b.endMins <= slot.endMins
                );
                const slotUsedMins = state.workLogs
                  .filter((r) => r.slotId === slot.id)
                  .reduce((sum, r) => sum + (Number(r.workedSessionMins) || 0), 0);

                const blocksHtml =
                  slotBlocks.length === 0
                    ? `<div class="empty-slot-hint">Open window (${formatDuration(
                        Math.max(0, slot.endMins - slot.startMins - slotUsedMins)
                      )})</div>`
                    : slotBlocks
                        .map((b) => {
                          const hasDynamicChange = b.dynamicTotalEffortMins !== b.initialEffortMins;
                          return `
                            <div class="time-block priority-${escapeHtml(b.priority)}">
                              <div class="block-time">
                                <span>${minsToTimeStr(b.startMins)}–${minsToTimeStr(b.endMins)}</span>
                                <span>${formatDuration(b.durationMins)}</span>
                              </div>
                              <div class="block-title">${escapeHtml(b.taskTitle)}</div>
                              <div class="block-tags">
                                <span class="tag tag-${escapeHtml(b.priority)}">${escapeHtml(b.priority)}</span>
                                ${
                                  b.isSplit
                                    ? `<span class="tag tag-split">Part ${b.partIndex}/${b.totalParts}</span>`
                                    : ''
                                }
                                ${
                                  hasDynamicChange
                                    ? `<span class="tag tag-dynamic">${b.dynamicTotalEffortMins}m total (was ${b.initialEffortMins}m)</span>`
                                    : ''
                                }
                              </div>
                              <div class="block-actions">
                                <button class="btn btn-secondary btn-sm" data-cal-action="focus-task" data-task-id="${escapeHtml(
                                  b.taskId
                                )}">Start</button>
                                <button class="btn btn-success btn-sm" data-cal-action="done-task" data-task-id="${escapeHtml(
                                  b.taskId
                                )}">Done</button>
                                <button class="btn btn-warn btn-sm" data-cal-action="stop-task" data-task-id="${escapeHtml(
                                  b.taskId
                                )}">Stop</button>
                              </div>
                            </div>
                          `;
                        })
                        .join('');

                const manualSlotLogHtml = `
                      <details class="slot-manual-log">
                        <summary>+ Log task done in this slot</summary>
                        <form class="slot-manual-form" data-slot-log-form data-date="${day.date}" data-slot-id="${escapeHtml(
                        slot.id
                      )}">
                          <select class="select-input" name="taskId" required>
                            ${taskSelectOptions}
                          </select>
                          <div data-unplanned-wrap style="display:none;">
                            <input class="text-input" name="unplannedTitle" type="text" placeholder="What did you do? (e.g. Unexpected call)" />
                          </div>
                          <div class="slot-manual-inputs">
                            <div>
                              <span class="day-meta">Worked (m)</span>
                              <input class="text-input" name="workedMins" type="number" min="1" max="1440" value="30" required />
                            </div>
                            <div data-rem-wrap>
                              <span class="day-meta">Rem (m)</span>
                              <input class="text-input" name="remainingMins" type="number" min="0" max="1440" value="0" required />
                            </div>
                            <button class="btn btn-primary btn-sm" type="submit">Log</button>
                          </div>
                        </form>
                      </details>
                    `;

                return `
                  <div class="slot-box">
                    <div class="slot-header">
                      <span>${minsToTimeStr(slot.startMins)}–${minsToTimeStr(slot.endMins)} ${
                  slot.label ? `· ${escapeHtml(slot.label)}` : ''
                }${slotUsedMins > 0 ? ` · ${slotUsedMins}m logged` : ''}</span>
                      <button class="slot-delete" title="Remove slot" data-cal-action="delete-slot" data-slot-id="${escapeHtml(
                        slot.id
                      )}">&times;</button>
                    </div>
                    ${blocksHtml}
                    ${manualSlotLogHtml}
                  </div>
                `;
              })
              .join('');

      const renderedBlockIds = new Set();
      for (const slot of day.slots) {
        for (const b of day.blocks) {
          if (b.startMins >= slot.startMins && b.endMins <= slot.endMins) {
            renderedBlockIds.add(b.blockId);
          }
        }
      }
      const extraBlocks = day.blocks.filter((b) => !renderedBlockIds.has(b.blockId));
      const extraHtml = extraBlocks
        .map(
          (b) => `
          <div class="time-block priority-${escapeHtml(b.priority)}">
            <div class="block-time">
              <span>${minsToTimeStr(b.startMins)}–${minsToTimeStr(b.endMins)}</span>
              <span>${formatDuration(b.durationMins)}</span>
            </div>
            <div class="block-title">${escapeHtml(b.taskTitle)}</div>
            <div class="block-actions">
              <button class="btn btn-secondary btn-sm" data-cal-action="focus-task" data-task-id="${escapeHtml(
                b.taskId
              )}">Start</button>
              <button class="btn btn-success btn-sm" data-cal-action="done-task" data-task-id="${escapeHtml(
                b.taskId
              )}">Done</button>
              <button class="btn btn-warn btn-sm" data-cal-action="stop-task" data-task-id="${escapeHtml(
                b.taskId
              )}">Stop</button>
            </div>
          </div>
        `
        )
        .join('');

      return `
        <div class="day-col ${day.isToday ? 'is-today' : ''}">
          <div class="day-header">
            <div>
              <div class="day-title">${day.dayShort}, ${day.monthShort} ${day.dayNum}</div>
              <div class="day-meta">${formatDuration(day.scheduledMins)} sched / ${formatDuration(day.presetAvailableMins)} avail</div>
              ${
                day.loggedWorkedMins > 0
                  ? `<div class="day-meta" style="color:#86efac;">Logged: ${formatDuration(
                      day.loggedWorkedMins
                    )} / ${formatDuration(day.presetAvailableMins)}</div>`
                  : ''
              }
            </div>
            <div style="display:flex;align-items:center;gap:5px;">
              ${day.isToday ? `<span class="day-badge">Today</span>` : ''}
              <button class="btn btn-danger btn-sm day-icon-btn" data-cal-action="log-unplanned-day" data-date="${day.date}" title="Log unplanned event on ${day.dayShort}" aria-label="Log unplanned event on ${day.dayShort}">!</button>
              <button class="btn btn-secondary btn-sm day-icon-btn" data-cal-action="add-slot-day" data-date="${day.date}" title="Add slot on ${day.dayShort}" aria-label="Add slot on ${day.dayShort}">+</button>
            </div>
          </div>
          ${slotItems}
          ${extraHtml}
        </div>
      `;
    })
    .join('');

  const unscheduledHtml = `
    <div class="card unscheduled-panel">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <h3 style="margin:0;font-size:0.98rem;">Unscheduled Backlog (${unscheduled.length})</h3>
          <div class="day-meta">New tasks appear here first. Run Auto Allot to pack them into days with availability, or log them inside any slot above.</div>
        </div>
        <button id="auto-allot-btn" class="btn btn-primary btn-sm" data-cal-action="auto-allot" ${
          activeTasks.length === 0 ? 'disabled' : ''
        }>
          Auto Allot
        </button>
      </div>
      ${
        unscheduled.length === 0
          ? `<div class="empty-slot-hint">All active tasks are allotted onto your availability slots.</div>`
          : `<div class="task-list" style="max-height:260px;">
              ${unscheduled
                .map(
                  (t) => `
                <div class="task-item">
                  <div>
                    <strong>${escapeHtml(t.title)}</strong>
                    <span class="tag tag-${escapeHtml(t.priority)}" style="margin-left:6px;">${escapeHtml(
                    t.priority
                  )}</span>
                    <div class="day-meta">
                      Init: ${t.initialEffortMins}m · Worked: ${t.workedEffortMins}m · Rem: <strong>${
                    t.remainingEffortMins
                  }m</strong> · Dynamic: ${t.dynamicTotalEffortMins}m
                    </div>
                    <div class="day-meta">${escapeHtml(t.reason)}</div>
                  </div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;">
                    <button class="btn btn-secondary btn-sm" data-cal-action="focus-task" data-task-id="${escapeHtml(
                      t.id
                    )}">Focus</button>
                    <button class="btn btn-warn btn-sm" data-cal-action="stop-task" data-task-id="${escapeHtml(
                      t.id
                    )}">Stop</button>
                  </div>
                </div>
              `
                )
                .join('')}
            </div>`
      }
    </div>
  `;

  container.innerHTML = `
    ${summaryHtml}
    ${toolbarHtml}
    <div class="week-grid">${daysHtml}</div>
    ${unscheduledHtml}
  `;

  container.querySelectorAll('[data-cal-action]').forEach((el) => {
    el.addEventListener('click', () => {
      onAction(el.dataset.calAction, {
        taskId: el.dataset.taskId,
        slotId: el.dataset.slotId,
        date: el.dataset.date,
      });
    });
  });

  container.querySelectorAll('[data-slot-log-form]').forEach((form) => {
    const select = form.querySelector('select[name="taskId"]');
    const unplannedWrap = form.querySelector('[data-unplanned-wrap]');
    const unplannedInput = form.querySelector('input[name="unplannedTitle"]');
    const remWrap = form.querySelector('[data-rem-wrap]');
    const workedInput = form.querySelector('input[name="workedMins"]');
    const remInput = form.querySelector('input[name="remainingMins"]');

    const syncDefaultsFromTask = () => {
      const isUnplanned = select?.value === '__unplanned__';
      if (unplannedWrap) unplannedWrap.style.display = isUnplanned ? 'block' : 'none';
      if (unplannedInput) unplannedInput.required = isUnplanned;
      if (remWrap) remWrap.style.display = isUnplanned ? 'none' : 'block';
      if (remInput) remInput.required = !isUnplanned;

      if (isUnplanned) {
        if (workedInput) workedInput.value = 30;
        if (remInput) remInput.value = 0;
        return;
      }

      const opt = select?.selectedOptions?.[0];
      const rem = Number(opt?.dataset?.rem || 30);
      const defaultWorked = Math.min(30, rem);
      if (workedInput) workedInput.value = defaultWorked;
      if (remInput) remInput.value = Math.max(0, rem - defaultWorked);
    };
    syncDefaultsFromTask();
    select?.addEventListener('change', syncDefaultsFromTask);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (select?.value === '__unplanned__') {
        onAction('manual-log-unplanned', {
          date: form.dataset.date,
          slotId: form.dataset.slotId,
          title: unplannedInput?.value?.trim() || '',
          workedMins: Number(workedInput?.value),
        });
        return;
      }
      onAction('manual-log-slot', {
        date: form.dataset.date,
        slotId: form.dataset.slotId,
        taskId: select?.value,
        workedMins: Number(workedInput?.value),
        remainingMins: Number(remInput?.value),
      });
    });
  });
}
