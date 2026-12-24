#!/usr/bin/env bash
# Supervisor for a Puku Editor session working on this project.
# Every INTERVAL seconds: measure idleness, run tests, commit+push, write STATUS.md,
# and (only if NUDGE=1) type the next queued prompt into Puku's chat when it has been idle.
#
# Usage: NUDGE=0 INTERVAL=30 ops/watchdog.sh      (report-only)
#        NUDGE=1 ops/watchdog.sh                  (will type into the Puku window)
# Stop:  touch ops/state/STOP      or      kill $(cat ops/state/watchdog.pid)

set -u
PROJECT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ERRORS="${ERRORS_DIR:-/home/punisher/testing/Poridhi/Errors}"
STATE="$PROJECT/ops/state"
QUEUE="$PROJECT/prompts/queue.md"
INTERVAL="${INTERVAL:-600}"            # seconds between checks
IDLE_AFTER="${IDLE_AFTER:-480}"        # seconds without activity before Puku counts as idle
NUDGE_GAP="${NUDGE_GAP:-600}"          # minimum seconds between two nudges
NUDGE="${NUDGE:-0}"
HEARTBEAT="${HEARTBEAT:-1800}"         # force a STATUS.md push at least this often
PUKU_STATE_DB="$HOME/.config/Puku/puku-chat-progress.sqlite"

mkdir -p "$STATE"
echo $$ > "$STATE/watchdog.pid"
LOG="$STATE/watchdog.log"
log() { echo "$(date '+%F %T') $*" | tee -a "$LOG" >&2; }

last_activity() {  # newest mtime (epoch) of project files or Puku's state db
  local a b
  a=$(find "$PROJECT" -path "$PROJECT/.git" -prune -o -path "$STATE" -prune -o -path '*/node_modules' -prune \
        -o -name STATUS.md -prune -o -type f -printf '%T@\n' 2>/dev/null | sort -n | tail -1 | cut -d. -f1)
  b=$(stat -c %Y "$PUKU_STATE_DB" 2>/dev/null || echo 0)
  echo $(( ${a:-0} > b ? ${a:-0} : b ))
}

puku_busy() {  # the send button turns into a bright stop button while the agent works
  local wid="$1" w h px r
  eval "$(xdotool getwindowgeometry --shell "$wid")"; w=$WIDTH; h=$HEIGHT
  px=$(import -window "$wid" -crop 1x1+$(( w * 792 / 1000 ))+$(( h * 927 / 1000 )) txt:- 2>/dev/null | grep -o '#[0-9A-Fa-f]\{6\}' | head -1)
  [ -n "$px" ] || return 1
  r=$(( 16#${px:1:2} ))
  [ "$r" -gt 200 ]
}

puku_window() {  # id of the visible Puku window whose title mentions this project folder
  local id
  for id in $(xdotool search --onlyvisible --name "Puku" 2>/dev/null); do
    if xdotool getwindowname "$id" 2>/dev/null | grep -qi "^project - Puku Editor"; then echo "$id"; return 0; fi
  done
  return 1
}

run_tests() {
  if [ -f "$PROJECT/engine/package.json" ] && [ -d "$PROJECT/engine/node_modules" ]; then
    if (cd "$PROJECT/engine" && timeout 180 npm test --silent >"$STATE/test.out" 2>&1); then echo "PASS"; else echo "FAIL"; fi
  else
    echo "n/a"
  fi
}

commit_push() {  # $1 = repo dir, $2 = message
  local dir="$1" msg="$2"
  cd "$dir" || return 1
  if [ -n "$(git status --porcelain -- . ':!STATUS.md' ':!docs/activity.json')" ]; then
    git add -A && git commit -q -m "$msg" && timeout 90 git push -q origin main 2>>"$LOG" \
      && log "pushed $(basename "$dir"): $msg" || log "PUSH FAILED for $(basename "$dir")"
    return 0
  fi
  return 1
}

next_prompt() {  # prints prompt number $1 (1-based) from queue; prompts are separated by lines of '---'
  awk -v n="$1" 'BEGIN{RS="\n---\n"; ORS=""} NR==n {gsub(/^[ \n]+|[ \n]+$/,""); print}' "$QUEUE"
}

do_nudge() {
  local idx text wid active
  idx=$(( $(cat "$STATE/next_index" 2>/dev/null || echo 0) + 1 ))
  text="$(next_prompt "$idx")"
  [ -z "$text" ] && { log "queue empty at index $idx"; return 1; }
  wid="$(puku_window)" || { log "nudge skipped: no Puku window with 'project' in title"; return 1; }
  xdotool windowactivate --sync "$wid" 2>/dev/null; sleep 1
  active="$(xdotool getactivewindow 2>/dev/null)"
  [ "$active" = "$wid" ] || { log "nudge skipped: Puku window not active (active=$active wanted=$wid)"; return 1; }
  # Puku's agent UI has no reliable hotkey, so click by window-relative position (per-mille of size).
  eval "$(xdotool getwindowgeometry --shell "$wid")"   # sets WIDTH and HEIGHT
  click() { xdotool mousemove --window "$wid" $(( WIDTH * $1 / 1000 )) $(( HEIGHT * $2 / 1000 )) click 1; }
  if [ "$idx" -eq 1 ]; then
    click 49 85; sleep 2        # "New Chat" button, then the centred composer
    click 613 484; sleep 1
  else
    click 523 927; sleep 1      # "Send follow-up" box at the bottom of the open chat
  fi
  active="$(xdotool getactivewindow 2>/dev/null)"
  [ "$active" = "$wid" ] || { log "nudge aborted: focus changed after click"; return 1; }
  xdotool type --clearmodifiers --delay 15 -- "$text"; sleep 0.5
  xdotool key --clearmodifiers Return
  echo "$idx" > "$STATE/next_index"; date +%s > "$STATE/last_nudge"
  log "NUDGED prompt #$idx: ${text:0:70}..."
  return 0
}

publish_feeds() {  # static JSON the GitHub Pages dashboard reads (no API rate limits)
  (cd "$PROJECT" && git log -10 --format='%H%x09%h%x09%cI%x09%s' | python3 -I -c '
import sys, json
rows = [l.rstrip("\n").split("\t", 3) for l in sys.stdin if l.strip()]
json.dump([{"sha": r[1], "url": "https://github.com/Punih3r7/raft/commit/" + r[0], "date": r[2], "msg": r[3]} for r in rows], open("docs/activity.json", "w"))
')
  (cd "$ERRORS" && ls findings 2>/dev/null | grep '\.md$' | python3 -I -c '
import sys, json
names = sorted(l.strip() for l in sys.stdin if l.strip())
json.dump([{"name": n, "url": "https://github.com/Punih3r7/puku-errors/blob/main/findings/" + n} for n in names], open("findings.json", "w"))
')
}

last_heartbeat=0
log "watchdog start (NUDGE=$NUDGE INTERVAL=$INTERVAL IDLE_AFTER=$IDLE_AFTER)"
while [ ! -e "$STATE/STOP" ]; do
  now=$(date +%s)
  act=$(last_activity); idle=$(( now - act ))
  puku="down"; wid=""; wid="$(puku_window 2>/dev/null)" && puku="up"
  busy="no"; if [ "$puku" = "up" ] && puku_busy "$wid"; then busy="yes"; idle=0; fi
  tests=$(run_tests)
  qdone=$(cat "$STATE/next_index" 2>/dev/null || echo 0)
  qtotal=$(awk 'BEGIN{RS="\n---\n"} END{print NR}' "$QUEUE" 2>/dev/null || echo 0)

  changed=0
  commit_push "$PROJECT" "auto: progress snapshot ($tests)" && changed=1
  commit_push "$ERRORS" "auto: findings update" && changed=1

  if [ "$NUDGE" = "1" ] && [ "$puku" = "up" ] && [ "$idle" -ge "$IDLE_AFTER" ]; then
    gap=$(( now - $(cat "$STATE/last_nudge" 2>/dev/null || echo 0) ))
    if [ "$gap" -ge "$NUDGE_GAP" ] && [ "$qdone" -lt "$qtotal" ]; then
      if ! do_nudge; then
        printf -- '- %s nudge failed (idle %ss)\n' "$(date '+%F %T')" "$idle" >> "$ERRORS/watchdog-events.md"
      fi
    fi
  fi

  if [ "$changed" = 1 ] || [ $(( now - last_heartbeat )) -ge "$HEARTBEAT" ]; then
    publish_feeds
    cat > "$PROJECT/STATUS.md" <<EOF
# Status

- Updated: $(date '+%F %T %z')
- Puku window: $puku
- Puku working now: $busy
- Idle for: ${idle}s (idle threshold ${IDLE_AFTER}s)
- Engine tests: $tests
- Prompt queue: $qdone of $qtotal sent
- Nudging: $([ "$NUDGE" = 1 ] && echo on || echo "off (report-only)")
- Last commits:
$(cd "$PROJECT" && git log --oneline -5 | sed 's/^/  - /')
EOF
    commit_push "$PROJECT" "auto: status" >/dev/null 2>&1 || { cd "$PROJECT" && git add STATUS.md docs/activity.json && git commit -q -m "auto: status" 2>/dev/null && timeout 90 git push -q origin main 2>>"$LOG"; }
    last_heartbeat=$now
  fi
  log "tick: puku=$puku busy=$busy idle=${idle}s tests=$tests queue=$qdone/$qtotal"
  sleep "$INTERVAL"
done
log "watchdog stopped"
rm -f "$STATE/STOP" "$STATE/watchdog.pid"
