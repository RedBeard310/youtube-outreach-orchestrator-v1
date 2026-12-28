#!/usr/bin/env bash
# Backfill chain (2026-08-01, Casey-approved): runs approved_hold enrichment
# batches back-to-back until the pool is empty, so no idle time between the
# daily ~500-id batches. Temporary blitz infra — delete with the backfill.
#
#   nohup bash scripts/backfill/chain.sh >/dev/null 2>&1 &
#
# Stop cleanly: touch logs/backfill-2026-07/halt.flag (takes effect at the
# next batch boundary; kill the outreach process too if you want it NOW).
#
# Enrichment storage needs no drain: the store is Postgres and has no record cap.
# Two consecutive nonzero batch exits = hard wall (quota exhausted, or the database
# unreachable): stop and leave hard-wall.flag rather than grind.

set -u
ORCH=/home/casey/repos/youtube-outreach-orchestrator-v1
EMAIL=/home/casey/repos/youtube-email-outreach-v1
DIR=$ORCH/logs/backfill-2026-07
HALT=$DIR/halt.flag
CHAINLOG=$DIR/chain.log

log() { echo "[$(date -u +%FT%TZ)] $*" >>"$CHAINLOG"; }

# Single-instance guard (2026-08-09): multiple sessions (this one, the automator
# session's own relauncher) all restart this script and have raced each other
# into duplicate chains — two chains double-process the same leads. flock makes
# the winner exclusive; every later launch exits here quietly. The lock dies
# with the process, so a crashed chain never wedges the next launch.
exec 9>"$DIR/.chain-lock"
if ! flock -n 9; then
  log "another chain instance already holds the lock — exiting (pid $$)"
  exit 0
fi

# Transcript preflight, named `supadata_ok` until 2026-11-01 and now
# `transcripts_ok`, because the provider it is named after has been the BACKUP since
# 2026-08-13 and its plan has been cancelled since August, so it answers 429 for
# every key, forever. That means this gate only ever holds when DECODO fails, and
# every hold it has reported since then has been logged under the wrong provider:
# measured on 2026-11-01, a live probe reads `decodo=http-401 supadata=429x2` when
# Decodo is refused, and `200 decodo` when it is not. See the note in the probe.
#
# Supadata preflight (added 2026-08-07, fixed same day): enrichment dies at the
# transcript stage when the Supadata plan quota is exhausted (the 2026-08-05
# incident burned 187 leads' retry budget in ~70 min). Probe before every batch;
# while EVERY configured key is limited, WAIT instead of launching. This also
# makes the chain safe against well-meaning restarts from other sessions —
# relaunching it while Supadata is down just waits.
#
# Fix (same day): the first version of this probe only ever checked the bare
# SUPADATA_API_KEY via a plain `dotenv/config` — which finds nothing (this repo
# has no local .env by design) and never sees the SUPADATA_API_KEY_1/_2 rotation
# pool added that morning. It always reported "limited" even with a fresh key 2
# sitting right there. Now it loads the real shared env file (same lookup order
# as src/lib/load-env.ts) and succeeds if ANY configured key returns 200.
transcripts_ok() {
  local code
  code=$(node -e '
const { existsSync } = require("fs");
const { homedir } = require("os");
const { join } = require("path");
const dotenv = require("/home/casey/repos/quick-youtube-channel-research-v1/node_modules/dotenv");
const candidates = [
  process.env.SHARED_ENV_FILE,
  join(homedir(), "Claude", "env-storage", ".env"),
  join(homedir(), "env-storage", ".env"),
].filter(Boolean);
const shared = candidates.find((p) => existsSync(p));
if (shared) dotenv.config({ path: shared });

const keys = [];
const seen = new Set();
const add = (v) => { v = (v || "").trim(); if (v && !seen.has(v)) { seen.add(v); keys.push(v); } };
add(process.env.SUPADATA_API_KEY);
let gap = 0;
for (let i = 1; i <= 50; i++) {
  const v = process.env[`SUPADATA_API_KEY_${i}`];
  if (v) { gap = 0; add(v); } else if (++gap >= 5) break;
}

// Decodo (2026-08-13) is now the PRIMARY transcript provider in the quick/deep
// repos, so the gate passes if a live Decodo probe returns a transcript, even
// with every Supadata key exhausted. Probe = one real youtube_subtitles request
// (~$0.0005) against a stable video, tried twice (their 613 scrape-failure is
// transient); Supadata keys are only probed if Decodo cannot answer.
let decodoKey = null;
for (const [name, value] of Object.entries(process.env)) {
  if (name.toLowerCase() === "decodo_api_key" && (value || "").trim()) { decodoKey = value.trim(); break; }
}

// WHICH PROVIDER FAILED IS PART OF THE ANSWER (2026-11-01). This printed a bare
// "200"/"ERR" and the caller logged "supadata limit still active" for every refusal,
// so a DECODO outage was reported under the name of the provider Casey cancelled in
// August. On 2026-10-31 the gate held the chain from 04:52Z to 08:02Z — three hours
// of the only lane still producing while discovery is paused — and both the log line
// and the hourly check-in that quotes it named Supadata. Decodo is probed first and
// is the primary, so a refusal is far more likely to be the Decodo half, and "drop
// Supadata" (the obvious reading) would not have fixed one minute of it.
// NO APOSTROPHES BELOW THIS LINE: the whole script is one single-quoted bash string.
(async () => {
  let decodoWhy = decodoKey ? "no-answer" : "absent";
  if (decodoKey) {
    const auth = decodoKey.includes(":") ? `Basic ${Buffer.from(decodoKey).toString("base64")}` : `Basic ${decodoKey}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await fetch("https://scraper-api.decodo.com/v2/scrape", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: auth },
          body: JSON.stringify({ target: "youtube_subtitles", query: "dQw4w9WgXcQ" }),
          signal: AbortSignal.timeout(60000),
        });
        if (r.status === 200) {
          const body = await r.json();
          if (body?.results?.[0]?.content) { console.log("200 decodo"); return; }
          decodoWhy = "http-200-empty";
        } else {
          // THE CODE IS NOT THE REASON (2026-12-18). This printed a bare `http-403`,
          // which covers a disabled account, a lapsed plan, a blocked IP and a
          // malformed target, and only one of those ever clears by waiting. On
          // 2026-12-16 the gate held 34 hours on `decodo=http-403`, every hourly
          // check-in quoted that wording, and learning that the body said
          // "User is disabled, please contact support" took a hand probe the next
          // morning. Decodo puts its reason in `message`, so carry it: the log line
          // is the only place this outage is ever described. Condensed to letters,
          // digits and spaces and capped, because the whole answer has to stay on one
          // line beside the Supadata half, and the code stays first so every reader
          // of `decodo=<code>` keeps working unchanged.
          let detail = "";
          try {
            const text = (await r.text()).slice(0, 2000);
            let msg = "";
            try { msg = String(JSON.parse(text)?.message || ""); } catch { msg = text; }
            msg = msg.replace(/[^A-Za-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 48);
            if (msg) detail = `(${msg})`;
          } catch { /* a body we could not read is not part of the answer */ }
          decodoWhy = `http-${r.status}${detail}`;
        }
      } catch (e) {
        decodoWhy = /timeout|abort/i.test(String(e)) ? "timeout" : "unreachable";
      }
    }
  }
  const supaCodes = [];
  for (const key of keys) {
    try {
      const r = await fetch("https://api.supadata.ai/v1/transcript?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ", { headers: { "x-api-key": key } });
      if (r.status === 200) { console.log("200 supadata"); return; }
      supaCodes.push(String(r.status));
    } catch { supaCodes.push("unreachable"); }
  }
  // Counted, not listed: the pool has run to several keys and one line per key would
  // bury the Decodo half of the answer, which is the half that is usually the cause.
  const tally = {};
  for (const c of supaCodes) tally[c] = (tally[c] || 0) + 1;
  const supa = keys.length === 0
    ? "nokeys"
    : Object.entries(tally).map(([c, n]) => `${c}x${n}`).join(",");
  console.log(keys.length === 0 && !decodoKey
    ? "NOKEYS"
    : `DOWN decodo=${decodoWhy} supadata=${supa}`);
})();
' 2>/dev/null)
  # Mirrors $OPENROUTER_STATE below: the caller logs the reason rather than assuming one.
  TRANSCRIPT_STATE="${code:-unprobeable}"
  case "$TRANSCRIPT_STATE" in 200*) return 0 ;; *) return 1 ;; esac
}

# OpenRouter credit preflight (added 2026-09-15 after the 09-14/15 burn).
#
# WHY. Every enrichment lead ends at an OpenRouter call, and the account ran dry
# at 2026-09-14T22:10Z. The chain had no idea: it kept launching batches, each
# lead ran stage 1 (YouTube harvest) and stage 2 (Decodo transcripts, paid) and
# then died at stage 4 on `openrouter HTTP 402`. Nine batches, ~1,635 lead
# attempts, every one exit=0 done=0 — so the hard-wall guard never saw it, and
# the zero-progress guard read it as a generic "infra outage", refunded the
# attempts and retried an hour later, forever. It also escalated: the pool grew
# to 590 when Casey promoted the 423, so the last two batches were 500 leads
# failing 499 apiece, two hours each. By 06:26Z all 66 YouTube keys were
# exhausted and the streak had passed BACKFILL_ZERO_REFUND_MAX, so real leads
# started counting attempts against a fault that had nothing to do with them.
#
# The two gates above already have exactly this shape for the other two paid
# dependencies. This is the third one, and it was the only dependency of the
# three with no gate. Same contract: probe before every batch, WAIT while the
# account is empty, self-clear the moment credits land (the chain picks the
# failed leads back up by itself, they never leave the pool).
#
# Fail OPEN, deliberately: a probe we could not complete (no key, network error,
# non-200, unparseable body) is not proof of anything, so it returns OK and the
# batch runs. Same rule the check-in's credit probe uses. The only thing that
# stops the chain is OpenRouter itself saying the balance is below the floor.
# The probe costs nothing — /credits is not a billed endpoint.
openrouter_ok() {
  local out
  out=$(node -e '
const { existsSync } = require("fs");
const { homedir } = require("os");
const { join } = require("path");
const dotenv = require("/home/casey/repos/quick-youtube-channel-research-v1/node_modules/dotenv");
const shared = [process.env.SHARED_ENV_FILE, join(homedir(),"Claude","env-storage",".env"), join(homedir(),"env-storage",".env")].filter(Boolean).find((p)=>existsSync(p));
if (shared) dotenv.config({ path: shared });
const key=(process.env.OPENROUTER_API_KEY||"").trim();
const floor=Number(process.env.BACKFILL_MIN_OPENROUTER_USD||"1");
(async()=>{
  if(!key){console.log("OK nokey");return;}
  try{
    const r=await fetch("https://openrouter.ai/api/v1/credits",{headers:{authorization:`Bearer ${key}`},signal:AbortSignal.timeout(20000)});
    if(!r.ok){console.log("OK probe-http-"+r.status);return;}
    const body=await r.json();
    const granted=Number(body?.data?.total_credits), used=Number(body?.data?.total_usage);
    if(!Number.isFinite(granted)||!Number.isFinite(used)){console.log("OK probe-unparseable");return;}
    const left=granted-used;
    console.log(left<floor ? `DRY ${left.toFixed(2)} ${floor.toFixed(2)}` : `OK ${left.toFixed(2)}`);
  }catch{console.log("OK probe-error");}
})();
' 2>/dev/null)
  case "$out" in
    DRY*) OPENROUTER_STATE="$out"; return 1 ;;
    *) OPENROUTER_STATE="$out"; return 0 ;;
  esac
}

SELF_MTIME="$(stat -c %Y "$0" 2>/dev/null || echo 0)"
# The script's own arguments, kept so the re-exec below can be reached from inside a
# function (where "$@" is the FUNCTION's arguments and not the script's).
SELF_ARGS=("$@")

# Self-reload (2026-09-02, copied from scripts/autopilot/campaign-loop.sh).
# Bash does not re-read an edited script mid-run, so a committed fix to THIS
# file does nothing until the loop process restarts. This chain has been up
# for over a week at a stretch, so "it will pick it up eventually" means never.
# That is the 2026-07-13 shape exactly: a back-off fix sat dormant ~9h through
# continued thrash until an incidental restart happened to load it. Re-exec
# when the file changes on disk AND still parses, so an autopilot-improve
# commit self-deploys at the next batch boundary rather than needing a
# `systemctl restart` that would kill whatever batch is in flight. `exec` keeps
# the same PID so systemd sees no restart, and re-running the `exec 9>` line
# above re-takes the single-instance lock on the same process.
#
# RE-EXEC THROUGH THE INTERPRETER, NOT THROUGH $0 (2026-09-30). This was copied
# from campaign-loop.sh, which git tracks as 100755, so `exec "$0"` works there.
# chain.sh is tracked 100644 and its unit runs it as `/usr/bin/env bash chain.sh`,
# so `exec "$0"` asks the kernel to run a file with no execute bit:
#
#   chain.sh: line 201: .../chain.sh: Permission denied
#
# A failed `exec` takes the shell down with it, so the one mechanism built to
# deploy a fix WITHOUT killing an in-flight batch was instead killing the
# process — the exact failure it exists to avoid. It fired on 2026-09-29 at
# 17:41:47Z when a checkout changed the mtime; the chain happened to be idle,
# systemd's Restart=always brought it back 60s later, and the only trace was one
# bare "Permission denied" naming no cause. Going through `bash` works whatever
# the mode bit is, so losing the execute bit can never break the self-deploy again.
#
# A FUNCTION SINCE 2026-12-19, so the gates below can reach it: it used to be
# written inline at the top of the main loop, which a gate's own wait loop never
# returns to. See gate_hold().
self_reload_if_changed() {
  local now_mtime
  now_mtime="$(stat -c %Y "$0" 2>/dev/null || echo 0)"
  if [ "$now_mtime" != "$SELF_MTIME" ] && bash -n "$0" 2>/dev/null; then
    log "chain.sh updated on disk (mtime $SELF_MTIME → $now_mtime) — re-exec'ing to load it"
    exec bash "$0" ${SELF_ARGS[@]+"${SELF_ARGS[@]}"}
    # Only reached if exec itself failed. Say so, then carry on with the old code:
    # a stale chain that keeps enriching beats a dead one, and systemd would
    # otherwise restart us into the same failure every 60s.
    log "re-exec FAILED (exit $?) — continuing on the already-loaded copy; the fix deploys on the next restart"
    SELF_MTIME="$now_mtime"
  fi
}

# A GATE THAT WAITS IN SILENCE CANNOT BE TOLD FROM ONE THAT HAS WEDGED, AND NO FIX
# REACHES IT WHILE IT HOLDS (2026-12-19).
#
# All three gates below were the same five lines: say the reason once, then
# `while ! probe; do sleep 1800; done`. Both halves of that cost this cycle.
#
# 1. The wait never returns to the top of the main loop, so `self_reload_if_changed`
#    above — the one mechanism built to deploy a fix without killing a batch — is
#    unreachable for the whole outage. On 2026-12-18 an autopilot-improve commit
#    taught this very probe to carry Decodo's own sentence beside its status code,
#    because `decodo=http-403` covers a disabled account, a lapsed plan and a blocked
#    address, and only some of those ever clear. It parsed, it was on disk, a live
#    probe prints `decodo=http-403(user is disabled please contact support)` — and the
#    chain log still read the bare code three days later, because the gate it was
#    written for was holding and the reload sits above it. A fix that describes an
#    outage cannot deploy during that outage. That is the 2026-07-13 shape the reload
#    exists to prevent, in the one place it could not reach.
#
# 2. The entry line is said ONCE and then nothing, so a gate's log is identical whether
#    the loop is probing every 30 minutes or the process has wedged mid-wait. The chain
#    entered this gate at 2026-12-16T22:23:36Z and wrote nothing for the next 58 hours.
#    `chain_silent_hours` exists to answer "is this process still writing at all" and
#    documents itself as the rarer, realer question beside `chain_blocked_hours` — but
#    for a blocked chain the two are the same number by construction, so it cannot
#    answer anything. `chain_unit_state` covers the unit being dead; it cannot see a
#    live process stuck in a loop that stopped turning.
#
# So each gate now re-states itself every 6 hours with the probe's CURRENT answer. The
# heartbeat deliberately repeats the gate's own entry wording, because every reader
# downstream matches on that phrase (debrief-data.ts CHAIN_STATES, the hourly check-in):
# an unbroken run of one state keeps its start time, so `chain_blocked_hours` still
# sizes the outage from when it began, while `chain_gate_reason` becomes today's probe
# instead of the one taken when the gate closed, and silence becomes evidence again.
# Six hours, not thirty minutes: the real content of this log on a quiet day is three
# lines, and 48 of them a day saying "still waiting" is how a log stops being read.
#
# THE AGE IN THAT HEARTBEAT HAS TO OUTLIVE A RESTART (2026-12-20). The counter it was
# first written with was a local `probes`, so it started again from zero every time the
# process did — and the comment above said a restart does not reset the outage's clock,
# which is true of `chain_blocked_hours` (read off an unbroken run of one state in the
# log) and was false of the only number a person actually reads. The transcripts gate
# took hold at 2026-12-16T22:23:36Z; the chain restarted into the same gate at
# 2026-12-19T08:26:39Z; at 2026-12-20T02:29:08Z the log said "still waiting after 18h"
# about an outage then 76 hours old, and the same snapshot published `chain_gate_reason`
# saying 18h beside `chain_blocked_hours: 81.6`. Understating a four-day outage by four
# fifths is the shape that gets a wedged lane left alone, and the chain re-execs itself
# on every edit, so under the old counter a gate held through a few of this agent's own
# commits could never report its true age at all.
#
# So the entry time is written to a stamp file beside the halt flag, keyed by the gate,
# and the wait loop rewrites it every probe. The age is wall-clock since that stamp:
#
#   - A restart (systemd or a self-reload) re-enters the same gate within seconds, finds
#     a stamp refreshed a moment ago, and keeps counting from the real start.
#   - A stamp whose mtime is older than 3 probe intervals cannot have come from a loop
#     that is still turning, so it is a leftover from a gate that cleared while the
#     process was gone. Start fresh rather than publish an invented age. Same answer if
#     the file is missing or holds anything but digits: an unreadable stamp means "this
#     gate started now", which understates and never invents.
#   - Clearing the gate removes the stamp, so the next hold starts from zero.
#
# The heartbeat's cadence is anchored to that same stamp for the same reason the age is:
# counting probes, or counting from this process's own start, would restart the 6-hour
# clock on every restart, and a chain re-exec'ing often enough would then never reach a
# heartbeat at all. Anchored, the beats land at 6h, 12h, 18h after the gate really
# closed, and a restart at 7h in waits until 12h for the next one. The entry line is left
# byte-identical, because every downstream reader matches on its wording.
#
# AND THAT AGE HAS TO OUTLIVE A CLEARING TOO (2026-12-28). The stamp above is
# removed the moment the probe answers, which is right for the block it measures and
# wrong for the fault. A gate that opens for an hour and shuts again on the same
# refusal starts the clock over, so on 2026-12-27 Supadata answered 200 once at
# 00:34:52Z, the chain poured the whole waiting cohort through the gap (130 launched,
# 116 done in 107 minutes, the probe working exactly as built), the gate re-closed on
# the identical wording at 02:22:27Z — and this heartbeat has said "still waiting
# after 6h", then 12h, 18h, 24h ever since, about a disabled Decodo account that has
# refused since 2026-12-16T22:23:36Z. Twenty-four hours published for a 273-hour
# outage, understating it by nine tenths.
#
# The 12-27 fix taught the snapshot and the hourly check-in to carry the standing
# span (`chain_gate_standing_hours`, computed by walking this log). It did not reach
# the log itself, and the log is what a person tails and what the repo's own rule
# sends every agent to first: "read the lane's own state before believing any number
# written down about it". So the understated number is now the only one left, in the
# one place that outranks the others.
#
# A SECOND STAMP, which deliberately survives the clearing: three integers, the time
# the refusal first closed this gate, the time the gate last opened, and how many
# times it has opened inside that span. On re-entry:
#
#   - cleared-at of 0 is this same unbroken hold seen again after a restart, so the
#     span and the count carry over untouched (the mtime rule below still discards a
#     stamp from a hold that ended while the process was gone).
#   - a clearing inside GATE_RECLOSE_HOURS is one outage letting a batch through:
#     adopt its start and count one more opening.
#   - a gate that stayed open longer than that is a NEW fault with its own clock.
#
# 24 hours, matching debrief-data.ts GATE_RECLOSE_HOURS exactly, so the log and the
# snapshot can never disagree about which blocks are one fault. The clause is printed
# only once a clearing has really happened, so an ordinary unbroken gate logs the
# byte-identical line it always has. The ENTRY line is left alone either way: every
# reader downstream matches on its wording.
#
#   $1  the probe to re-run, which must set $2 to its own newest answer
#   $2  the name of that state variable
#   $3  a printf format for the log line, taking that answer as its one %s
GATE_RECLOSE_HOURS=24
gate_hold() {
  local probe="$1" statevar="$2" fmt="$3"
  local stamp="$DIR/.gate-since-$statevar"
  local standing="$DIR/.gate-standing-$statevar"
  local now since mtime beats
  local stand_since=0 stand_cleared=0 stand_count=0 stand_mtime=0 stand_note=''
  now="$(date +%s)"
  since="$(cat "$stamp" 2>/dev/null || echo 0)"
  mtime="$(stat -c %Y "$stamp" 2>/dev/null || echo 0)"
  case "$since" in ''|*[!0-9]*) since=0 ;; esac
  case "$mtime" in ''|*[!0-9]*) mtime=0 ;; esac
  # 5400 = three 30-minute probes. Wide enough that an ordinary restart keeps the
  # clock, narrow enough that a stamp left behind by a cleared gate is discarded.
  if [ "$since" -le 0 ] || [ "$since" -gt "$now" ] || [ "$(( now - mtime ))" -ge 5400 ]; then
    since="$now"
  fi
  printf '%s\n' "$since" > "$stamp" 2>/dev/null || true

  if [ -r "$standing" ]; then
    read -r stand_since stand_cleared stand_count < "$standing" || true
  fi
  stand_mtime="$(stat -c %Y "$standing" 2>/dev/null || echo 0)"
  case "$stand_since"   in ''|*[!0-9]*) stand_since=0 ;; esac
  case "$stand_cleared" in ''|*[!0-9]*) stand_cleared=0 ;; esac
  case "$stand_count"   in ''|*[!0-9]*) stand_count=0 ;; esac
  case "$stand_mtime"   in ''|*[!0-9]*) stand_mtime=0 ;; esac
  if [ "$stand_since" -le 0 ] || [ "$stand_since" -gt "$now" ]; then
    stand_since="$since"; stand_count=0                   # no stamp, or an unreadable one
  elif [ "$stand_cleared" -le 0 ]; then
    # Still-holding stamp. Same mtime rule as the block stamp above: a loop that was
    # turning refreshed it within three probes, anything older ended unwitnessed.
    if [ "$(( now - stand_mtime ))" -ge 5400 ]; then stand_since="$since"; stand_count=0; fi
  elif [ "$(( now - stand_cleared ))" -lt "$(( GATE_RECLOSE_HOURS * 3600 ))" ]; then
    stand_count=$(( stand_count + 1 ))                    # the same refusal, re-closing
  else
    stand_since="$since"; stand_count=0                   # a new fault, with its own clock
  fi
  printf '%s 0 %s\n' "$stand_since" "$stand_count" > "$standing" 2>/dev/null || true

  beats=$(( (now - since) / 21600 ))
  log "$(printf -- "$fmt" "${!statevar}")"
  while ! "$probe"; do
    [ -f "$HALT" ] && { log "halt flag present — stopping"; exit 0; }
    sleep 1800
    now="$(date +%s)"
    # Rewriting the same numbers refreshes the mtime, which is the proof a restart
    # looks for that this loop was still turning when the process went away.
    printf '%s\n' "$since" > "$stamp" 2>/dev/null || true
    printf '%s 0 %s\n' "$stand_since" "$stand_count" > "$standing" 2>/dev/null || true
    # Before the heartbeat: a reload here is the whole point, and re-exec'ing restarts
    # the main loop, which re-probes and re-enters this same gate within seconds. The
    # readers treat a restart as transparent, and so now does the age above.
    self_reload_if_changed
    if [ "$(( (now - since) / 21600 ))" -gt "$beats" ]; then
      beats=$(( (now - since) / 21600 ))
      stand_note=''
      if [ "$stand_count" -gt 0 ]; then
        stand_note="$(printf ' (%sh standing, the gate has opened and re-closed %s× on the same refusal)' \
          "$(( (now - stand_since) / 3600 ))" "$stand_count")"
      fi
      log "still waiting after $(( (now - since) / 3600 ))h${stand_note} — $(printf -- "$fmt" "${!statevar}")"
    fi
  done
  # The gate really opened: stamp WHEN, and keep the span. A re-close inside
  # GATE_RECLOSE_HOURS reads this and chains to it; a later one starts fresh.
  printf '%s %s %s\n' "$stand_since" "$now" "$stand_count" > "$standing" 2>/dev/null || true
  rm -f "$stamp" 2>/dev/null || true
}

log "chain started (pid $$, batch size ${BACKFILL_BATCH_SIZE:-500})"

# Let any already-running batch finish before taking over.
while pgrep -f "outreach.ts --lead-ids-file" >/dev/null 2>&1; do
  sleep 120
done
log "no batch running — chain taking over"

consec_fail=0
zero_streak=0
OPENROUTER_STATE="unprobed"   # set -u is on; openrouter_ok() assigns it before any read
while true; do
  if [ -f "$HALT" ]; then
    log "halt flag present — stopping"
    exit 0
  fi

  self_reload_if_changed

  # The halt flag lives in $DIR (logs/backfill-2026-07/), not next to this script.
  # A halt.flag sitting beside chain.sh is ignored, and someone stopping the chain
  # would reach for exactly that path. Warn rather than honour it: a tracked
  # scripts/backfill/halt.flag from the 2026-08-12 migration freeze is still on
  # disk, and treating that as live would halt enrichment the moment this deploys.
  #
  # ONCE A DAY, NOT EVERY PASS (2026-10-05). The loop turns every 30 minutes, so this
  # note was writing 48 lines a cycle into a log whose real content on a quiet day is
  # three lines: one batch launched, one finished, one idle. 48 of 51 lines saying
  # "nothing is halted" is how a log stops being read, and this is the only place an
  # enrichment failure would show up. Keep the warning (the wrong path is still the one
  # somebody would reach for) and keep it discoverable in any day's tail, but stop it
  # drowning the signal. The stamp lives beside the real halt flag so a restart does not
  # reset it, and a missing or unreadable stamp means "warn", never "stay quiet".
  if [ -f "$(dirname "$0")/halt.flag" ]; then
    decoy_stamp="$DIR/.decoy-halt-flag-warned"
    decoy_last="$(cat "$decoy_stamp" 2>/dev/null || echo 0)"
    case "$decoy_last" in ''|*[!0-9]*) decoy_last=0 ;; esac
    if [ "$(( $(date +%s) - decoy_last ))" -ge 86400 ]; then
      log "note: $(dirname "$0")/halt.flag exists and is NOT the halt flag — the chain reads $HALT. Nothing is halted. (said once a day)"
      date +%s >"$decoy_stamp" 2>/dev/null || true
    fi
  fi

  # Orphan sweep (2026-08-08): a killed batch strands npm-exec'd enrichment
  # children (run-channel/export-run). They hang at ~1 GB RSS each and starved
  # the box before the 08-08 batch. Only kill TRUE orphans — ppid 1 (reparented
  # to init) — so a live d100/deep-research run or manual tick, whose processes
  # keep a real parent, is never touched. A hung node whose npm wrapper dies
  # first reparents to init and gets caught on the next pass of this loop.
  for pat in "scripts/run-channel[.]ts" "scripts/export-run[.]ts"; do
    for p in $(pgrep -f "$pat"); do
      ppid=$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')
      if [ "$ppid" = "1" ]; then
        kill "$p" 2>/dev/null && log "orphan sweep: killed stray enrichment pid $p"
      fi
    done
  done

  if ! transcripts_ok; then
    gate_hold transcripts_ok TRANSCRIPT_STATE \
      "transcripts unavailable (%s) — waiting (probe every 30m, re-stated every 6h until it clears)"
    log "transcripts back ($TRANSCRIPT_STATE) — resuming batches"
    # Clearing a gate ends the idle silence too (2026-11-27). The idle line is
    # said once and then suppressed by `idle_logged` until a batch actually
    # runs, and `idle_logged` is only reset where count>0 — so a gate that
    # opens onto an empty pool logs "resuming batches" and then NOTHING, and
    # the newest line in the log is a transition rather than a resting state.
    # That is what this log said for the whole 2026-11-26 cycle: the gate
    # cleared at 19:37:08Z, the pool held no inflow (pool=6, excluded=5), and
    # 12.4 hours of silence followed a line promising batches. The debrief
    # reads its chain state off the newest line, so it published
    # `gate_cleared_transcripts` with `chain_silent_hours: 12.4` where the
    # honest answer was `idling_no_inflow` — the benign shape a 99.8% bundled
    # shelf produces. Resetting the latch here costs one line a gate and makes
    # the chain re-state where it really is. Same reason after the other two.
    idle_logged=0
  fi

  # Fail-open is the right rule for ENTERING the wait and the wrong rule for
  # LEAVING it (2026-09-16). On 09-15 the gate held correctly from 08:07Z on a
  # definite `DRY -0.19`, then at 13:07Z the probe itself errored, `openrouter_ok`
  # returned OK because an unfinished probe proves nothing, and the chain launched
  # a 500-lead batch into an account that was still empty — 499 leads paid for
  # their YouTube harvest and their Decodo transcripts and died at stage 4 on the
  # same 402. Credits did not actually land until ~14:34Z.
  #
  # The asymmetry is the point. Before the wait we have no evidence, so we run.
  # Inside the wait we hold OpenRouter's own word that the balance is below the
  # floor, and a probe we could not complete is not evidence against it. So only
  # a CONFIRMED `OK <balance>` releases the gate; an unprobeable answer keeps
  # waiting and costs nothing (the leads never leave the pool). `OK nokey` also
  # holds: if the key vanished mid-outage, running the batch cannot help.
  openrouter_confirmed_ok() {
    openrouter_ok || return 1
    case "$OPENROUTER_STATE" in
      "OK "[0-9-]*) return 0 ;;   # a real balance, read from /credits
      *) return 1 ;;              # OK nokey / OK probe-* — unproven, keep waiting
    esac
  }

  if ! openrouter_ok; then
    gate_hold openrouter_confirmed_ok OPENROUTER_STATE \
      "openrouter account out of credits (%s) — waiting (probe every 30m, re-stated every 6h; leads stay in the pool)"
    log "openrouter credits are back (${OPENROUTER_STATE}) — resuming batches"
    idle_logged=0   # see the transcripts gate above
  fi

  # YouTube quota gate (2026-08-10, generalized same day for backend=auto):
  # the batch runs with YOUTUBE_API_BACKEND=auto — direct-key rotation first
  # (pool grew 7 → 39 keys on 08-10), RapidAPI fallback. So only wait when
  # BOTH pools are dead: every direct key exhausted/blocked AND RapidAPI 429.
  # A pure RapidAPI-429 wait would idle the chain while 39 healthy direct
  # keys sit unused (the 08-10 outage shape). Direct probe = 1 unit/key max;
  # rejected 429 RapidAPI calls don't consume quota.
  youtube_quota_ok() {
    local out
    out=$(node -e '
const { existsSync } = require("fs");
const { homedir } = require("os");
const { join } = require("path");
const dotenv = require("/home/casey/repos/quick-youtube-channel-research-v1/node_modules/dotenv");
const shared = [process.env.SHARED_ENV_FILE, join(homedir(),"Claude","env-storage",".env"), join(homedir(),"env-storage",".env")].filter(Boolean).find((p)=>existsSync(p));
if (shared) dotenv.config({ path: shared });
const keys=[]; const seen=new Set();
const add=(v)=>{v=(v||"").trim(); if(v&&!seen.has(v)){seen.add(v);keys.push(v);}};
add(process.env.YOUTUBE_API_KEY);
let gap=0;
for(let i=1;i<=500;i++){const v=process.env[`YOUTUBE_API_KEY_${i}`]; if(v){gap=0;add(v);} else if(++gap>=5) break;}  // 500 = safety bound, not a target; the gap>=5 break ends the scan. Was 60, which silently hid slots 61+ once the bank passed 60 keys (2026-08-19).
(async()=>{
  for(const k of keys){
    try{
      const r=await fetch(`https://www.googleapis.com/youtube/v3/channels?part=id&id=UC_x5XG1OV2P6uZZ5FSM9Ttw&key=${k}`);
      if(r.status===200){console.log("OK direct");return;}
    }catch{}
  }
  const key=(process.env.RAPIDAPI_KEY||"").trim(), host=(process.env.RAPIDAPI_YOUTUBE_HOST||"").trim();
  if(key&&host){
    try{
      const r=await fetch(`https://${host}/channels?part=id&id=UC_x5XG1OV2P6uZZ5FSM9Ttw`,{headers:{"x-rapidapi-key":key,"x-rapidapi-host":host}});
      if(r.status!==429){console.log("OK rapidapi "+r.status);return;}
    }catch{}
  }
  console.log(keys.length===0&&!key?"NOKEYS":"DRAINED");
})();
' 2>/dev/null)
    # Mirrors the two gates above: the probe's own word, so the heartbeat can re-state
    # it. `DRAINED` (every direct key spent) and `unprobeable` (the node probe itself
    # failed) are different outages and the log said neither until 2026-12-19.
    YOUTUBE_QUOTA_STATE="${out:-unprobeable}"
    case "$out" in OK*|NOKEYS) return 0 ;; *) return 1 ;; esac
  }
  YOUTUBE_QUOTA_STATE="unprobed"   # set -u is on; youtube_quota_ok() assigns before any read
  if ! youtube_quota_ok; then
    gate_hold youtube_quota_ok YOUTUBE_QUOTA_STATE \
      "youtube quota exhausted on BOTH pools (direct + rapidapi, %s) — waiting (probe every 30m, re-stated every 6h)"
    log "youtube quota is back — resuming batches"
    idle_logged=0   # see the transcripts gate above
  fi

  # The enrichment-base capacity gate was removed on 2026-08-12. It waited while
  # the old database enrichment base sat above 70% of its 125,000-record cap, reading
  # the fill percentage out of enrichment-db-cleanup.service's journal. The store
  # is Postgres now: there is no cap, the cleanup timer is stopped and disabled,
  # and the journal it read has no new entries — so the gate could only ever find
  # no reading and proceed. It went out with the thing it was protecting against.
  # The mass-failure guard below still backstops a batch that fails wholesale.

  fetch_out=$(cd "$EMAIL" && node "$ORCH/scripts/backfill/next-batch-ids.cjs" 2>&1)
  if [ $? -ne 0 ]; then
    log "id fetch failed, retrying in 10m: $fetch_out"
    sleep 600
    continue
  fi
  count=$(echo "$fetch_out" | sed -n 's/^COUNT=//p')
  file=$(echo "$fetch_out" | sed -n 's/^FILE=//p')
  pool=$(echo "$fetch_out" | sed -n 's/^POOL=//p')
  excluded=$(echo "$fetch_out" | sed -n 's/^EXCLUDED=//p')

  if [ "${count:-0}" -eq 0 ]; then
    # Role-aware empty-pool handling (2026-08-09): on the Mac the claimed list
    # genuinely finishes — exit DONE. On the VPS an empty pool just means "no
    # new approved_hold inflow right now" — idle and re-poll, else the chain
    # exits and relaunchers thrash it forever.
    if [ "${BACKFILL_CLAIM_ROLE:-vps}" = "mac" ]; then
      log "pool drained (pool=$pool, permanently excluded=$excluded) — DONE"
      touch "$DIR/chain-done.flag"
      exit 0
    fi
    if [ "${idle_logged:-0}" != "1" ]; then
      log "no pending inflow — idling (re-poll every 30m, silent until work arrives)"
      idle_logged=1
    fi
    sleep 1800
    continue
  fi
  idle_logged=0

  runlog=$DIR/$(basename "$file" -ids.txt)-run.log
  log "launching batch: count=$count pool=$pool excluded=$excluded file=$file"
  # Backend switched rapidapi → auto 2026-08-10 (Casey): RapidAPI is 429-dead
  # and the direct pool grew 7 → 39 keys. auto = direct rotation first, RapidAPI
  # fallback when the pool drains.
  (cd "$EMAIL" && YOUTUBE_API_BACKEND=auto npm run outreach -- \
    --lead-ids-file "$file" --stop-after enrich --concurrency "${BACKFILL_CONCURRENCY:-8}") \
    >"$runlog" 2>&1
  rc=$?
  # `grep -c` prints "0" AND exits 1 on zero matches — the old `|| echo 0`
  # fallback then ran too, appending a second "0" on its own line ("0\n0"),
  # which broke the `-gt` comparisons below with "integer expected" (found
  # 2026-08-09 via journalctl -u backfill-chain). This script has no `set -e`,
  # so grep's exit code was never fatal — just drop the `||` and default via
  # `${var:-0}` instead of adding a second producer of the value.
  done_n=$(grep -c "enrich run done" "$runlog" 2>/dev/null)
  failed_n=$(grep -c "\] FAILED:" "$runlog" 2>/dev/null)
  done_n=${done_n:-0}
  failed_n=${failed_n:-0}
  log "batch finished: exit=$rc done=$done_n failed=$failed_n log=$runlog"

  # Mass-failure guard (2026-08-09): a batch where failures dominate is an
  # infrastructure outage (full base, dead transcript quota, stripped env),
  # never 250+ individually-bad leads. Refund the attempt (rename the ids
  # file out of the *-ids.txt attempt-count glob) and cool down before the
  # next batch instead of burning the pool's retry budget at full speed.
  if [ "$failed_n" -gt 100 ] && [ "$failed_n" -gt "$done_n" ]; then
    mv "$file" "${file%.txt}.infra" 2>/dev/null
    log "MASS FAILURE ($failed_n failed vs $done_n done) — infra outage assumed: attempts refunded, cooling down 1h"
    sleep 3600
    continue
  fi

  # Zero-progress guard (2026-09-02): the mass-failure guard above is written in
  # absolute leads and only fires above 100, so it is blind to the shape this
  # chain actually fails in. The VPS side works INFLOW — batches of 2 to 55 — so
  # a total outage produces batches of 24 that fail 24 and the guard never sees
  # them. On 2026-09-01/02 that let a dead ENRICHMENT_REPO_PATH run 28 zero-work
  # batches back-to-back (58% of the cycle's batches, 290 lead-attempts burned in
  # bursts of ~30 seconds), and because each launched ids file counts as an
  # attempt and MAX_ATTEMPTS is 3, leads were PERMANENTLY excluded from the pool
  # for an outage that had nothing to do with them (excluded went 67 -> 105).
  # Every batch exited 0, so the hard-wall guard never saw it either.
  #
  # done=0 with two or more failures is an infrastructure statement, not a lead
  # statement: this pool is ordered best-first out of leads that already passed
  # find and verify, so "every single one failed" is never about the leads. Both
  # failure texts in that cycle confirm it (`ENRICHMENT_REPO_PATH is not set`,
  # `Enrichment exited with code 1`). Refund the attempts and back off, escalating
  # 10m per consecutive trip to a 1h ceiling. Self-clearing: one batch that
  # completes any work at all resets the streak, so the fix needs no intervention
  # when the cause is repaired (on 09-02 that was 04:32Z).
  #
  # Batches of one are exempt so a single genuinely-broken lead still ages out of
  # the pool normally, and the refund stops after BACKFILL_ZERO_REFUND_MAX
  # consecutive trips so a small pool of poison leads cannot refund itself into
  # an immortal loop -- past that point the cooldown continues but attempts count.
  if [ "$done_n" -eq 0 ] && [ "$failed_n" -ge 2 ]; then
    zero_streak=$((zero_streak + 1))
    if [ "$zero_streak" -le "${BACKFILL_ZERO_REFUND_MAX:-6}" ]; then
      mv "$file" "${file%.txt}.infra" 2>/dev/null
      refund_note="attempts refunded"
    else
      refund_note="attempts NOT refunded (streak past ${BACKFILL_ZERO_REFUND_MAX:-6}; leads may be genuinely broken)"
    fi
    backoff=$((zero_streak * 600))
    [ "$backoff" -gt 3600 ] && backoff=3600
    log "ZERO PROGRESS ($failed_n failed, 0 done, streak $zero_streak) — infra outage assumed: $refund_note, cooling down ${backoff}s"
    sleep "$backoff"
    continue
  fi
  zero_streak=0

  # Per-lead transient refund (2026-10-02). The two guards above are whole-batch:
  # they fire when a batch obviously died of infrastructure, and a batch that
  # enriched 92 leads and failed 12 is not that batch. But on 2026-10-01 TEN of
  # those 12 failed on `503 backendError` from YouTube's videos endpoint — Google
  # briefly unavailable, nothing about the channel — and each silently paid one of
  # its three attempts. Three such minutes across a lead's life and a good lead is
  # excluded from enrichment forever, with nothing in the log saying why.
  #
  # So refund per lead rather than per batch: drop the transiently-failed ids from
  # this batch's ids file, which is what next-batch-ids.cjs counts attempts from.
  # Narrow by design — an unrecognised failure still pays, so a lead that is
  # genuinely broken still ages out — and capped per lead, so nothing can refund
  # itself into an immortal loop. See refund-transient-attempts.cjs.
  if [ "$failed_n" -gt 0 ] && [ -f "$file" ]; then
    refund_out=$(node "$ORCH/scripts/backfill/refund-transient-attempts.cjs" "$runlog" "$file" 2>&1)
    case "$refund_out" in
      REFUND=0*) : ;;   # nothing transient: silent, this is the common case
      *) log "transient attempt refund: $refund_out" ;;
    esac
  fi

  if [ "$rc" -ne 0 ]; then
    consec_fail=$((consec_fail + 1))
    if [ "$consec_fail" -ge 2 ]; then
      log "HARD WALL: two consecutive nonzero batch exits — stopping"
      touch "$DIR/hard-wall.flag"
      exit 1
    fi
    sleep 600
  else
    consec_fail=0
  fi
done
