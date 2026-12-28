#!/usr/bin/env bash
# Regression tests for 2026-12-28: the chain's own heartbeat sized the CURRENT BLOCK, so a
# gate that opened for 107 minutes on 12-27 and shut again on the same refusal logged
# "still waiting after 6h / 12h / 18h / 24h" about a Decodo account disabled since
# 2026-12-16T22:23:36Z. The 12-27 fix put the standing span in the snapshot and the hourly
# check-in and could not reach the log, which is the source every agent is sent to first.
#
# gate_hold() is bash, so this runs it for real with `date` and `sleep` replaced by
# controllable stand-ins. Run: bash tests/gate-standing-heartbeat.sh
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHAIN="$HERE/../scripts/backfill/chain.sh"

T=$(mktemp -d); DIR="$T"; HALT="$T/nope.flag"; CHAINLOG="$T/chain.log"
NOW=$(command date +%s)
date() { if [ "${1:-}" = "+%s" ]; then echo "$NOW"; else command date -u -d "@$NOW" +%FT%TZ; fi; }
sleep() { NOW=$(( NOW + ${1:-0} )); }
log() { echo "[$(date -u +%FT%TZ)] $*" >>"$CHAINLOG"; }
self_reload_if_changed() { :; }
STATE="DOWN decodo=http-403 supadata=429x2"
FAILS=0
probe() { if [ "$FAILS" -gt 0 ]; then FAILS=$(( FAILS - 1 )); return 1; fi; return 0; }

# GATE_RECLOSE_HOURS + gate_hold, lifted verbatim rather than copied, so an edit to
# chain.sh is tested and not a stale paste of it.
eval "$(awk '/^GATE_RECLOSE_HOURS=/{f=1} f{print} f && /^}$/{exit}' "$CHAIN")"
[ "$(type -t gate_hold)" = function ] || { echo "FAIL could not lift gate_hold out of $CHAIN"; exit 1; }

fail=0
ck() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got [$2] want [$3]"; fail=1; fi; }
hold() { gate_hold probe STATE "transcripts unavailable (%s) — waiting"; }

# 1. A fresh unbroken gate held 7h logs the byte-identical line it always has.
START=$NOW; FAILS=14   # 14 probes x 1800s = 7h
hold
ck "fresh: one heartbeat"      "$(grep -c 'still waiting' "$CHAINLOG")" "1"
ck "fresh: no standing clause" "$(grep -c 'standing' "$CHAINLOG")" "0"
ck "fresh: unchanged wording"  "$(grep -o 'still waiting after 6h — transcripts' "$CHAINLOG")" "still waiting after 6h — transcripts"
ck "fresh: clearing stamped"   "$(cat "$DIR/.gate-standing-STATE")" "$START $NOW 0"
ck "fresh: block stamp gone"   "$([ ! -e "$DIR/.gate-since-STATE" ] && echo y)" "y"

# 2. Re-closing inside 24h is one outage letting a batch through: span and count carry.
: > "$CHAINLOG"; NOW=$(( NOW + 3600 )); FAILS=14
hold
ck "reclose: standing clause" \
  "$(grep -o 'still waiting after 6h ([0-9]*h standing, the gate has opened and re-closed 1× on the same refusal) — transcripts' "$CHAINLOG")" \
  "still waiting after 6h (14h standing, the gate has opened and re-closed 1× on the same refusal) — transcripts"
ck "reclose: span kept"  "$(cut -d' ' -f1 "$DIR/.gate-standing-STATE")" "$START"
ck "reclose: count kept" "$(cut -d' ' -f3 "$DIR/.gate-standing-STATE")" "1"

# 3. A gate that stayed open longer than that is a new fault with its own clock.
: > "$CHAINLOG"; NOW=$(( NOW + 24*3600 + 60 )); OPEN=$NOW; FAILS=14
hold
ck "new fault: no clause" "$(grep -c 'standing' "$CHAINLOG")" "0"
ck "new fault: own clock" "$(cut -d' ' -f1 "$DIR/.gate-standing-STATE")" "$OPEN"
ck "new fault: count 0"   "$(cut -d' ' -f3 "$DIR/.gate-standing-STATE")" "0"

# 4. A restart INSIDE an unbroken hold keeps the span. The heartbeat fires 6h after the
# BLOCK began (2h before this entry), so the standing age is 200h + 4h.
: > "$CHAINLOG"; rm -f "$DIR/.gate-standing-STATE" "$DIR/.gate-since-STATE"
printf '%s 0 2\n' "$(( NOW - 200*3600 ))" > "$DIR/.gate-standing-STATE"
printf '%s\n' "$(( NOW - 7200 ))" > "$DIR/.gate-since-STATE"
touch -d "@$(( NOW - 600 ))" "$DIR/.gate-standing-STATE" "$DIR/.gate-since-STATE"
FAILS=14
hold
ck "restart: span survives" \
  "$(grep -o '([0-9]*h standing, the gate has opened and re-closed 2× on the same refusal)' "$CHAINLOG")" \
  "(204h standing, the gate has opened and re-closed 2× on the same refusal)"

# 5. A hold that ended while the process was gone is discarded, never chained.
: > "$CHAINLOG"; rm -f "$DIR/.gate-standing-STATE" "$DIR/.gate-since-STATE"
printf '%s 0 2\n' "$(( NOW - 300*3600 ))" > "$DIR/.gate-standing-STATE"
touch -d "@$(( NOW - 20000 ))" "$DIR/.gate-standing-STATE"
FAILS=14
hold
ck "leftover: discarded" "$(grep -c 'standing' "$CHAINLOG")" "0"

# 6. An unreadable stamp understates and never invents.
: > "$CHAINLOG"; printf 'garbage\n' > "$DIR/.gate-standing-STATE"; rm -f "$DIR/.gate-since-STATE"
FAILS=14
hold
ck "garbage: no clause" "$(grep -c 'standing' "$CHAINLOG")" "0"

rm -rf "$T"
if [ "$fail" = 0 ]; then echo "ALL PASS"; else echo "FAILURES"; exit 1; fi
