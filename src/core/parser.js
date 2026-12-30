/**
 * Deterministic voice/text parser for tasks, durations, and bot intents,
 * plus an optional local PocketPal OpenAI-compatible extractor.
 */

const WORD_NUMBERS = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  half: 0.5,
  quarter: 0.25,
};

/** Parse spoken/typed duration strings into integer minutes. Returns null if not found. */
export function parseEffortMinutes(text) {
  if (!text || typeof text !== 'string') return null;
  const lower = text.toLowerCase();

  let totalMins = 0;
  let matched = false;

  // Match phrases like "1 hour and 30 minutes", "1.5 hrs", "45m", "90 mins"
  const hourHalfMatch = /\b(?:an|one|1)\s+hour\s+and\s+(?:a\s+)?half\b/.exec(lower);
  if (hourHalfMatch) {
    totalMins += 90;
    matched = true;
  }

  const hourRegex = /\b(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|half)\s*(?:hours?|hrs?|h)\b/g;
  if (!hourHalfMatch) {
    let hMatch;
    while ((hMatch = hourRegex.exec(lower)) !== null) {
      const rawVal = hMatch[1];
      const num = WORD_NUMBERS[rawVal] ?? Number(rawVal);
      if (Number.isFinite(num) && num > 0) {
        totalMins += num * 60;
        matched = true;
      }
    }
  }

  const minRegex = /\b(\d+(?:\.\d+)?|fifteen|twenty|thirty|forty(?:\s*-?\s*five)?)\s*(?:minutes?|mins?|m)\b/g;
  const wordMins = { fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, 'forty five': 45 };
  let mMatch;
  while ((mMatch = minRegex.exec(lower)) !== null) {
    const rawVal = mMatch[1].replace(/\s+/g, ' ').trim();
    const num = wordMins[rawVal] ?? Number(rawVal);
    if (Number.isFinite(num) && num > 0) {
      totalMins += num;
      matched = true;
    }
  }

  // Fallback for bare numeric entry (e.g. "30" inside a remaining-effort prompt)
  if (!matched && /^\s*\d+\s*$/.test(lower)) {
    const bare = Number(lower.trim());
    if (bare >= 0) return Math.round(bare);
  }

  return matched ? Math.round(totalMins) : null;
}

/** Extract High / Medium / Low priority from text, or null if absent. */
export function parsePriority(text) {
  if (!text || typeof text !== 'string') return null;
  const lower = text.toLowerCase();
  if (/\bhigh(?:\s+priority)?\b|\burgent\b|\bp1\b/.test(lower)) return 'High';
  if (/\bmedium(?:\s+priority)?\b|\bmed\b|\bnormal\b|\bp2\b/.test(lower)) return 'Medium';
  if (/\blow(?:\s+priority)?\b|\bp3\b/.test(lower)) return 'Low';
  return null;
}

/**
 * Parse a spoken/typed task string into `{ title, effortMins, priority, missingEffort, missingPriority }`.
 */
export function parseTaskText(rawText) {
  const input = (rawText || '').trim();
  const effortMins = parseEffortMinutes(input);
  const parsedPriority = parsePriority(input);

  // Strip recognized priority and duration phrases to recover clean task title
  let cleaned = input
    .replace(/\b(?:an|one|1)\s+hour\s+and\s+(?:a\s+)?half\b/gi, ' ')
    .replace(/\b(?:\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|half)\s*(?:hours?|hrs?|h)\b/gi, ' ')
    .replace(/\b(?:\d+(?:\.\d+)?|fifteen|twenty|thirty|forty(?:\s*-?\s*five)?)\s*(?:minutes?|mins?|m)\b/gi, ' ')
    .replace(/\b(?:high|medium|med|low|urgent|normal)\s*(?:priority|tag)?\b/gi, ' ')
    .replace(/\b(?:priority|tag)\s*(?:is|:)?\s*(?:high|medium|med|low)\b/gi, ' ')
    .replace(/\b(?:takes?|about|around|for|with|and|effort)\s*(?=[,.;]|\s*$)/gi, ' ')
    .replace(/\b(?:add\s+task|create\s+task|new\s+task|remind\s+me\s+to)\b/gi, ' ')
    .replace(/[,;|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Trim dangling prepositions at start or end
  cleaned = cleaned.replace(/^(?:to|for|about|takes?)\s+/i, '').replace(/\s+(?:for|takes?|about|at|with)$/i, '').trim();

  if (!cleaned) {
    cleaned = input || 'Untitled Task';
  }

  // Capitalize first character nicely
  const title = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);

  return {
    title,
    effortMins: effortMins ?? 30,
    priority: parsedPriority ?? 'Medium',
    missingEffort: effortMins === null,
    missingPriority: parsedPriority === null,
  };
}

/**
 * Classify conversational bot intent from user utterance.
 * Returns `{ intent: 'ask_todo' | 'stop_task' | 'complete_task' | 'add_task', task? }`.
 */
export function parseBotIntent(rawText) {
  const text = (rawText || '').trim();
  const lower = text.toLowerCase();

  if (
    /\b(what(?:'?s| is)?\s+(?:my\s+)?to\s*-?\s*do|what\s+should\s+i\s+(?:do|work\s+on)|next\s+task|current\s+task|my\s+todo|start\s+work)\b/.test(
      lower
    ) ||
    lower === 'todo' ||
    lower === 'to do'
  ) {
    return { intent: 'ask_todo' };
  }

  if (/\b(i\s+)?(stopped|stop|pause|paused|halted|stopping)\b/.test(lower)) {
    return { intent: 'stop_task' };
  }

  if (/\b(i\s+)?(finished|done|completed|complete|finished\s+it)\b/.test(lower)) {
    return { intent: 'complete_task' };
  }

  return {
    intent: 'add_task',
    task: parseTaskText(text),
  };
}

/**
 * Optional PocketPal local OpenAI-compatible extractor (`http://127.0.0.1:<port>/v1/chat/completions`).
 * Always falls back cleanly to `parseTaskText` if unavailable or invalid.
 */
export async function parseTaskWithPocketPal(rawText, { baseUrl = 'http://127.0.0.1:8080', model = '' } = {}) {
  const fallback = parseTaskText(rawText);
  const cleanUrl = String(baseUrl || '').replace(/\/+$/, '');
  if (!cleanUrl) return { ...fallback, source: 'local-parser' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const response = await fetch(`${cleanUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        ...(model ? { model } : {}),
        temperature: 0.1,
        stream: false,
        messages: [
          {
            role: 'system',
            content:
              'Extract a task as strict JSON only: {"title": string, "effortMins": integer, "priority": "High"|"Medium"|"Low"}.',
          },
          { role: 'user', content: rawText },
        ],
      }),
    });

    if (!response.ok) return { ...fallback, source: 'local-parser' };
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content || '';
    const jsonMatch = /\{[\s\S]*\}/.exec(content);
    if (!jsonMatch) return { ...fallback, source: 'local-parser' };

    const parsed = JSON.parse(jsonMatch[0]);
    const validPriority = ['High', 'Medium', 'Low'].includes(parsed.priority)
      ? parsed.priority
      : fallback.priority;
    const validEffort =
      Number.isFinite(Number(parsed.effortMins)) && Number(parsed.effortMins) > 0
        ? Math.round(Number(parsed.effortMins))
        : fallback.effortMins;
    const validTitle =
      typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : fallback.title;

    return {
      title: validTitle,
      effortMins: validEffort,
      priority: validPriority,
      missingEffort: false,
      missingPriority: false,
      source: 'pocketpal',
    };
  } catch {
    return { ...fallback, source: 'local-parser' };
  } finally {
    clearTimeout(timer);
  }
}
