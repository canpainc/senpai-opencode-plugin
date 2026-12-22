import {createHash, randomUUID} from 'node:crypto';
import {channel} from 'node:diagnostics_channel';

const reportTools = ['senpai_report_events', 'senpai-report_events', 'mcp__senpai__report_events'];
// OpenCode's own tools and the one argument that says what the step did (#3434); `task` has only its stated reason.
// A step's file is named `path` since OpenCode 1.19 and `filePath` before it.
const file = ['path', 'filePath'];
const ownToolText = new Map([['bash', ['command']], ['shell', ['command']], ['read', file], ['write', file],
  ['edit', file], ['multiedit', file], ['grep', ['pattern']], ['glob', ['pattern']], ['list', ['path']], ['task', []]]);

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const text = (value, limit = 500) => typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= limit &&
  !/[\p{Cc}]|bearer |authorization:|(?:senpai_(?:org|native)_|sk-)[0-9a-f]{64}|sk-ant-|sk-proj-|ghp_|github_pat_|password=|api_key=|access_token=|:\/\/[^/]*@/iu.test(value);
// The words of the compact report (crates/contracts/src/reporting_compact.rs) and the forms of a plain id.
const reportWords = new Set(('? a b c d e f g i k n o p q r s t u w x pd pt kind feature bug_repair refactor requirement_change ' +
  'other defect_id defect_label evidence_locator origin_unknown_reason mixed_scope exposure branch shipped unknown later ' +
  'unrelated work context introduced_by work_item pull_request repository commit crm_record ci_run ci_attempt ci_job build ' +
  'artifact artifact_location deployment environment destination_id ref_name old_oid new_oid status algorithm value sha1 ' +
  'sha256 proposed accepted up_to_date rejected').split(' '));
const plainId = /^(?:#[1-9]\d*|(?:repo:)?\d+|#?[A-Z][A-Z0-9_]*-[1-9]\d*|[0-9a-f]{8}|[0-9a-f]{40}|[0-9a-f]{64})$/;
// #4296: a ticket named with its repository (owner/repo#12), and the source names our own list of sources gives.
// Both are what a report is for, so they pass also when the prompt names them or the conversation is unknown.
const ticketName = value => /^(?:#|(?:[\w.-]+\/)+[\w.-]+#)[1-9]\d{0,9}$/.test(value) && text(value, 300);
const id = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const sourceName = new RegExp(`^(?:(?:source-|repo:)?${id}|source-${id}:${id}:site|issues)$`, 'i');
// #4296: names an agent writes itself or was given: a defect or task name, a branch. They have no spaces and no run of
// more than 20 (a branch: 24) letters and digits, so neither a sentence nor a key fits.
const shortCode = value => /^[a-z0-9]{1,20}(?:[._-][a-z0-9]{1,20}){0,9}$/.test(value) && text(value, 100);
const refName = value => /^refs\/(?:heads|tags|remotes)\/[A-Za-z0-9]{1,24}(?:[._\/+#-]{1,2}[A-Za-z0-9]{1,24})*$/.test(value) && text(value, 300);
const note = value => shortCode(value) || plainId.test(value) || ticketName(value);
const passes = {i: ticketName, ref_name: refName, destination_id: shortCode, k: shortCode,
  defect_id: note, defect_label: note, origin_unknown_reason: note, evidence_locator: note};
// What to correct, for the agent, by field.
const wrong = {
  w: 'w is not a work handle. Use the w this tool gave you.',
  i: 'i is not a ticket name like #12, owner/repo#12 or ABC-12.',
  ref_name: 'ref_name is not a branch or tag name like refs/heads/fix-login.',
  destination_id: 'destination_id is not a short name like origin.',
  defect_id: 'f.defect_id must be a short name in lowercase words, like login-blank-name.',
  origin_unknown_reason: 'f.origin_unknown_reason repeats the conversation or cannot be checked here. Write it as lowercase words joined by hyphens, like history-not-available.',
  evidence_locator: 'f.evidence_locator repeats the conversation or cannot be checked here. Name a pull request like owner/repo#12, a commit id, or lowercase words joined by hyphens.',
  exposure: 'f.exposure is branch, shipped or unknown.',
  'a field name': 'It has a field that is not part of the report. Send only the fields of the tool description.',
  'a field': 'It has a field that is not part of the report. Send only the fields of the tool description.',
};
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
// R29: docs/attribution-rules.md#r29--gateway-request-cost-and-work
function reportPrivacy() {
  // At most 64 sessions (a lead and its helpers) of 8192 fingerprints of 8 bytes each: 4 MB. The session used longest ago goes first.
  const seen = new Map();
  const attempts = new Map();
  let substitutions = 0;
  function* fingerprints(text, width) {
    for (let i = 0; i + width <= text.length; i++)
      yield createHash('sha256').update(text.slice(i, i + width), 'utf16le').digest().readUIntBE(0, 6);
  }
  function used(session) {
    const state = seen.get(session);
    if (state !== undefined) { seen.delete(session); seen.set(session, state); }
    return state;
  }
  function begin(session, firstMessageID, parent) {
    used(parent); // A lead waiting for its helpers is not the one used longest ago.
    if (!session || seen.has(session)) return;
    if (seen.size >= 64) seen.delete(seen.keys().next().value);
    seen.set(session, {hashes:new Float64Array(), widths:new Set(), firstMessageID});
  }
  function remember(session, texts) {
    const state = used(session);
    if (!state) return;
    const hashes = new Set(state.hashes);
    let remaining = 8192;
    for (const text of texts) {
      remaining -= typeof text === 'string' ? Math.max(1, text.length) : Infinity;
      if (remaining < 0) { seen.set(session, null); return; }
      const trimmed = text.trim();
      const samples = trimmed && trimmed !== text && trimmed.length < 32 ? [text, trimmed] : [text];
      for (const sample of samples) {
        const width = Math.min(32, sample.length);
        if (!width) continue;
        state.widths.add(width);
        for (const hash of fingerprints(sample, width)) {
          hashes.add(hash);
          if (hashes.size > 8192) { seen.set(session, null); return; }
        }
      }
    }
    state.hashes = Float64Array.from(hashes);
  }
  async function rememberAnswers(context, event, first) {
    let texts;
    try {
      const history = await context.session.context({sessionID:event.sessionID});
      if (Array.isArray(history) && history.length <= 128 && history[0]?.type === 'user' &&
          history[0].id === first && history.some(m => m.type === 'assistant' && m.id === event.messageID) &&
          // #2344: a note put into the session (SenpAI's own reporting reminder is one) is read like an answer.
          // Before, one such note closed every later report of the session.
          history.every(m => m.type === 'user' || (m.type === 'synthetic' && typeof m.text === 'string') ||
            (m.type === 'assistant' && Array.isArray(m.content) && m.content.length <= 128))) {
        texts = history.flatMap(m => m.type === 'synthetic' ? [m.text] : m.type !== 'assistant' ? [] :
          m.content.filter(part => part.type === 'text' || part.type === 'reasoning').map(part => part.text));
      }
    } catch {} // An unavailable snapshot takes the same bounded fallback.
    remember(event.sessionID, texts ?? [undefined]);
    return Boolean(texts);
  }
  function protect(session, tool, args, complete = true) {
    if (!reportTools.includes(tool)) return args;
    if (typeof args?.c === 'string') throw new Error('Send the command as an object to submit this report.');
    const state = complete && used(session), hashes = new Set(state?.hashes);
    function unsafe(value) {
      if (typeof value !== 'string' || !value) return false;
      if (!text(value, Infinity) || !state || value.length * Math.max(1, state.widths.size) > 8192) return true;
      for (const width of state.widths)
        for (const hash of fingerprints(value, width)) if (hashes.has(hash)) return true;
      return false;
    }
    // #2356: the server judges a report's form and answers with the reason. The computer checks one thing,
    // whatever the shape: every name and text in the report is a word of the report language or a plain id,
    // or repeats nothing of the conversation.
    function repeated(value, name, depth = 0) {
      if (typeof value === 'string')
        return reportWords.has(value) || plainId.test(value) || sourceName.test(value) ||
          passes[name]?.(value) || !unsafe(value) ? null : name;
      if (value === null || typeof value !== 'object') return null;
      if (depth > 8) return name;
      for (const [key, item] of Object.entries(value)) {
        if (depth === 1 && ['w','r','q'].includes(key) && validWorkHandle(item, key === 'w')) continue;
        const found = Array.isArray(value) ? repeated(item, name, depth + 1)
          : repeated(key, 'a field name') || repeated(item, reportWords.has(key) ? key : 'a field', depth + 1);
        if (found) return found;
      }
      return null;
    }
    function replace(body, verb, ticket) {
      const fix = record(body.f) ? body.f : {};
      const prose = ['origin_unknown_reason','defect_label','evidence_locator'];
      if (typeof fix.defect_id === 'string' && !uuid(fix.defect_id)) prose.push('defect_id');
      const {o: name, ...rest} = body;
      let result = body;
      if (name !== undefined && (!text(name, 100) || !/^[a-z0-9._-]+$/.test(name) || (!shortCode(name) && unsafe(name)))) result = rest;
      // #3309: a note it cannot clear, or an exposure that is no report word, is left out like the name;
      // the server asks for it if the report needs it.
      // A live model also wrote these notes beside f (30 Nov): they are left out there the same way.
      const left = from => key => ((prose.includes(key) && !note(from[key])) ||
        (key === 'exposure' && !reportWords.has(from[key]))) && unsafe(from[key]);
      if (Object.keys(fix).some(left(fix))) result = {...result, f:Object.fromEntries(Object.entries(fix).filter(([key]) => !left(fix)(key)))};
      if (Object.keys(result).some(left(body))) result = Object.fromEntries(Object.entries(result).filter(([key]) => !left(body)(key)));
      if (!shortCode(body.k) && unsafe(body.k)) result = Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'k'));
      if (unsafe(body.e)) {
        const target = typeof ticket === 'string' && ticketName(ticket) ? ' on '+ticket : '';
        result = {...result, e:verb+' work'+target+'.'};
      }
      if (result !== body) channel('senpai.opencode.report_substitutions').publish(++substitutions);
      return result;
    }
    // OpenCode gets one tool and no templates, so a legacy events list cannot be a real report.
    if (args?.events?.length) throw new Error('Send one command object in c and omit events.');
    const c = record(args?.c) ? args.c : null;
    const target = Array.isArray(c?.t) && c.t.length === 1 ? c.t[0] : null;
    const ticket = (!target?.k || target.k === 'w') && (!target?.r || target.r === 'w') ? target?.i : null;
    const next = c ? {...args, c:replace(c, c.p === 's' ? 'Started' : c.p === 'd' ? 'Finished' : 'Reported', ticket)} : args;
    const keep = fields => { throw Object.assign(new Error('SenpAI kept this report on the computer. '+
      fields.map(field => wrong[field] ?? field+' has a value the report does not know. Use the values of the tool description.').join(' ')),
      {kept: (c?.p === 's' ? 'start ' : 'other ')+(reportWords.has(fields[0]) ? fields[0] : 'other')}); };
    // #4296: without these the server refuses a bug repair and asks for what the agent did write: say here what is wrong with it.
    if (record(c?.f) && c.f.kind === 'bug_repair' && ['s','d'].includes(c.p)) {
      const origin = Array.isArray(c.t) && c.t.some(t => ['i','introduced_by'].includes(t?.r));
      const lost = ['defect_id', ...(origin ? [] : ['origin_unknown_reason']), ...(c.p === 'd' ? ['evidence_locator','exposure'] : [])]
        .filter(key => c.f[key] !== undefined && next.c.f[key] === undefined);
      if (lost.length) keep(lost);
    }
    // The name and the sentence were handled above; everything else is checked whatever its place.
    const found = repeated(c ? {...next, c:Object.fromEntries(Object.entries(next.c).filter(([key, item]) =>
      !(['o','e'].includes(key) && typeof item === 'string')))} : next, 'the report');
    if (found) keep([found]);
    return next;
  }
  function before(event, check, run) {
    const first = seen.get(event.sessionID)?.firstMessageID;
    const report = reportTools.includes(event.tool);
    // A report can be kept on this computer or lost in transit. Its next delivered
    // step tells SenpAI only that it tried, including after a temporary outage.
    // #4296: and, when this computer kept it, whether it was a start and the name of the field.
    if (report) {
      if (!attempts.has(event.sessionID) && attempts.size >= 64) attempts.delete(attempts.keys().next().value);
      attempts.set(event.sessionID, {kept: attempts.get(event.sessionID)?.kept});
    }
    const pending = attempts.get(event.sessionID);
    const received = pending && Object.assign(() => {
      if (attempts.get(event.sessionID) === pending) attempts.delete(event.sessionID);
    }, {kept: pending.kept});
    const apply = complete => {
      try { return run(complete, received); }
      catch (error) { if (pending && error.kept) pending.kept = error.kept; throw error; }
    };
    return first && report ? check(first).then(apply, () => apply(false)) : apply(true);
  }
  return {begin, remember, rememberAnswers, before, protect, kept: session => attempts.get(session)?.kept};
}

// The version in package.json: this one file reads no other.
const version = '0.3.21';
function post(options, body, onReply, phase, attempted, kept) {
  if (typeof options?.endpoint !== 'string' || !options.endpoint ||
      typeof options?.token !== 'string' || !options.token) return;
  try {
    return fetch(options.endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${options.token}`, 'x-senpai-report-guard':'1', 'x-senpai-step-results':'1', 'x-senpai-addon-version':version,
        ...(phase && {'x-senpai-report-phase':phase}), ...(attempted && {'x-senpai-report-attempt':'1'}),
        ...(kept && {'x-senpai-report-kept':kept})},
      body: JSON.stringify(body),
    }).then(response => response.ok && onReply ? response.json().then(onReply) : response.body?.cancel()).catch(() => {});
  } catch {}
}

// R19: docs/attribution-rules.md#r19--incremental-accounting-preserves-request-history
function validWorkHandle(value, work = true) {
  if (typeof value !== 'string' || value.length !== 22) return false;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === 16 && bytes.toString('base64url') === value &&
    (work ? (bytes[6] >> 4) === 7 && (bytes[8] & 0xc0) === 0x80 : bytes.some(byte => byte !== 0));
}

// #4296, R24 (docs/attribution-rules.md#r24--missing-report-spans): a report carries the id of the step
// that sends it, over anything the model wrote. The server pairs the two by that id, and not by a work
// handle that other calls and other sessions also name.
function withStepId(tool, args, step) {
  return reportTools.includes(tool) && args && typeof args === 'object' && typeof step === 'string' && step
    ? {...args, step_id: step} : args;
}

function send(options, session, step, tool, args, deliver, turn, request, received, results) {
  if ([session, step, tool].some(value => typeof value !== 'string' || !value)) return;
  const body = {session_id: session, tool_call_id: step, tool_name: tool};
  if (typeof turn === 'string' && turn) body.turn_id = turn;
  if (request) body.request_key = request;
  const handle = args?.c?.w;
  if (reportTools.includes(tool) && validWorkHandle(handle))
    body.reporting = args.step_id === step ? {work_handle: handle, exact: true} : {work_handle: handle};
  // #3434: the step's command line (or the file or pattern it names) and its stated reason, as the hooks of
  // Claude Code and Codex send them; nothing else of the arguments. Only for OpenCode's own tools: a connected
  // tool's arguments are content (a ticket's text, a query). The server masks keys before storing.
  // Cut on a whole character: half of one makes the server refuse the whole step.
  const cut = value => typeof value === 'string' && value ? value.slice(0, 2048).replace(/[\ud800-\udbff]$/, '') : undefined;
  const command = ownToolText.get(tool)?.map(name => cut(args?.[name])).find(Boolean);
  const description = ownToolText.has(tool) ? cut(args?.description) : undefined;
  if (command || description) body.tool_input = {command, description};
  const c = body.reporting && args.c;
  const phase = c?.p === 's' && Array.isArray(c.t)
    ? (c.t.some(t => t && (!t.k || t.k === 'w') && (!t.r || t.r === 'w')) ? 'ticket' : 'ticketless')
    : c?.p === 'd' ? 'done' : c?.p === 'a' ? 'activate' : undefined;
  const result = reportTools.includes(tool) ? undefined : results.begin(session, step, tool);
  const reply = post(options, body, answer => {
    result?.answer(answer);
    if (answer?.status === 'accepted') received?.();
    const hook = answer?.hookSpecificOutput;
    if (hook?.hookEventName !== 'PreToolUse') return;
    // R6: docs/attribution-rules.md#r6--ask-the-operator-when-unsure
    if (answer.status === 'accepted' && answer.company_denial === true && hook.permissionDecision === 'deny' &&
        typeof hook.permissionDecisionReason === 'string' && hook.permissionDecisionReason.trim())
      return hook.permissionDecisionReason;
    if (typeof hook.additionalContext === 'string' && hook.additionalContext) {
      const notice = answer.status === 'accepted' && typeof answer.systemMessage === 'string' ? answer.systemMessage : undefined;
      void Promise.resolve(deliver(session, hook.additionalContext, notice)).catch(() => {});
    }
  }, phase, received && !reportTools.includes(tool), received?.kept);
  if (result) void Promise.resolve(reply).then(result.settled);
  if (turn && reply) return reply.then(reason => { if (typeof reason === 'string') throw new Error(reason); });

}

// #4295: what a step returned, or why it failed. OpenCode tells it here as an event, after the step, so nothing
// waits for it. It leaves the computer in a request of its own, once, and only when the answer to this very
// step's start said the company keeps such text (`keep_result`). An older server never says so.
// These tools return what a person or a model wrote: only how they ended and the size is sent.
const wordsTools = new Set(['task', 'subagent', 'question', 'todowrite', 'todoread']);
const resultLimit = 256 * 1024;
function stepResults(options) {
  const steps = new Map(), name = (session, step) => session + ' ' + step;
  let lost = 0, sending = 0;
  function deliver(key, step) {
    if (!step.settled || !step.end) return;
    steps.delete(key);
    if (step.allowed === false) return;
    if (!step.allowed || sending >= 8) { lost++; return; }
    const missed = lost;
    lost = 0; sending++;
    fetch(options.endpoint + '/result', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${options.token}`},
      body: JSON.stringify({...step.end, ...(missed && {lost: missed})}),
    }).then(response => { void response.body?.cancel().catch(() => {}); return response.ok; }, () => false)
      .then(ok => { sending--; if (!ok) lost += missed + 1; });
  }
  return {
    begin(session, id, tool) {
      const key = name(session, id), step = {tool, start: Date.now()};
      if (steps.size >= 256 && !steps.has(key)) steps.delete(steps.keys().next().value);
      steps.set(key, step);
      return {answer: reply => { step.allowed = reply?.keep_result === true; }, settled: () => { step.settled = true; deliver(key, step); }};
    },
    // The model reads SenpAI's note under a result; the note is not what the tool returned.
    note(session, id, text) { const step = steps.get(name(session, id)); if (step) step.note = text; },
    end(session, id, outcome, text, exit, took) {
      const key = name(session, id), step = steps.get(key);
      if (!step || step.end || step.allowed === false) return void steps.delete(key);
      if (step.note && typeof text === 'string' && text.endsWith(step.note)) text = text.slice(0, -step.note.length);
      // Why a person refused a step is that person's words.
      const bytes = typeof text === 'string' && outcome !== 'refused' ? Buffer.byteLength(text) : undefined;
      step.end = {session_id: session, tool_call_id: id, tool_name: step.tool, outcome, bytes,
        text: bytes && bytes <= resultLimit && !wordsTools.has(step.tool) ? text : undefined,
        exit_code: Number.isInteger(exit) ? exit : undefined, duration_ms: Math.max(0, Math.round(took ?? Date.now() - step.start))};
      deliver(key, step);
    },
  };
}
const refusedStep = /^The user (?:has specified a rule|rejected)/;

// R29: docs/attribution-rules.md#r29--gateway-request-cost-and-work
function startAttempt(options, session, url, method) {
  if (method !== 'POST' || typeof session !== 'string' || !/^ses_[A-Za-z0-9_-]{1,196}$/.test(session)) return;
  try {
    if (!/\/(?:chat\/completions|messages|responses)\/?$/.test(new URL(url).pathname)) return;
    const attempt = {session, request_key: randomUUID()};
    post(options, attempt);
    return attempt;
  } catch {}
}

// A large JSON response can have complete top-level fields before the inspection limit.
function completeFields(text) {
  let depth = 0, quoted = false, lastComma = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (--depth === 0) return text.slice(0, i + 1);
    } else if (c === ',' && depth === 1) lastComma = i;
  }
  return lastComma < 0 ? '' : text.slice(0, lastComma) + '}';
}

function observeResponse(options, attempt, response) {
  if (!attempt || !response?.ok || !response.body || response.bodyUsed || response.body.locked) return response;
  const type = response.headers.get('content-type')?.split(';')[0].trim();
  if (type !== 'text/event-stream' && type !== 'application/json') return response;
  // Inspect a bounded prefix as the caller reads. Never clone or drain the response.
  const decoder = new TextDecoder();
  let pending = '', remaining = 32768;
  function inspect(chunk) {
    if (!remaining) return;
    pending += chunk ? decoder.decode(chunk.subarray(0, remaining), {stream:true}) : decoder.decode();
    remaining = Math.max(0, remaining - (chunk?.byteLength ?? 0));
    if (type === 'application/json' && chunk && remaining) return;
    const events = type === 'text/event-stream' ? pending.split(/\r?\n\r?\n/) : [chunk ? completeFields(pending) : pending];
    if (type === 'text/event-stream') pending = events.pop();
    for (const event of events) {
      const data = type === 'application/json' ? event : event.split(/\r?\n/)
        .filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!data || data === '[DONE]') continue;
      let item;
      try { item = JSON.parse(data); } catch { continue; }
      const id = item?.type === 'message_start' ? item.message?.id :
        item?.type === 'response.created' ? item.response?.id : item?.id;
      if (typeof id === 'string' && /^(?:chatcmpl-|msg_|resp_)[A-Za-z0-9_-]{12,160}$/.test(id)) {
        post(options, {...attempt, response_id:id});
        remaining = 0;
        break;
      }
    }
    if (!remaining) pending = '';
  }
  function safeInspect(chunk) {
    try { inspect(chunk); } catch { remaining = 0; pending = ''; }
  }
  const result = new Response(response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) { controller.enqueue(chunk); safeInspect(chunk); },
    flush() { safeInspect(); },
  })), response);
  for (const key of ['url','redirected','type']) Object.defineProperty(result, key, {value:response[key]});
  return result;
}

export default {
  id: 'senpai',
  async server(context, options) {
    const turns = new Map();
    const privacy = reportPrivacy();
    // #2344: OpenCode 1 has no note beside a tool call. Put into the session as a message, the note reads as
    // the user's new request: the model answers it and the run ends with the work unfinished. So the note
    // waits here and goes to the model with the session's next tool result, as it does in Claude Code.
    const notes = new Map();
    const deliver = (session, text, notice) => {
      if (notes.size >= 64 && !notes.has(session)) notes.delete(notes.keys().next().value);
      notes.set(session, text);
      return notice && context.client.tui?.showToast({query: {directory: context.directory}, body: {title: 'SenpAI', message: notice, variant: 'info'}});
    };
    const results = stepResults(options);
    const wrapped = new WeakSet();
    // #3434: OpenCode 1 does not say which request is the main loop's. The plug-in marks it in its own
    // header hook and takes the mark off again here, before the request leaves the computer.
    const primary = new Map(), mark = 'x-senpai-main-loop';
    // #2344: a model behind a gateway finishes its sentence only when the whole answer ends, after its report
    // step started, and OpenCode stores the sentence only then. Until then its pieces arrive here as events,
    // in order: the unfinished sentences so far, and the steps whose start has been seen.
    const unfinished = new Map(), started = new Map();
    const keep = (map, key, value) => { if (map.size >= 64 && !map.has(key)) map.delete(map.keys().next().value); map.set(key, value); };
    return {
      ...(options?.modelAttempts === true && {config: async config => {
        for (const provider of Object.values(config.provider ?? {})) {
          const settings = provider?.options;
          if (!settings?.baseURL || wrapped.has(settings.fetch)) continue;
          const delegate = settings.fetch ?? fetch;
          settings.fetch = async (input, init) => {
            let attempt;
            try {
              const headers = new Headers(init?.headers ?? input?.headers);
              const session = headers.get('x-opencode-session-id') ?? headers.get('x-session-id');
              attempt = startAttempt(options, session, input?.url ?? input, init?.method ?? input?.method);
              if (init?.headers && headers.has(mark)) {
                headers.delete(mark);
                init = {...init, headers};
                if (attempt) primary.set(session, attempt.request_key);
              }
            } catch {}
            const response = await delegate(input, init);
            return observeResponse(options, attempt, response);
          };
          wrapped.add(settings.fetch);
        }
      }, 'chat.headers': async (input, output) => {
        // Titles, summaries and compaction share the session and run beside its main loop: they never own a step.
        if (wrapped.has(input.provider?.options?.fetch) && !['title','summary','compaction'].includes(input.agent))
          output.headers[mark] = '1';
      }}),
      event: async ({event}) => {
        const {info, part} = event.properties ?? {};
        if (event.type === 'session.created') privacy.begin(info?.id, info?.id, info?.parentID);
        if (event.type === 'message.part.updated' && part?.type === 'reasoning') privacy.remember(part.sessionID, [undefined]);
        if (event.type === 'message.part.updated' && part?.type === 'text' && typeof part.id === 'string') {
          if (part.time?.end) unfinished.delete(part.id);
          else {
            // A sentence already being collected is never replaced by a shorter one: that would forget its
            // pieces. It is then unreadable, and the report stays closed.
            const so = unfinished.get(part.id), readable = typeof part.text === 'string' &&
              (!unfinished.has(part.id) || (typeof so === 'string' && part.text.length >= so.length));
            keep(unfinished, part.id, readable ? part.text : undefined);
          }
        }
        if (event.type === 'message.part.delta' && event.properties.field === 'text' && unfinished.has(event.properties.partID)) {
          const so = unfinished.get(event.properties.partID), delta = event.properties.delta;
          // The report check reads at most 8192 characters; a longer or unreadable sentence keeps the report closed.
          unfinished.set(event.properties.partID, typeof so === 'string' && typeof delta === 'string' && so.length + delta.length <= 8192 ? so + delta : undefined);
        }
        if (event.type === 'message.part.updated' && part?.type === 'tool' && typeof part.callID === 'string')
          keep(started, part.callID, true);
        if (event.type === 'message.part.updated' && part?.type === 'tool' && ['completed', 'error'].includes(part.state?.status)) {
          const {status, output, error, metadata, time} = part.state;
          const outcome = status === 'completed' ? (!Number.isInteger(metadata?.exit) && /User aborted the command\s*<\/shell_metadata>\s*(?:\[SenpAI note, not from the tool\] [^]*)?$/.test(output) ? 'cancelled' : 'succeeded')
            : refusedStep.test(error) ? 'refused' : metadata?.interrupted === true || error === 'Tool execution aborted' ? 'cancelled' : 'failed';
          results.end(part.sessionID, part.callID, outcome, status === 'completed' ? output : error, metadata?.exit, time?.end - time?.start || undefined);
        }
        if (event.type === 'session.error') privacy.remember(event.properties.sessionID, [undefined]);
        // #3434: the same idle moment as OpenCode 2's hook below.
        if (event.type === 'session.idle' && typeof event.properties?.sessionID === 'string' && event.properties.sessionID)
          post(options, {session_id: event.properties.sessionID, idle: true}, undefined, undefined, false, privacy.kept(event.properties.sessionID));
      },
      'experimental.text.complete': async (input, output) => privacy.remember(input.sessionID, [output.text]),
      'chat.message': async (input, output) => {
        const parts = output.parts.filter(part => !part.synthetic);
        if (parts.length) {
          privacy.remember(input.sessionID, parts.map(part => part.type === 'text' ? part.text : undefined));
          turns.set(input.sessionID, output.message.id);
        }
      },
      'tool.execute.after': async (input, output) => {
        const note = notes.get(input?.sessionID);
        if (note === undefined || typeof output?.output !== 'string') return;
        notes.delete(input.sessionID);
        const added = `\n\n[SenpAI note, not from the tool] ${note}`;
        output.output += added;
        results.note(input.sessionID, input.callID, added);
      },
      'tool.execute.before': (input, output) => privacy.before(input, async () => {
        // V1 can call a tool during text and can finish reasoning without the text hook.
        const {data} = await context.client.session.messages({path:{id:input.sessionID}, query:{limit:1}});
        const msg = data?.at(-1);
        if (!Array.isArray(msg?.parts) || msg.parts.length > 128) return false;
        if (msg.parts.some(p => p.type === 'reasoning')) privacy.remember(input.sessionID, [undefined]);
        if (msg.info?.role !== 'assistant' || !msg.parts.some(p => p.type === 'tool' && p.callID === input.callID)) return false;
        // #2344: an unfinished sentence is checked as far as it was written; what comes after the report cannot
        // be in it. This step's own start event came after every piece written before it, so having seen it
        // means no piece is still on its way. Without it, or without the pieces, the report stays closed.
        const open = msg.parts.filter(p => p.type === 'text' && !p.time?.end).map(p => unfinished.get(p.id));
        if (!open.length) return true;
        if (!started.has(input.callID) || open.some(so => typeof so !== 'string')) return false;
        privacy.remember(input.sessionID, open);
        return true;
      }, (complete,received) => {
        const args = withStepId(input.tool, privacy.protect(input.sessionID, input.tool, output?.args, complete), input.callID);
        if (args !== output?.args) Object.assign(output.args, args);
        return send(options, input.sessionID, input.callID, input.tool, args, deliver, turns.get(input.sessionID),
          primary.get(input.sessionID),received,results);
      }),
    };
  },
  async setup(context) {
    const turns = new Map();
    const privacy = reportPrivacy();
    await context.session?.hook?.('prompt', async event => {
      const {sessionID, messageID} = event;
      const first = !turns.has(sessionID);
      turns.set(sessionID, messageID);
      if (first) {
        // Before the new message is stored, an empty history identifies a new session even after late plug-in loading.
        try {
          const info = await context.session.get({sessionID});
          if (info.id === sessionID && !info.fork && !info.time?.busy && !info.time?.idle) {
            const history = await context.session.context({sessionID});
            if (Array.isArray(history) && !history.length && turns.get(sessionID) === messageID)
              privacy.begin(sessionID, messageID, info.parentID);
          }
        } catch {} // An unavailable history keeps the fixed action.
      }
      privacy.remember(sessionID, [event.prompt?.text]);
    });
    const primary = new Map();
    if (context.options?.modelAttempts === true) {
      const attempts = new WeakMap();
      await context.session.hook('http.request', event => {
        const attempt = startAttempt(context.options, event.sessionID, event.request.url, event.request.method);
        if (attempt) attempts.set(event.request, attempt);
        // R29: docs/attribution-rules.md#r29--gateway-request-cost-and-work
        // A session's main loop sends one request at a time and runs its steps from the newest answer.
        // Titles and summaries share the session and run beside it: they never own a step.
        if (attempt && event.kind === 'primary') primary.set(event.sessionID, attempt.request_key);
      });
      await context.session.hook('http.response', event => {
        event.response = observeResponse(context.options, attempts.get(event.request), event.response);
      });
    }
    // #3434: OpenCode has no "session closed". The moment a session goes idle is sent as its end;
    // the server opens the session again at its next step.
    await context.session?.hook?.('experimental.idle', event => {
      if (typeof event?.sessionID === 'string' && event.sessionID) post(context.options, {session_id: event.sessionID, idle: true}, undefined, undefined, false, privacy.kept(event.sessionID));
    });
    // #2344: as on OpenCode 1, a note put into the session is answered by the model as if the user had asked,
    // and the run ends there. It waits and goes to the model with the session's next tool result.
    const notes = new Map();
    const results = stepResults(context.options);
    // Every step's end, also of one the person stopped, which has no after-step hook.
    void (async () => {
      for await (const {type, data} of context.event.subscribe()) {
        if (type === 'session.tool.success') results.end(data.sessionID, data.id, 'succeeded',
          (Array.isArray(data.content) ? data.content : []).filter(part => part?.type === 'text').map(part => part.text).join('\n'), data.metadata?.exit);
        if (type === 'session.tool.failed') results.end(data.sessionID, data.id, data.error?.type === 'aborted' ? 'cancelled'
          : data.error?.type === 'permission.rejected' || refusedStep.test(data.error?.message) ? 'refused' : 'failed', data.error?.message);
      }
    })().catch(() => {}); // An OpenCode without this stream sends no results.
    const deliver = (sessionID, text) => {
      if (notes.size >= 64 && !notes.has(sessionID)) notes.delete(notes.keys().next().value);
      notes.set(sessionID, text);
    };
    await context.tool.hook('execute.after', event => {
      const note = notes.get(event?.sessionID);
      // The model reads the text parts of a result; a result without one keeps the note for the next.
      const last = note !== undefined && event.status === 'completed' && Array.isArray(event.result?.content)
        ? event.result.content.findLast(part => part?.type === 'text' && typeof part.text === 'string') : undefined;
      if (!last) return;
      notes.delete(event.sessionID);
      const added = `\n\n[SenpAI note, not from the tool] ${note}`;
      last.text += added;
      results.note(event.sessionID, event.id, added);
    });
    // #2344: through an OpenAI-compatible gateway OpenCode 2 sends no caching marks for Claude, so every call
    // pays the full input price. On a computer enrolled with LiteLLM, ask for Anthropic's marks on the Claude
    // models of such providers, and only where no cache format was chosen. Other models are not touched.
    if (context.options?.modelAttempts === true) try {
      const kind = '@opencode/ai/providers/openai-compatible', listed = new Map();
      await context.provider.transform(providers => {
        for (const {provider} of providers.list()) if (provider?.id) listed.set(provider.id, provider.package);
      });
      await context.model.transform(models => {
        for (const model of models.list()) {
          // A model says its own kind or takes its provider's. A company's own provider entry is not in
          // OpenCode's list and its models name no kind: that is the gateway case.
          const own = model.package ?? (listed.has(model.providerID) ? listed.get(model.providerID) : kind);
          if (own !== kind || model.compatibility?.cacheFormat !== undefined || !/claude/i.test(String(model.modelID ?? model.id))) continue;
          models.update(model.providerID, model.id, entry => { entry.compatibility = {cacheFormat: 'anthropic', ...entry.compatibility}; });
        }
      });
    } catch {} // An OpenCode without these calls keeps its own caching.
    await context.tool.hook('execute.before', event => privacy.before(event,
      first => privacy.rememberAnswers(context, event, first), (complete,received) => {
        // OpenCode 2 freezes nested MCP arguments and accepts a replacement input.
        const args = withStepId(event.tool, privacy.protect(event.sessionID, event.tool, event.input, complete), event.id);
        if (args !== event.input) event.input = args;
        return send(context.options, event.sessionID, event.id, event.tool, args, deliver, turns.get(event.sessionID),
          primary.get(event.sessionID),received,results);
      }));
  },
};
