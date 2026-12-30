import { minsToTimeStr, timeStrToMins } from '../src/core/time.js';
import { escapeHtml } from './dom.js';

export function renderSettingsModal(
  modalCard,
  { state, weekDates, onSaveSettings, onAddSlot, onDeleteSlot, onResetDemo, onClearAll, onTestPocketPal, onClose }
) {
  const slotsHtml =
    state.slots.length === 0
      ? `<div class="empty-slot-hint">No availability slots configured.</div>`
      : [...state.slots]
          .sort((a, b) => a.date.localeCompare(b.date) || a.startMins - b.startMins)
          .map(
            (s) => `
            <div class="task-item" style="padding:7px 10px;">
              <div>
                <strong>${escapeHtml(s.date)}</strong> · ${minsToTimeStr(s.startMins)}–${minsToTimeStr(s.endMins)}
                ${s.label ? `<span class="day-meta">(${escapeHtml(s.label)})</span>` : ''}
              </div>
              <button class="btn btn-danger btn-sm" data-settings-delete-slot="${escapeHtml(s.id)}">&times;</button>
            </div>
          `
          )
          .join('');

  const dateOptions = weekDates
    .map((d) => `<option value="${d.date}">${d.dayShort}, ${d.monthShort} ${d.dayNum} (${d.date})</option>`)
    .join('');

  modalCard.innerHTML = `
    <div class="modal-header">
      <h2>Settings &amp; Weekly Availability</h2>
      <button class="btn btn-secondary btn-sm" id="modal-close-btn" type="button">Close</button>
    </div>

    <div class="form-group">
      <label>Time-Blocking Mode (Global Setting for Auto Allot)</label>
      <div style="display:flex;gap:8px;">
        <button type="button" class="chip ${state.settings.schedulingMode === 'split' ? 'is-selected' : ''}" data-mode-pick="split">
          Split across slots
        </button>
        <button type="button" class="chip ${state.settings.schedulingMode === 'whole' ? 'is-selected' : ''}" data-mode-pick="whole">
          Whole tasks only
        </button>
      </div>
      <div class="day-meta" style="margin-top:5px;">
        Split starts top-priority work immediately even across smaller windows. Whole only schedules tasks that fit inside one slot.
      </div>
    </div>

    <hr style="border:none;border-top:1px solid var(--border);margin:14px 0;" />

    <div class="form-group">
      <label>Google Sheets Sync Bridge (Apps Script Web App)</label>
      <input
        id="apps-script-url"
        class="text-input"
        type="url"
        style="margin-bottom:6px;"
        placeholder="https://script.google.com/macros/s/.../exec"
        value="${escapeHtml(state.settings.appsScriptUrl || '')}"
      />
      <input
        id="apps-script-token"
        class="text-input"
        type="password"
        placeholder="Sync Secret Token (matches SYNC_TOKEN in Code.gs)"
        value="${escapeHtml(state.settings.appsScriptToken || '')}"
      />
      <div class="day-meta" style="margin-top:4px;">
        Deploy <code>docs/google-apps-script.gs</code> once, then paste any monthly Google Sheet link in Reports.
      </div>
    </div>

    <hr style="border:none;border-top:1px solid var(--border);margin:14px 0;" />

    <div class="form-group">
      <label>Optional PocketPal Local LLM Endpoint</label>
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
        <input id="pocketpal-toggle" type="checkbox" ${state.settings.usePocketPal ? 'checked' : ''} />
        <span style="font-size:0.86rem;">Use PocketPal local server for natural voice parsing (fallback to fast local parser)</span>
      </div>
      <div style="display:flex;gap:8px;">
        <input id="pocketpal-url" class="text-input" type="text" value="${escapeHtml(
          state.settings.pocketPalUrl || 'http://127.0.0.1:8080'
        )}" />
        <button id="test-pocketpal-btn" class="btn btn-secondary btn-sm" type="button">Test</button>
      </div>
    </div>

    <hr style="border:none;border-top:1px solid var(--border);margin:14px 0;" />

    <div class="form-group">
      <label>Add Coming-Week Availability Slot</label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
        <select id="slot-date-input" class="select-input">${dateOptions}</select>
        <input id="slot-label-input" class="text-input" type="text" placeholder="Label (e.g. Deep Work)" />
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:8px;">
        <input id="slot-start-input" class="text-input" type="time" value="18:00" />
        <input id="slot-end-input" class="text-input" type="time" value="20:00" />
        <button id="add-slot-submit" class="btn btn-primary btn-sm" type="button">+ Add</button>
      </div>
    </div>

    <div class="task-list" style="max-height:150px;margin-bottom:14px;">${slotsHtml}</div>

    <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <button id="reset-demo-btn" class="btn btn-secondary btn-sm" type="button">Load Demo Week &amp; History</button>
      <button id="clear-all-btn" class="btn btn-danger btn-sm" type="button">Clear All Data</button>
    </div>
  `;

  modalCard.querySelector('#modal-close-btn')?.addEventListener('click', onClose);

  modalCard.querySelectorAll('[data-mode-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onSaveSettings({ schedulingMode: btn.dataset.modePick });
    });
  });

  modalCard.querySelector('#apps-script-url')?.addEventListener('change', (e) => {
    onSaveSettings({ appsScriptUrl: e.target.value.trim() });
  });

  modalCard.querySelector('#apps-script-token')?.addEventListener('change', (e) => {
    onSaveSettings({ appsScriptToken: e.target.value });
  });

  modalCard.querySelector('#pocketpal-toggle')?.addEventListener('change', (e) => {
    onSaveSettings({ usePocketPal: e.target.checked });
  });

  modalCard.querySelector('#pocketpal-url')?.addEventListener('change', (e) => {
    onSaveSettings({ pocketPalUrl: e.target.value.trim() });
  });

  modalCard.querySelector('#test-pocketpal-btn')?.addEventListener('click', () => {
    const url = modalCard.querySelector('#pocketpal-url')?.value?.trim();
    onTestPocketPal(url);
  });

  modalCard.querySelector('#add-slot-submit')?.addEventListener('click', () => {
    const date = modalCard.querySelector('#slot-date-input').value;
    const label = modalCard.querySelector('#slot-label-input').value;
    const startMins = timeStrToMins(modalCard.querySelector('#slot-start-input').value);
    const endMins = timeStrToMins(modalCard.querySelector('#slot-end-input').value);
    onAddSlot({ date, startMins, endMins, label });
  });

  modalCard.querySelectorAll('[data-settings-delete-slot]').forEach((btn) => {
    btn.addEventListener('click', () => onDeleteSlot(btn.dataset.settingsDeleteSlot));
  });

  modalCard.querySelector('#reset-demo-btn')?.addEventListener('click', onResetDemo);
  modalCard.querySelector('#clear-all-btn')?.addEventListener('click', onClearAll);
}
