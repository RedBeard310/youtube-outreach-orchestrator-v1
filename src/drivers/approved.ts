import type { Lead } from '../db.ts';
import { runChild, runChildCapture } from '../run.ts';

export interface ApprovedResult {
  attempted: number;
  exit_code: number | null;
  error?: string;
  /** Per-status counts read off the child's `=== Final tally ===` block, or null
   *  when the child printed none (a dry run, or a crash before the summary). */
  outcomes?: Record<string, number> | null;
}

// youtube-email-outreach-v1 ends a run with:
//
//   === Final tally ===
//     sent_to_smartlead: 8
//     failed: 10
//
// and then exits 0 whether that read 18 sent or 18 failed, because a per-lead
// failure is deliberately not fatal to the batch. So the exit code cannot tell a
// clean send from a broken one, and until 2026-09-24 nothing else could either:
// the orchestrator logged `send_attempted=18 send_exit=0` for a run that lost ten
// finished emails to a network flap. Read the tally so the JSONL line says what
// actually happened.
export function parseFinalTally(output: string): Record<string, number> | null {
  const start = output.lastIndexOf('=== Final tally ===');
  if (start < 0) return null;
  const counts: Record<string, number> = {};
  for (const line of output.slice(start).split('\n').slice(1)) {
    const m = /^\s+([a-z_]+):\s*(\d+)\s*$/.exec(line);
    if (!m) {
      // The tally is a contiguous indented block; the first line that isn't one
      // ends it. Keep scanning past blank lines so a trailing newline doesn't
      // truncate a real tally.
      if (line.trim() === '') continue;
      break;
    }
    counts[m[1]] = Number(m[2]);
  }
  return Object.keys(counts).length ? counts : null;
}

// WHY A SEND DIED, WHEN THE TALLY NEVER PRINTED (2026-12-22).
//
// parseFinalTally covers the child that finishes and reports. It does not cover the
// child that dies first. On 2026-12-22 the morning send took 8 parked leads, the email
// repo exited 1 before printing a tally, and the JSONL line read
// `send_exit: 1, send_error: null, send_sent: null, send_failed: null`. The child's
// output went to the terminal, which is a session nobody keeps, so the only durable
// record of a money-path failure said nothing at all about it. `error` was null because
// RunResult.error is set only when the SPAWN fails — a process that runs and exits 1
// never touches it.
//
// So when the money path exits non-zero with no tally, keep the end of what it said.
// Prefer lines that name a fault, because the tail of an npm run is usually npm's own
// "exited with code 1" boilerplate and not the reason.
//
// REDACTED ON THE WAY OUT. This string is written to a log file that gets committed,
// and the child is talking to APIs that take keys. Anything shaped like a credential is
// replaced before it can be stored. The house rule is that a key value is never printed,
// echoed, logged or committed, and a diagnostic is not an exception to it.
const FAULT_LINE =
  /\b(error|fatal|failed|refused|unauthorized|forbidden|invalid|timeout|ENOTFOUND|ECONN\w*|EAI_AGAIN|throw|exception|\b[45]\d\d\b)/i;
// npm's own epilogue describes the exit, never the cause.
// `ERR!` ends in punctuation, so a trailing \b after it never matches a following
// space. Keep the word-boundary on the word-shaped variants only.
const NPM_NOISE = /^npm (?:ERR!|(?:error|notice|warn)\b)|exited with code|^\s*$/i;
const SECRET_SHAPED = [
  // key=value / "key": "value" for anything named like a credential.
  /\b([A-Za-z0-9_]*(?:api[_-]?key|apikey|token|secret|password|passwd|authorization|bearer)[A-Za-z0-9_]*)(\s*[=:]\s*"?)([^\s",}]{8,})/gi,
  // Bare provider-shaped tokens that carry no name beside them.
  /\b(sk-|rk_|key-|AIza)[A-Za-z0-9_\-]{12,}/g,
];

export function redactSecrets(text: string): string {
  let out = text;
  out = out.replace(SECRET_SHAPED[0], (_m, name, sep) => `${name}${sep}[redacted]`);
  out = out.replace(SECRET_SHAPED[1], '[redacted]');
  return out;
}

/**
 * Build a one-string reason from a dead child's captured output, or null when it said
 * nothing worth keeping. `maxChars` bounds what reaches the log line.
 */
export function describeChildFailure(
  stdout: string,
  stderr: string,
  maxChars = 400,
): string | null {
  // stderr last: a fault usually ends up there, and the tail is the freshest word.
  const lines = `${stdout}\n${stderr}`
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !NPM_NOISE.test(l));
  if (lines.length === 0) return null;

  const faults = lines.filter(l => FAULT_LINE.test(l));
  // Three lines is enough to carry a message and the call that raised it, and short
  // enough that a log line stays readable.
  const picked = (faults.length ? faults : lines).slice(-3);

  const joined = redactSecrets(picked.join(' | '));
  return joined.length > maxChars ? `${joined.slice(0, maxChars - 1)}…` : joined;
}

// Read one status out of a parsed tally.
//
// A parsed tally is a COMPLETE statement: the email repo prints a line per status it saw,
// so a status that is absent happened zero times. Only a missing tally (a dry run, or a
// crash before the summary) is genuinely unknown, and that is the only case that returns
// null. Before 2026-09-25 both collapsed to null, so a clean send logged
// `send_failed: null` and printed `failed=?` — indistinguishable from a send nobody
// measured, which is the exact shape that let ten finished emails sit unnoticed for a day.
export function tallyCount(
  outcomes: Record<string, number> | null | undefined,
  status: string,
): number | null {
  if (!outcomes) return null;
  return outcomes[status] ?? 0;
}

export interface DriverOpts {
  dryRun?: boolean;
}

// Shared shell-out to youtube-email-outreach-v1's `npm run outreach`. `extraArgs`
// selects the stage span: prep passes `--stop-after enrich`; send passes nothing
// (so the email repo's stage gates skip the already-done find/verify/enrich and
// only compose + push). All the real logic lives in the email repo — this repo
// just chooses which stages to run and hands over the lead ids.
async function runOutreach(
  leads: Lead[],
  extraArgs: string[],
  label: string,
  humanAction: string,
  opts: DriverOpts,
  captureTally = false,
): Promise<ApprovedResult> {
  // An EMPTY BATCH IS A COMPLETE STATEMENT, NOT AN UNKNOWN (2026-09-26). Nothing
  // was attempted, so nothing was sent and nothing failed. Returning `null` here
  // made the drained-lane case print `attempted=0 sent=? failed=?` and log
  // `send_sent: null`, which is the same shape a crashed-before-the-tally send
  // writes — the exact ambiguity tallyCount() was added to kill one day earlier.
  // `{}` is a tally with no statuses in it, which tallyCount reads as 0 each.
  if (leads.length === 0) return { attempted: 0, exit_code: 0, outcomes: {} };

  const repoPath = process.env.EMAIL_OUTREACH_REPO_PATH;
  if (!repoPath) throw new Error('EMAIL_OUTREACH_REPO_PATH is not set');

  const concurrency = process.env.APPROVED_CONCURRENCY ?? '4';
  const idCsv = leads.map(l => l.id).join(',');
  const args = ['run', 'outreach', '--', '--lead-ids', idCsv, '--concurrency', concurrency, ...extraArgs];

  if (opts.dryRun) {
    console.log(`[${label}] DRY RUN — would run in ${repoPath}: npm ${args.join(' ')}`);
    return { attempted: leads.length, exit_code: 0, outcomes: null };
  }

  console.log(`[${label}] ${humanAction} for ${leads.length} lead(s)`);
  if (!captureTally) {
    const result = await runChild('npm', args, repoPath);
    return { attempted: leads.length, exit_code: result.exit_code, error: result.error, outcomes: null };
  }
  // runChildCapture still tees the child to this terminal, so the visible output
  // is unchanged; it just also keeps a copy to read the tally out of.
  const result = await runChildCapture('npm', args, repoPath);
  const outcomes = parseFinalTally(`${result.stdout}\n${result.stderr}`);
  // A child that ran and died without a tally leaves `error` unset (see
  // describeChildFailure). Fill it from what it actually said, so the JSONL line keeps
  // the reason after the terminal is gone. A real spawn error already in `error` wins —
  // it is the more precise statement, and the child printed nothing in that case anyway.
  const error =
    result.error ??
    (outcomes === null && result.exit_code !== 0
      ? describeChildFailure(result.stdout, result.stderr) ?? undefined
      : undefined);
  return { attempted: leads.length, exit_code: result.exit_code, error, outcomes };
}

// PREP (runs on the tick): find -> verify -> enrich, then park each lead at
// `outreach_status = ready_data_scraped` via `--stop-after enrich`. Compose and the
// SmartLead push never fire here — those are the on-demand `npm run send` step.
// This is the decoupling (2026-07-17): every approved lead ends the tick "lying
// in wait, ready to write," and the tick never sends. Because the tick never
// reaches `sent_to_smartlead`, nothing it does can arm the enrichment-DB cleanup
// (which only ever targets already-sent leads).
export async function driveApprovedPrep(leads: Lead[], opts: DriverOpts = {}): Promise<ApprovedResult> {
  return runOutreach(
    leads,
    ['--stop-after', 'enrich'],
    'approved-prep',
    'prepping (find -> verify -> enrich, parking at ready_data_scraped)',
    opts,
  );
}

// SEND (on-demand, `npm run send`): resume parked leads through compose -> push.
// Leads enter at `ready_data_scraped` (or `email_drafted` from a partial prior send); the
// email repo's gates skip find/verify/enrich and only write + push to SmartLead.
// This is the only path that sends, and it runs exactly when you trigger it —
// writing/sending an email is now fully disconnected from everything else.
export async function driveApprovedSend(leads: Lead[], opts: DriverOpts = {}): Promise<ApprovedResult> {
  return runOutreach(
    leads,
    [],
    'approved-send',
    'writing + sending (compose -> push)',
    opts,
    true, // read the final tally: this is the money path, and its exit code is always 0
  );
}
