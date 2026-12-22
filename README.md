# SenpAI OpenCode plug-in

This plug-in makes one call before an OpenCode tool step, and one after it when the company keeps results (below). It sends the session
id (`session_id`), the step id (`tool_call_id`), the tool name (`tool_name`) and
the step's command (below) to the one address supplied in its settings. The native user-message id (`turn_id`)
lets the server remind once per turn; synthetic reminders do not start a turn. One source file supports OpenCode 1
and 2. A before-step call proves neither completion nor success. It also names the plug-in's version (`x-senpai-addon-version`).

For computers enrolled with LiteLLM, Setup also sets `modelAttempts`. On a model request the plug-in sends OpenCode’s session ID and a new request key to the same address. When it sees the provider’s ID in the reply, it sends that ID with the same request key. Failed calls keep their original key. The gateway supplies the price. The plug-in forwards the response to OpenCode as it arrives and inspects at most the first 32 KiB for the ID. Native trace and log export stay off.

With `modelAttempts`, a step also carries the request key of the newest model request of its session's main loop (`request_key`), so the server knows which billed request ran the step. Title and summary requests never own a step. OpenCode 1 does not say which requests are the main loop's: there the plug-in marks the main loop's request in its own header hook (`x-senpai-main-loop`) and takes the mark off before the request leaves the computer.

OpenCode has no "session closed" moment. The plug-in sends the moment a session goes idle (`{session_id, idle: true}`, nothing else); the server keeps it as the session's end and opens the session again at its next step.

For SenpAI's own report step only, it also copies `c.w` to
`reporting.work_handle` for a UUIDv7 in canonical unpadded base64url.
The server validates that handle and finds the report's action; the plug-in
never derives an action or assigns a ticket. Invalid references stay local.
Only `senpai_report_events`, `senpai-report_events` and
`mcp__senpai__report_events` carry references. Use the `senpai` reporting name
in company settings.

For a step of OpenCode's own tools (`bash`, `shell`, `read`, `write`, `edit`,
`multiedit`, `grep`, `glob`, `list`, `task`) it also sends two texts of the
step's arguments, when the step has them (`tool_input`): the command line, or
the file path or search pattern the step names (`command`), and the reason the
agent stated for the step (`description`), each cut at 2,048 characters. For any
other tool, such as a connected ticket or database tool, it sends the tool's
name only. This is what the hooks of Claude
Code and Codex send for a step. The server masks keys, passwords and e-mail
addresses in them before storing, and drops both when the company's "keep
OpenCode text" policy is off.

After a step it sends what the step returned to the model, or its error text,
with the outcome, the size, the exit code and the duration, in a request of its
own to the same address with `/result` added. It does so only when the server's
answer to that step's start said the company keeps OpenCode text
(`keep_result: true`); without that word, as from an older server or when the
answer did not come, nothing of the result leaves the computer. A file the step
read or a command's output is part of its result. The server masks keys,
passwords and e-mail addresses before storing. A text over 256 KB is left out
and only its size is sent; so is the text of `task`, `subagent`, `question` and
the to-do tools, which return what a person or a model wrote. For a step refused
by a permission rule or by the person only that fact is sent, never the person's
words. The model reads its result without waiting for this. It is sent once: a
result that could not be delivered is dropped, and the next one that arrives
says how many were (`lost`).

Apart from these texts and that compact handle, it never sends tool
arguments. It never sends prompts, answers,
repository names, branches or commits. It never reads or writes files, reads
environment variables, starts a process, adds a data label or installs a service.
It has no dependencies. OpenCode supplies its options: `endpoint` (the complete
hook URL, `/v1/hooks/step/{source_id}`) and `token` (the native client credential
issued for these company settings). It identifies the company source, not a
person, and goes in the Authorization header, never the body or a log.
Never put the company source/registration credential, gateway signing key,
reporting-tool key or model-provider key in the plug-in options.

There is one attempt per call, with a five-second timeout and no redirects or retry.
The hook returns immediately, without waiting for a response.
A successful response can carry the server's reporting reminder or steering
text. The plug-in never rejects the tool or starts another model run for it.
On OpenCode 1 the text is added to the end of the session's next tool result,
after the line `[SenpAI note, not from the tool]`, so the developer sees it there
and the model reads it while it goes on working; a note with no later tool
result is dropped. On OpenCode 2 it is added the same way, to the last text part
of the next tool result.

On OpenCode 2, on a computer enrolled with LiteLLM (`modelAttempts`), the plug-in
asks OpenCode to send Anthropic's caching marks for Claude models reached through
an OpenAI-compatible provider (`compatibility.cacheFormat: "anthropic"`); without
them such a gateway caches nothing and every call pays the full input price. A
model that already names a cache format, any other model and any other kind of
provider are left as they are. OpenCode does not tell a plug-in the kind of a
provider entry the company wrote itself, so every such entry is taken as the
gateway: a company that writes its own entry for another kind of provider and
does not want the marks there sets that model's `compatibility.cacheFormat`.
The server decides whether to send it; the plug-in has no reporting rules.
An error, timeout, invalid JSON or an unrecognized answer does nothing.
A failed call does not stop the tool step. The server can therefore miss a call
when it cannot be reached; this is not a durable delivery queue.

OpenCode checks out the exact Git commit named in the company settings.
Git must be available on the managed computer. On an
empty cache, an unreachable download can delay OpenCode and leave the plug-in
unloaded. That behavior belongs to OpenCode and is separate from the plug-in's
call timeout.

The server judges a report's form and answers a wrong one with what is missing. Before delivery the plug-in checks one thing, whatever the shape: every name and text in the command is a word of the compact report, a plain ID, a ticket named with its repository (`owner/repo#12`) in a ticket entry, a source name from SenpAI's own list, or repeats nothing of the local conversation and holds none of the reporting, native client and LiteLLM keys issued by Setup. Otherwise the call stays on the computer. The next step then says only that a report was kept, whether it was a start and which field was refused. OpenCode 2 can convert a text command to an object first. If the plug-in receives text, it stops the call and asks for an object. A legacy `events` list also stays on the computer: OpenCode is offered one tool that takes `c` only. The client drops an invalid operation name before sending a compact report. It checks report explanations against the local conversation. A match of 32 UTF-16 units, a complete shorter text (including one copied without surrounding whitespace), incomplete history or a comparison beyond the local limit triggers fixed wording for the main explanation. A sentence the model has not finished when its report starts is checked as far as it was written; a note put into the session is checked like an answer. The same check leaves an unverifiable category, written defect ID or label, bug-origin reason, evidence locator or an exposure that is no report word out of the report and sends the rest; the server asks for one the report needs. A helper's conversation is remembered and checked exactly as its lead's. A short name of lowercase words (a work name, category, defect ID or label, reason or evidence), a branch or tag name under `refs/` and a short destination name always pass: they have no spaces and no run of more than 20 (a branch: 24) letters and digits. When a bug repair cannot be stored without a field that would be left out, the report stays on the computer and the agent is told what to correct, in a form that always passes. Memory is fixed: at most 64 sessions of 8,192 fingerprints of 8 bytes; the session used longest ago is forgotten first, and a new helper counts as use of its lead. A UUID defect ID stays usable. Only fingerprints and a substitution count stay in memory. The count is available on `senpai.opencode.report_substitutions`.

## Windows rollout

In Setup, connect the company’s LiteLLM gateway. Copy the same settings for OpenCode 1 and 2. Merge these entries into `C:\ProgramData\opencode\opencode.json` on every computer. Before restarting OpenCode, clear `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` from its launch settings. Older Setup pages provide a separate `opencode-managed.json` for each version. With those files, apply the matching `config` and `environment` sections. Keep a copy of the original machine policy and permissions. Give standard users read access and administrators or SYSTEM write access. Restart OpenCode, including the OpenCode 2 background service.

Set the model provider to the company gateway and distribute a separate gateway key per developer with the company’s credential system. Keep that key out of the shared file. Install the company CA in the Windows trust store if needed and apply the usual proxy and no-proxy settings for the gateway.

The managed gateway and default model take precedence over conflicting user, project and environment settings. Extra providers can still merge in. Limit selectable providers with `enabled_providers` on OpenCode 1 or `provider.use` policies on OpenCode 2. A developer can choose an allowed model on the command line. OpenCode 1 can skip external plug-ins in pure mode. Use company network and gateway controls when all requests must use that gateway. Administrators can change the machine policy.

Start a session and check the issued key’s last use in Setup. After the cost round, compare the session’s charge with the developer’s gateway receipt. To remove the integration, restore the previous machine file, launch environment and access rules, revoke the retired SenpAI key in Setup, and restart OpenCode. Remove only the plug-in’s package from OpenCode’s own cache if IT requires a clean disk. The plug-in installs no service.

## How to verify

Read `index.js` at the release tag. There is no build step: the release archive
contains that file byte for byte. Unpack the archive to compare it with the tag.
Compare the SHA-256 of the archive your computers download with the checksum
published beside the release. A SenpAI-served copy must have the same checksum.

Set `opencode_plugin_package` on the server to
`senpai-opencode-plugin@git+https://github.com/canpainc/senpai-opencode-plugin.git#<full-40-character-commit>`
for the reviewed release, or use the same form for a company Git mirror.
Both copied settings carry that exact revision. Tags and release-archive addresses
are rejected: a publisher can replace an archive while keeping its address.
OpenCode has no settings field that enforces an archive checksum. The commit pin
selects the reviewed source; it does not detect edits to a developer-owned cache.
