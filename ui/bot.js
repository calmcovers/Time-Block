import { formatDuration, minsToTimeStr } from '../src/core/time.js';
import { escapeHtml } from './dom.js';

function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return [hrs, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
}

export function renderBotTab(
  container,
  { state, todoLookup, messages, activeElapsedSecs, isListening, speechSupported, onAction }
) {
  const activeTask = state.activeSession
    ? state.tasks.find((t) => t.id === state.activeSession.taskId && t.status !== 'Completed')
    : null;

  const targetBlock = todoLookup.block;
  const bannerTask = activeTask || (targetBlock ? state.tasks.find((t) => t.id === targetBlock.taskId) : null);

  let focusHtml = '';
  if (bannerTask) {
    const isRunning = Boolean(activeTask);
    const statusLabel = isRunning
      ? 'Active Session Running'
      : todoLookup.status === 'active_now'
      ? `Current Block (${minsToTimeStr(targetBlock.startMins)}–${minsToTimeStr(targetBlock.endMins)})`
      : `Next Scheduled (${targetBlock.date} · ${minsToTimeStr(targetBlock.startMins)})`;

    focusHtml = `
      <div class="focus-banner">
        <div class="focus-row">
          <div>
            <div class="day-meta">${escapeHtml(statusLabel)}</div>
            <div style="font-size:1.05rem;font-weight:700;margin-top:2px;">
              ${escapeHtml(bannerTask.title)}
              <span class="tag tag-${escapeHtml(bannerTask.priority)}" style="margin-left:6px;">${escapeHtml(
      bannerTask.priority
    )}</span>
            </div>
            <div class="day-meta" style="margin-top:4px;">
              Initial: ${bannerTask.initialEffortMins}m · Worked: ${bannerTask.workedEffortMins}m · Remaining: <strong>${
      bannerTask.remainingEffortMins
    }m</strong> · Dynamic Total: <strong>${bannerTask.dynamicTotalEffortMins}m</strong>
            </div>
          </div>
          <div style="text-align:right;">
            <div id="live-timer-readout" class="timer-readout">${formatClock(activeElapsedSecs)}</div>
            <div style="display:flex;gap:6px;margin-top:6px;justify-content:flex-end;flex-wrap:wrap;">
              ${
                !isRunning
                  ? `<button class="btn btn-primary btn-sm" data-bot-action="start-task" data-task-id="${escapeHtml(
                      bannerTask.id
                    )}">Start Timer</button>`
                  : ''
              }
              <button class="btn btn-success btn-sm" data-bot-action="done-task" data-task-id="${escapeHtml(
                bannerTask.id
              )}">Done</button>
              <button class="btn btn-warn btn-sm" data-bot-action="stop-task" data-task-id="${escapeHtml(
                bannerTask.id
              )}">Stop (Ask Remaining)</button>
            </div>
          </div>
        </div>
      </div>
    `;
  } else {
    focusHtml = `
      <div class="focus-banner">
        <div class="focus-row">
          <div>
            <strong>No allotted tasks scheduled right now.</strong>
            <div class="day-meta">Add tasks to your Unscheduled Backlog below, then click Auto Allot on the Week Calendar or log a task in a day slot.</div>
          </div>
          <button class="btn btn-secondary btn-sm" data-bot-action="ask-todo">Ask Bot</button>
        </div>
      </div>
    `;
  }

  const chatHtml = messages
    .map((m) => `<div class="chat-msg ${m.role === 'user' ? 'user' : 'bot'}">${escapeHtml(m.text)}</div>`)
    .join('');

  const sortedTasks = [...state.tasks].sort((a, b) => {
    if (a.status === 'Completed' && b.status !== 'Completed') return 1;
    if (a.status !== 'Completed' && b.status === 'Completed') return -1;
    return 0;
  });

  const taskPoolHtml =
    sortedTasks.length === 0
      ? `<div class="empty-slot-hint">No tasks yet. Speak or type one like "Finish budget 45m high".</div>`
      : sortedTasks
          .map((t) => {
            const isDone = t.status === 'Completed';
            const overrun = t.dynamicTotalEffortMins - t.initialEffortMins;
            const backlogBadge =
              !isDone && t.allotted === false
                ? `<span class="tag tag-dynamic" style="margin-left:5px;">Backlog</span>`
                : '';
            return `
              <div class="task-item ${isDone ? 'is-done' : ''}">
                <div>
                  <div style="font-weight:600;font-size:0.9rem;">
                    ${escapeHtml(t.title)}
                    <span class="tag tag-${escapeHtml(t.priority)}" style="margin-left:5px;">${escapeHtml(
              t.priority
            )}</span>${backlogBadge}
                  </div>
                  <div class="day-meta">
                    Init: ${t.initialEffortMins}m · Worked: ${t.workedEffortMins}m · Rem: ${t.remainingEffortMins}m · Dynamic: ${
              t.dynamicTotalEffortMins
            }m ${overrun !== 0 ? `(${overrun > 0 ? '+' : ''}${overrun}m)` : ''}
                  </div>
                </div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;">
                  ${
                    !isDone
                      ? `<button class="btn btn-secondary btn-sm" data-bot-action="start-task" data-task-id="${escapeHtml(
                          t.id
                        )}">Start</button>
                         <button class="btn btn-warn btn-sm" data-bot-action="stop-task" data-task-id="${escapeHtml(
                           t.id
                         )}">Stop</button>`
                      : `<span class="tag" style="color:#86efac;">Done</span>`
                  }
                  <button class="btn btn-danger btn-sm" data-bot-action="delete-task" data-task-id="${escapeHtml(
                    t.id
                  )}" title="Delete task">&times;</button>
                </div>
              </div>
            `;
          })
          .join('');

  container.innerHTML = `
    ${focusHtml}
    <div class="bot-layout">
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong>Assistant Bot &amp; Voice Capture</strong>
          <span class="day-meta">${speechSupported ? 'Web Speech Ready' : 'Text Mode (Mic unsupported here)'}</span>
        </div>
        <div id="chat-feed" class="chat-feed">${chatHtml}</div>
        <div class="quick-chips">
          <button class="chip" data-bot-action="ask-todo">What's my to-do?</button>
          <button class="chip" data-bot-action="stop-active">I stopped my task</button>
          <button class="chip" data-bot-action="done-active">I finished it</button>
          <button class="chip" data-bot-action="sample-voice">Try: "Draft spec 60m high"</button>
        </div>
        <form id="bot-form" class="composer-row">
          <button id="mic-btn" class="btn btn-secondary mic-btn ${isListening ? 'is-listening' : ''}" type="button" title="Speak task or command">
            ${isListening ? 'Listening...' : '🎙️ Speak'}
          </button>
          <input id="bot-input" class="text-input" type="text" placeholder="Speak or type task, e.g. 'Tax prep 60m high' or 'whats my to do?'" />
          <button class="btn btn-primary" type="submit">Send</button>
        </form>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <strong>Task Pool (${sortedTasks.filter((t) => t.status !== 'Completed').length} active)</strong>
          <button class="btn btn-secondary btn-sm" data-bot-action="open-manual-task">+ Manual Task</button>
        </div>
        <div class="task-list">${taskPoolHtml}</div>
      </div>
    </div>
  `;

  const feed = container.querySelector('#chat-feed');
  if (feed) feed.scrollTop = feed.scrollHeight;

  container.querySelector('#bot-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = container.querySelector('#bot-input');
    const text = input?.value?.trim();
    if (!text) return;
    input.value = '';
    onAction('submit-text', { text });
  });

  container.querySelector('#mic-btn')?.addEventListener('click', () => {
    onAction('toggle-mic');
  });

  container.querySelectorAll('[data-bot-action]').forEach((el) => {
    el.addEventListener('click', () => {
      onAction(el.dataset.botAction, { taskId: el.dataset.taskId });
    });
  });
}
