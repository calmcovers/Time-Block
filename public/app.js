import {
  formatDuration,
  getComingWeekDates,
  getNowSnapshot,
  minsToTimeStr,
  timeStrToMins,
  toLocalMonthString,
} from './src/core/time.js';
import {
  parseBotIntent,
  parseEffortMinutes,
  parseTaskText,
  parseTaskWithPocketPal,
} from './src/core/parser.js';
import { buildWeeklySchedule, findCurrentTodo } from './src/core/scheduler.js';
import {
  STORAGE_KEY,
  createDemoState,
  createEmptyState,
  createSlotRecord,
  createTaskRecord,
  logTaskSession,
  logUnplannedWorkSession,
  markAllActiveTasksAllotted,
  normalizeState,
} from './src/core/state.js';
import { buildMonthlyReport, getAvailableMonths, workLogsToCsv } from './src/core/analytics.js';
import {
  extractSpreadsheetId,
  getEffectiveSheetUrl,
  pullWorkspaceFromGoogleSheet,
  syncMonthToGoogleSheet,
} from './src/core/sheetsSync.js';
import { escapeHtml } from './ui/dom.js';
import { renderCalendarTab } from './ui/calendar.js';
import { renderBotTab } from './ui/bot.js';
import { renderReportsTab } from './ui/reports.js';
import { renderSettingsModal } from './ui/settings.js';

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;

let state = null;
let activeTab = 'calendar';
let selectedMonth = toLocalMonthString(new Date());
let reportPriorityFilter = 'All';
let isListening = false;
let isSyncingSheet = false;
let activeRecognition = null;

state = loadState();

const botMessages = [
  {
    role: 'bot',
    text: 'Ready! Speak or type a task to add it to your Unscheduled Backlog, ask "What\'s my to-do?", or tell me when you stop a task so I can log remaining effort.',
  },
];

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.tasks) && Array.isArray(parsed.slots)) {
        return normalizeState(parsed);
      }
    }
  } catch {
    // Ignore corrupt localStorage and seed clean demo data
  }
  const seeded = createDemoState(new Date());
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
  } catch {
    // Ignore storage quota errors
  }
  return seeded;
}

function saveState(nextState = state) {
  state = nextState;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in restricted modes
  }
}

function showToast(message) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function getActiveElapsedSecs() {
  if (!state.activeSession?.startedAtMs) return 0;
  return Math.max(0, Math.floor((Date.now() - state.activeSession.startedAtMs) / 1000));
}

function getScheduleContext() {
  const nowDate = new Date();
  const now = getNowSnapshot(nowDate);
  const schedule = buildWeeklySchedule({
    tasks: state.tasks,
    slots: state.slots,
    workLogs: state.workLogs,
    now,
    mode: state.settings.schedulingMode,
    startDate: now.date,
  });
  const todoLookup = findCurrentTodo(schedule, now);
  return { nowDate, now, schedule, todoLookup };
}

function renderAll() {
  const { nowDate, schedule, todoLookup } = getScheduleContext();

  const pillLabel = document.getElementById('mode-pill-label');
  if (pillLabel) {
    pillLabel.textContent = state.settings.schedulingMode === 'split' ? 'Split' : 'Whole';
  }

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === activeTab);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `tab-${activeTab}`);
  });

  if (activeTab === 'calendar') {
    renderCalendarTab(document.getElementById('tab-calendar'), {
      state,
      schedule,
      onAction: handleCalendarAction,
    });
  } else if (activeTab === 'bot') {
    renderBotTab(document.getElementById('tab-bot'), {
      state,
      todoLookup,
      messages: botMessages,
      activeElapsedSecs: getActiveElapsedSecs(),
      isListening,
      speechSupported: Boolean(SpeechRec),
      onAction: handleBotAction,
    });
  } else if (activeTab === 'reports') {
    const currentMonth = toLocalMonthString(nowDate);
    const months = getAvailableMonths(state.workLogs, currentMonth);
    if (!months.includes(selectedMonth)) selectedMonth = currentMonth;
    const report = buildMonthlyReport(state.workLogs, schedule.summary, selectedMonth);
    renderReportsTab(document.getElementById('tab-reports'), {
      state,
      months,
      report,
      filterPriority: reportPriorityFilter,
      isSyncing: isSyncingSheet,
      onAction: handleReportsAction,
    });
  }
}

function switchTab(tab) {
  activeTab = tab;
  renderAll();
}

function startTaskSession(taskId) {
  const task = state.tasks.find((t) => t.id === taskId && t.status !== 'Completed');
  if (!task) return;
  saveState({
    ...state,
    activeSession: { taskId: task.id, startedAtMs: Date.now() },
  });
  showToast(`Started timer for "${task.title}"`);
  renderAll();
}

function completeTaskQuick(taskId) {
  const task = state.tasks.find((t) => t.id === taskId && t.status !== 'Completed');
  if (!task) return;
  const elapsedMins =
    state.activeSession?.taskId === taskId ? Math.max(1, Math.round(getActiveElapsedSecs() / 60)) : 0;
  const workedSessionMins = elapsedMins > 0 ? elapsedMins : task.remainingEffortMins;

  const res = logTaskSession(state, {
    taskId,
    workedSessionMins,
    remainingAfterMins: 0,
    nowDate: new Date(),
  });
  saveState(res.state);
  botMessages.push({
    role: 'bot',
    text: `Completed "${task.title}" (${workedSessionMins}m logged against ${res.logRow.dayAvailableMins}m preset daily availability).`,
  });
  showToast(`Completed "${task.title}"`);
  renderAll();
}

function openModal(renderFn) {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  if (!backdrop || !card) return;
  backdrop.classList.remove('hidden');
  renderFn(card);
}

function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  if (backdrop) backdrop.classList.add('hidden');
}

function openStopModal(taskId) {
  const task = state.tasks.find((t) => t.id === taskId && t.status !== 'Completed');
  if (!task) {
    showToast('No active pending task to stop.');
    return;
  }

  const elapsedMins =
    state.activeSession?.taskId === taskId ? Math.round(getActiveElapsedSecs() / 60) : 0;
  const defaultWorked = elapsedMins > 0 ? elapsedMins : Math.min(15, task.remainingEffortMins);
  const defaultRemaining = Math.max(0, task.remainingEffortMins - defaultWorked);

  openModal((card) => {
    card.innerHTML = `
      <div class="modal-header">
        <h2>Task Stopped — Log Remaining Effort</h2>
        <button id="stop-cancel-btn" class="btn btn-secondary btn-sm" type="button">Cancel</button>
      </div>
      <div style="margin-bottom:10px;">
        <strong>${escapeHtml(task.title)}</strong>
        <span class="tag tag-${escapeHtml(task.priority)}" style="margin-left:6px;">${escapeHtml(task.priority)}</span>
        <div class="day-meta" style="margin-top:4px;">
          Initial Estimate: ${task.initialEffortMins}m · Previously Worked: ${task.workedEffortMins}m · Current Remaining: ${task.remainingEffortMins}m
        </div>
      </div>

      <form id="stop-effort-form">
        <div class="form-group">
          <label for="stop-worked-input">1. Effort Worked This Session (minutes)</label>
          <div class="quick-chips" style="margin-bottom:6px;">
            ${[15, 30, 45, 60]
              .map((m) => `<button type="button" class="chip" data-set-worked="${m}">${m}m</button>`)
              .join('')}
          </div>
          <input id="stop-worked-input" class="text-input" type="number" min="0" max="1440" value="${defaultWorked}" required />
        </div>

        <div class="form-group">
          <label for="stop-remaining-input">2. How much effort is remaining? (minutes)</label>
          <div class="quick-chips" style="margin-bottom:6px;">
            ${[0, 15, 30, 45, 60, 90]
              .map(
                (m) =>
                  `<button type="button" class="chip" data-set-remaining="${m}">${
                    m === 0 ? '0m (Done)' : `${m}m`
                  }</button>`
              )
              .join('')}
            ${SpeechRec ? `<button type="button" id="stop-voice-btn" class="chip">🎙️ Speak Remaining</button>` : ''}
          </div>
          <input id="stop-remaining-input" class="text-input" type="number" min="0" max="1440" value="${defaultRemaining}" required />
        </div>

        <div id="stop-dynamic-preview" class="dynamic-preview"></div>

        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="submit" class="btn btn-primary">Save &amp; Update Schedule</button>
        </div>
      </form>
    `;

    const workedInput = card.querySelector('#stop-worked-input');
    const remInput = card.querySelector('#stop-remaining-input');
    const preview = card.querySelector('#stop-dynamic-preview');

    function updatePreview() {
      const w = Math.max(0, Math.round(Number(workedInput.value) || 0));
      const r = Math.max(0, Math.round(Number(remInput.value) || 0));
      const totalWorked = task.workedEffortMins + w;
      const dynTotal = totalWorked + r;
      const delta = dynTotal - task.initialEffortMins;
      const deltaStr = delta === 0 ? 'on original estimate' : `${delta > 0 ? '+' : ''}${delta}m vs initial`;
      preview.innerHTML = `
        <strong>Dynamic Effort Update:</strong><br/>
        Initial: <strong>${task.initialEffortMins}m</strong> &rarr;
        Worked: <strong>${totalWorked}m</strong> + Remaining: <strong>${r}m</strong> =
        <strong>${dynTotal}m total</strong> (${deltaStr})
      `;
    }

    updatePreview();
    workedInput.addEventListener('input', updatePreview);
    remInput.addEventListener('input', updatePreview);

    card.querySelectorAll('[data-set-worked]').forEach((btn) => {
      btn.addEventListener('click', () => {
        workedInput.value = btn.dataset.setWorked;
        updatePreview();
      });
    });

    card.querySelectorAll('[data-set-remaining]').forEach((btn) => {
      btn.addEventListener('click', () => {
        remInput.value = btn.dataset.setRemaining;
        updatePreview();
      });
    });

    card.querySelector('#stop-voice-btn')?.addEventListener('click', () => {
      startOneShotSpeech((transcript) => {
        const mins = parseEffortMinutes(transcript);
        if (mins !== null) {
          remInput.value = mins;
          updatePreview();
          showToast(`Heard remaining effort: ${mins}m`);
        } else {
          showToast(`Heard "${transcript}" — couldn't extract minutes.`);
        }
      });
    });

    card.querySelector('#stop-cancel-btn')?.addEventListener('click', closeModal);

    card.querySelector('#stop-effort-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const workedSessionMins = Math.max(0, Math.round(Number(workedInput.value) || 0));
      const remainingAfterMins = Math.max(0, Math.round(Number(remInput.value) || 0));

      const res = logTaskSession(state, {
        taskId: task.id,
        workedSessionMins,
        remainingAfterMins,
        nowDate: new Date(),
      });
      saveState(res.state);
      closeModal();

      botMessages.push({
        role: 'bot',
        text:
          remainingAfterMins === 0
            ? `Logged ${workedSessionMins}m worked and marked "${task.title}" completed (Dynamic total: ${res.updatedTask.dynamicTotalEffortMins}m).`
            : `Updated "${task.title}": ${res.updatedTask.workedEffortMins}m worked + ${remainingAfterMins}m remaining = ${res.updatedTask.dynamicTotalEffortMins}m total (initial ${task.initialEffortMins}m).`,
      });
      showToast('Session logged & calendar updated');
      renderAll();
    });
  });
}

function openQuickSlotModal(presetDate) {
  const { now } = getScheduleContext();
  const weekDates = getComingWeekDates(now.date);
  const dateOptions = weekDates
    .map(
      (d) =>
        `<option value="${d.date}" ${d.date === (presetDate || now.date) ? 'selected' : ''}>${d.dayShort}, ${
          d.monthShort
        } ${d.dayNum} (${d.date})</option>`
    )
    .join('');

  openModal((card) => {
    card.innerHTML = `
      <div class="modal-header">
        <h2>Add Availability Slot</h2>
        <button id="slot-cancel-btn" class="btn btn-secondary btn-sm" type="button">Cancel</button>
      </div>
      <form id="quick-slot-form">
        <div class="form-group">
          <label for="qs-date">Day</label>
          <select id="qs-date" class="select-input">${dateOptions}</select>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div class="form-group">
            <label for="qs-start">Start Time</label>
            <input id="qs-start" class="text-input" type="time" value="18:00" required />
          </div>
          <div class="form-group">
            <label for="qs-end">End Time</label>
            <input id="qs-end" class="text-input" type="time" value="20:00" required />
          </div>
        </div>
        <div class="form-group">
          <label for="qs-label">Label (optional)</label>
          <input id="qs-label" class="text-input" type="text" placeholder="e.g. Evening Focus" />
        </div>
        <div style="display:flex;justify-content:flex-end;">
          <button type="submit" class="btn btn-primary">Add Availability Slot</button>
        </div>
      </form>
    `;

    card.querySelector('#slot-cancel-btn')?.addEventListener('click', closeModal);
    card.querySelector('#quick-slot-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const date = card.querySelector('#qs-date').value;
      const startMins = timeStrToMins(card.querySelector('#qs-start').value);
      const endMins = timeStrToMins(card.querySelector('#qs-end').value);
      const label = card.querySelector('#qs-label').value;

      if (startMins === null || endMins === null || endMins <= startMins) {
        showToast('End time must be after start time.');
        return;
      }
      const nextSlots = [...state.slots, createSlotRecord({ date, startMins, endMins, label })];
      saveState({ ...state, slots: nextSlots });
      closeModal();
      showToast('Availability slot added');
      renderAll();
    });
  });
}

function openUnplannedEventModal(presetDate) {
  const { now } = getScheduleContext();
  const weekDates = getComingWeekDates(now.date);
  const dateOptions = weekDates
    .map(
      (d) =>
        `<option value="${d.date}" ${d.date === (presetDate || now.date) ? 'selected' : ''}>${d.dayShort}, ${
          d.monthShort
        } ${d.dayNum} (${d.date})</option>`
    )
    .join('');

  openModal((card) => {
    card.innerHTML = `
      <div class="modal-header">
        <h2>Log Unplanned Event</h2>
        <button id="up-cancel-btn" class="btn btn-secondary btn-sm" type="button">Cancel</button>
      </div>
      <div class="day-meta" style="margin-bottom:10px;">
        Records off-list work directly into your logs &amp; reports without needing an availability slot or polluting your Task Pool.
      </div>
      <form id="unplanned-event-form">
        <div class="form-group">
          <label for="up-date">Day</label>
          <select id="up-date" class="select-input">${dateOptions}</select>
        </div>
        <div class="form-group">
          <label for="up-title">What did you do?</label>
          <input id="up-title" class="text-input" type="text" placeholder="e.g. Unexpected call, errand, distraction" required />
        </div>
        <div class="form-group">
          <label for="up-worked">Worked (minutes)</label>
          <div class="quick-chips" style="margin-bottom:6px;">
            ${[15, 30, 45, 60]
              .map((m) => `<button type="button" class="chip" data-up-worked="${m}">${m}m</button>`)
              .join('')}
          </div>
          <input id="up-worked" class="text-input" type="number" min="1" max="1440" value="30" required />
        </div>
        <div style="display:flex;justify-content:flex-end;">
          <button type="submit" class="btn btn-danger">Log Unplanned Event</button>
        </div>
      </form>
    `;

    const workedInput = card.querySelector('#up-worked');
    card.querySelectorAll('[data-up-worked]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (workedInput) workedInput.value = btn.dataset.upWorked;
      });
    });

    card.querySelector('#up-cancel-btn')?.addEventListener('click', closeModal);
    card.querySelector('#up-title')?.focus();

    card.querySelector('#unplanned-event-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const date = card.querySelector('#up-date').value;
      const title = card.querySelector('#up-title').value.trim();
      const workedMins = Number(workedInput.value);
      if (!title || !Number.isFinite(workedMins) || workedMins <= 0) {
        showToast('Enter what you did and valid worked minutes.');
        return;
      }
      const res = logUnplannedWorkSession(state, {
        title,
        workedSessionMins: workedMins,
        nowDate: new Date(),
        targetDateStr: date,
        slotId: null,
      });
      saveState(res.state);
      closeModal();
      showToast(
        `Logged unplanned "${res.logRow.taskTitle}" (${res.logRow.workedSessionMins}m) on ${res.logRow.date}`
      );
      renderAll();
    });
  });
}

function openManualTaskModal() {
  openModal((card) => {
    card.innerHTML = `
      <div class="modal-header">
        <h2>Add Task to Backlog</h2>
        <button id="mt-cancel-btn" class="btn btn-secondary btn-sm" type="button">Cancel</button>
      </div>
      <form id="manual-task-form">
        <div class="form-group">
          <label for="mt-title">Task Title</label>
          <input id="mt-title" class="text-input" type="text" placeholder="e.g. Finish Q4 Report" required />
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div class="form-group">
            <label for="mt-effort">Effort (minutes)</label>
            <input id="mt-effort" class="text-input" type="number" min="5" max="1440" value="45" required />
          </div>
          <div class="form-group">
            <label for="mt-priority">Priority</label>
            <select id="mt-priority" class="select-input">
              <option value="High">High</option>
              <option value="Medium" selected>Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;">
          <button type="submit" class="btn btn-primary">Add to Unscheduled Backlog</button>
        </div>
      </form>
    `;

    card.querySelector('#mt-cancel-btn')?.addEventListener('click', closeModal);
    card.querySelector('#manual-task-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = card.querySelector('#mt-title').value.trim();
      const effortMins = Number(card.querySelector('#mt-effort').value);
      const priority = card.querySelector('#mt-priority').value;
      if (!title) return;
      const newTask = createTaskRecord({ title, effortMins, priority, allotted: false });
      saveState({ ...state, tasks: [...state.tasks, newTask] });
      closeModal();
      showToast(`Added "${newTask.title}" to Unscheduled Backlog`);
      renderAll();
    });
  });
}

function openSettingsModal() {
  const { now } = getScheduleContext();
  const weekDates = getComingWeekDates(now.date);

  openModal((card) => {
    renderSettingsModal(card, {
      state,
      weekDates,
      onSaveSettings: (patch) => {
        saveState({ ...state, settings: { ...state.settings, ...patch } });
        renderAll();
        openSettingsModal();
      },
      onAddSlot: ({ date, startMins, endMins, label }) => {
        if (startMins === null || endMins === null || endMins <= startMins) {
          showToast('End time must be after start time.');
          return;
        }
        saveState({
          ...state,
          slots: [...state.slots, createSlotRecord({ date, startMins, endMins, label })],
        });
        showToast('Slot added');
        renderAll();
        openSettingsModal();
      },
      onDeleteSlot: (slotId) => {
        saveState({ ...state, slots: state.slots.filter((s) => s.id !== slotId) });
        renderAll();
        openSettingsModal();
      },
      onResetDemo: () => {
        saveState(createDemoState(new Date()));
        closeModal();
        showToast('Demo week & history loaded');
        renderAll();
      },
      onClearAll: () => {
        saveState(createEmptyState());
        closeModal();
        showToast('All local data cleared');
        renderAll();
      },
      onTestPocketPal: async (url) => {
        try {
          const res = await fetch(`${String(url).replace(/\/+$/, '')}/v1/models`);
          showToast(res.ok ? 'PocketPal reachable!' : `PocketPal responded ${res.status}`);
        } catch {
          showToast('PocketPal not reachable on that URL (using built-in local parser).');
        }
      },
      onClose: closeModal,
    });
  });
}

function resolveCurrentTargetTaskId() {
  if (state.activeSession?.taskId) {
    const active = state.tasks.find((t) => t.id === state.activeSession.taskId && t.status !== 'Completed');
    if (active) return active.id;
  }
  const { todoLookup } = getScheduleContext();
  if (todoLookup.block) return todoLookup.block.taskId;
  const fallback = state.tasks.find((t) => t.status !== 'Completed');
  return fallback?.id || null;
}

function handleAskTodo() {
  const { todoLookup, schedule } = getScheduleContext();
  if (todoLookup.status === 'active_now') {
    const b = todoLookup.block;
    botMessages.push({
      role: 'bot',
      text: `Right now (${minsToTimeStr(b.startMins)}–${minsToTimeStr(b.endMins)}): work on "${
        b.taskTitle
      }" [${b.priority}]. Block duration: ${formatDuration(b.durationMins)} (${b.remainingEffortMins}m left on task).`,
    });
  } else if (todoLookup.status === 'upcoming') {
    const b = todoLookup.block;
    botMessages.push({
      role: 'bot',
      text: `You are between slots. Next up on ${b.date} at ${minsToTimeStr(b.startMins)}–${minsToTimeStr(
        b.endMins
      )}: "${b.taskTitle}" [${b.priority}, ${formatDuration(b.durationMins)}].`,
    });
  } else if (schedule.unscheduled.length > 0) {
    botMessages.push({
      role: 'bot',
      text: `You have ${schedule.unscheduled.length} task(s) in your Unscheduled Backlog. Go to Week Calendar and click "Auto Allot" (or log any task directly inside a day slot).`,
    });
  } else {
    botMessages.push({
      role: 'bot',
      text: 'Your schedule is clear! Speak a new task or add an availability slot for the coming week.',
    });
  }
  renderAll();
}

async function handleBotTextSubmit(text) {
  botMessages.push({ role: 'user', text });
  const intentResult = parseBotIntent(text);

  if (intentResult.intent === 'ask_todo') {
    handleAskTodo();
    return;
  }

  if (intentResult.intent === 'stop_task') {
    const targetId = resolveCurrentTargetTaskId();
    if (!targetId) {
      botMessages.push({ role: 'bot', text: 'There is no active pending task to stop.' });
      renderAll();
      return;
    }
    const target = state.tasks.find((t) => t.id === targetId);
    botMessages.push({
      role: 'bot',
      text: `Stopping "${target.title}". Please enter how long you worked and how much effort is remaining.`,
    });
    renderAll();
    openStopModal(targetId);
    return;
  }

  if (intentResult.intent === 'complete_task') {
    const targetId = resolveCurrentTargetTaskId();
    if (!targetId) {
      botMessages.push({ role: 'bot', text: 'No pending task found to mark done.' });
      renderAll();
      return;
    }
    completeTaskQuick(targetId);
    return;
  }

  const parsed = state.settings.usePocketPal
    ? await parseTaskWithPocketPal(text, { baseUrl: state.settings.pocketPalUrl })
    : parseTaskText(text);

  // Add to Unscheduled Backlog first (allotted: false)
  const newTask = createTaskRecord({
    title: parsed.title,
    effortMins: parsed.effortMins,
    priority: parsed.priority,
    allotted: false,
  });

  saveState({ ...state, tasks: [...state.tasks, newTask] });

  botMessages.push({
    role: 'bot',
    text: `Added "${newTask.title}" (${newTask.initialEffortMins}m, ${newTask.priority}) to your Unscheduled Backlog. Click "Auto Allot" on the Week Calendar or log it inside any day slot.`,
  });
  showToast(`Added "${newTask.title}" to Unscheduled Backlog`);
  renderAll();
}

function startOneShotSpeech(onTranscript) {
  if (!SpeechRec) {
    showToast('Speech recognition is unavailable in this browser; please type instead.');
    return;
  }
  const rec = new SpeechRec();
  rec.lang = 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || '';
    if (transcript) onTranscript(transcript);
  };
  rec.onerror = () => showToast('Could not capture voice input.');
  rec.start();
}

function toggleBotMic() {
  if (!SpeechRec) {
    showToast('Speech recognition is unavailable here; type in the box below.');
    return;
  }
  if (isListening && activeRecognition) {
    activeRecognition.stop();
    isListening = false;
    renderAll();
    return;
  }

  const rec = new SpeechRec();
  rec.lang = 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  activeRecognition = rec;
  isListening = true;
  renderAll();

  rec.onresult = (event) => {
    isListening = false;
    const transcript = event.results?.[0]?.[0]?.transcript || '';
    if (transcript) {
      handleBotTextSubmit(transcript);
    } else {
      renderAll();
    }
  };
  rec.onerror = () => {
    isListening = false;
    showToast('Voice recognition error — check mic permissions.');
    renderAll();
  };
  rec.onend = () => {
    isListening = false;
    renderAll();
  };
  rec.start();
}

function handleCalendarAction(action, payload) {
  if (action === 'open-bot-add') {
    switchTab('bot');
    document.getElementById('bot-input')?.focus();
  } else if (action === 'open-add-slot') {
    openQuickSlotModal();
  } else if (action === 'add-slot-day') {
    openQuickSlotModal(payload.date);
  } else if (action === 'log-unplanned-day') {
    openUnplannedEventModal(payload.date);
  } else if (action === 'delete-slot') {
    saveState({ ...state, slots: state.slots.filter((s) => s.id !== payload.slotId) });
    showToast('Slot removed & calendar updated');
    renderAll();
  } else if (action === 'auto-allot') {
    const nextState = markAllActiveTasksAllotted(state);
    saveState(nextState);
    const { schedule } = getScheduleContext();
    showToast(
      `Auto-allotted ${schedule.blocks.length} block(s) across days with availability` +
        (schedule.unscheduled.length > 0 ? ` (${schedule.unscheduled.length} overflow)` : '')
    );
    renderAll();
  } else if (action === 'manual-log-unplanned') {
    const { date, slotId, title, workedMins } = payload;
    if (!title || !Number.isFinite(workedMins) || workedMins <= 0) {
      showToast('Enter what you did and valid worked minutes.');
      return;
    }
    const res = logUnplannedWorkSession(state, {
      title,
      workedSessionMins: workedMins,
      nowDate: new Date(),
      targetDateStr: date,
      slotId,
    });
    saveState(res.state);
    showToast(
      `Logged unplanned "${res.logRow.taskTitle}" (${res.logRow.workedSessionMins}m) — Day total: ${res.logRow.dayWorkedTotalMins}m / ${res.logRow.dayAvailableMins}m avail`
    );
    renderAll();
  } else if (action === 'manual-log-slot') {
    const { date, slotId, taskId, workedMins, remainingMins } = payload;
    if (!taskId || !Number.isFinite(workedMins) || workedMins <= 0) {
      showToast('Select a task and enter valid worked minutes.');
      return;
    }
    const res = logTaskSession(state, {
      taskId,
      workedSessionMins: workedMins,
      remainingAfterMins: remainingMins,
      nowDate: new Date(),
      targetDateStr: date,
      slotId,
    });
    saveState(res.state);
    showToast(
      `Logged ${res.logRow.workedSessionMins}m on ${res.logRow.date} (Day total: ${res.logRow.dayWorkedTotalMins}m / ${res.logRow.dayAvailableMins}m avail)`
    );
    renderAll();
  } else if (action === 'focus-task') {
    startTaskSession(payload.taskId);
    switchTab('bot');
  } else if (action === 'done-task') {
    completeTaskQuick(payload.taskId);
  } else if (action === 'stop-task') {
    openStopModal(payload.taskId);
  }
}

function handleBotAction(action, payload) {
  if (action === 'submit-text') {
    handleBotTextSubmit(payload.text);
  } else if (action === 'toggle-mic') {
    toggleBotMic();
  } else if (action === 'ask-todo') {
    botMessages.push({ role: 'user', text: "What's my to-do?" });
    handleAskTodo();
  } else if (action === 'stop-active') {
    handleBotTextSubmit('I stopped my task');
  } else if (action === 'done-active') {
    handleBotTextSubmit('I finished it');
  } else if (action === 'sample-voice') {
    handleBotTextSubmit('Draft architecture spec 60m high priority');
  } else if (action === 'start-task') {
    startTaskSession(payload.taskId);
  } else if (action === 'done-task') {
    completeTaskQuick(payload.taskId);
  } else if (action === 'stop-task') {
    openStopModal(payload.taskId);
  } else if (action === 'delete-task') {
    saveState({
      ...state,
      tasks: state.tasks.filter((t) => t.id !== payload.taskId),
      activeSession: state.activeSession?.taskId === payload.taskId ? null : state.activeSession,
    });
    showToast('Task removed');
    renderAll();
  } else if (action === 'open-manual-task') {
    openManualTaskModal();
  }
}

function saveMasterSheetLink(month, sheetUrl) {
  const nextMonthly = { ...(state.settings.monthlySheetLinks || {}) };
  delete nextMonthly[month];
  saveState({
    ...state,
    settings: {
      ...state.settings,
      masterSheetUrl: sheetUrl,
      monthlySheetLinks: nextMonthly,
    },
  });
}

async function handleReportsAction(action, payload) {
  if (action === 'change-month') {
    selectedMonth = payload.month;
    renderAll();
  } else if (action === 'change-priority') {
    reportPriorityFilter = payload.priority;
    renderAll();
  } else if (action === 'open-settings') {
    openSettingsModal();
  } else if (action === 'save-sheet-link') {
    const trimmed = (payload.sheetUrl || '').trim();
    if (trimmed && !extractSpreadsheetId(trimmed)) {
      showToast('Invalid Google Sheet URL. Please paste the full /spreadsheets/d/... link.');
      return;
    }
    saveMasterSheetLink(payload.month, trimmed);
    showToast(trimmed ? 'Saved Google Sheet link (auto-creates monthly tabs)' : 'Cleared Google Sheet link');
    renderAll();
  } else if (action === 'sync-sheet') {
    const sheetUrl = (payload.sheetUrl || getEffectiveSheetUrl(state, payload.month)).trim();
    if (!sheetUrl || !extractSpreadsheetId(sheetUrl)) {
      showToast('Enter and save a valid Google Sheet link first.');
      return;
    }
    saveMasterSheetLink(payload.month, sheetUrl);

    const { schedule } = getScheduleContext();
    const report = buildMonthlyReport(state.workLogs, schedule.summary, payload.month);

    isSyncingSheet = true;
    renderAll();
    try {
      const result = await syncMonthToGoogleSheet({
        state,
        report,
        selectedMonth: payload.month,
        sheetUrl,
      });
      saveState(result.nextState);
      showToast(
        `Pushed Tasks, Slots, ${result.appendedCount} log(s) -> ${result.logsTabName} & ${result.reportTabName}!`
      );
    } catch (err) {
      showToast(err.message || 'Google Sheet sync failed.');
    } finally {
      isSyncingSheet = false;
      renderAll();
    }
  } else if (action === 'pull-sheet') {
    const sheetUrl = (payload.sheetUrl || getEffectiveSheetUrl(state, payload.month)).trim();
    if (!sheetUrl || !extractSpreadsheetId(sheetUrl)) {
      showToast('Enter and save a valid Google Sheet link first.');
      return;
    }
    saveMasterSheetLink(payload.month, sheetUrl);

    isSyncingSheet = true;
    renderAll();
    try {
      const result = await pullWorkspaceFromGoogleSheet({
        state,
        selectedMonth: payload.month,
        sheetUrl,
      });
      saveState(result.nextState);
      const warnSuffix =
        result.warnings.length > 0 ? ` (${result.warnings.length} invalid row(s) skipped)` : '';
      showToast(
        `Loaded ${result.stats.tasksCount} task(s), ${result.stats.slotsCount} slot(s), ${result.stats.logsCount} log(s) from Sheet${warnSuffix}`
      );
    } catch (err) {
      showToast(err.message || 'Failed to load from Google Sheet.');
    } finally {
      isSyncingSheet = false;
      renderAll();
    }
  } else if (action === 'export-csv') {
    const { schedule } = getScheduleContext();
    const report = buildMonthlyReport(state.workLogs, schedule.summary, selectedMonth);
    const csv = workLogsToCsv(report.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tempoblock-logs-${selectedMonth}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${report.rows.length} rows to CSV`);
  }
}

function wireStaticEvents() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('mode-pill-btn')?.addEventListener('click', () => {
    const nextMode = state.settings.schedulingMode === 'split' ? 'whole' : 'split';
    saveState({ ...state, settings: { ...state.settings, schedulingMode: nextMode } });
    showToast(`Switched to ${nextMode === 'split' ? 'Split across slots' : 'Whole tasks only'} mode`);
    renderAll();
  });

  document.getElementById('quick-slot-btn')?.addEventListener('click', () => openQuickSlotModal());
  document.getElementById('open-settings-btn')?.addEventListener('click', openSettingsModal);

  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  setInterval(() => {
    if (!state.activeSession?.startedAtMs) return;
    const readout = document.getElementById('live-timer-readout');
    if (!readout) return;
    const s = getActiveElapsedSecs();
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    readout.textContent = [hrs, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
  }, 1000);
}

wireStaticEvents();
renderAll();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
