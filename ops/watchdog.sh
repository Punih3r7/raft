#!/usr/bin/env bash
# Supervisor for a Puku Editor session working on this project.
# Every INTERVAL seconds: check connectivity, measure whether Puku is working, run tests,
# commit locally, push when online (backlog is retried), write STATUS.md, relaunch Puku if it
# is gone, and (only if NUDGE=1) type the next queued prompt into Puku's chat once it is idle.
#
# All progress lives in ops/state/ on disk, so after a power cut or reboot it resumes at the
# same queue position. An interrupted prompt is sent again.
#
# Usage: NUDGE=1 ops/watchdog.sh        (types into the Puku window)
#        NUDGE=0 ops/watchdog.sh        (report-only)
# Pause nudging: touch ops/state/PAUSE   Stop: touch ops/state/STOP

set -u
PROJECT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ERRORS="${ERRORS_DIR:-/home/punisher/testing/Poridhi/Errors}"
STATE="$PROJECT/ops/state"
QUEUE="$PROJECT/prompts/queue.md"
INTERVAL="${INTERVAL:-30}"             # seconds between checks
IDLE_AFTER="${IDLE_AFTER:-60}"         # seconds without file activity before Puku counts as idle
NUDGE_GAP="${NUDGE_GAP:-90}"           # minimum seconds between two nudges
NUDGE="${NUDGE:-0}"
HEARTBEAT="${HEARTBEAT:-1800}"         # force a STATUS.md push at least this often
CHECK_URL="${CHECK_URL:-https://github.com}"
PUKU_CMD="${PUKU_CMD:-puku}"
PUKU_PROC_PATTERN="${PUKU_PROC_PATTERN:-^/opt/puku-editor/puku}"
PUKU_STATE_DB="$HOME/.config/Puku/puku-chat-progress.sqlite"

mkdir -p "$STATE"
LOG="$STATE/watchdog.log"
log() { echo "$(date '+%F %T') $*" | tee -a "$LOG" >&2; }

# one instance only (autostart and manual starts must not run twice)
if [ -f "$STATE/watchdog.pid" ] && kill -0 "$(cat "$STATE/watchdog.pid")" 2>/dev/null \
   && grep -q watchdog "/proc/$(cat "$STATE/watchdog.pid")/cmdline" 2>/dev/null; then
  echo "watchdog already running (pid $(cat "$STATE/watchdog.pid"))" >&2; exit 0
fi
echo $$ > "$STATE/watchdog.pid"

online_check() { timeout 8 curl -sI -m 6 -o /dev/null "$CHECK_URL"; }

last_activity() {  # newest mtime (epoch) of project files or Puku's state db
  local a b
  a=$(find "$PROJECT" -path "$PROJECT/.git" -prune -o -path "$STATE" -prune -o -path '*/node_modules' -prune \
        -o -name STATUS.md -prune -o -name activity.json -prune -o -type f -printf '%T@\n' 2>/dev/null | sort -n | tail -1 | cut -d. -f1)
  b=$(stat -c %Y "$PUKU_STATE_DB" 2>/dev/null || echo 0)
  echo $(( ${a:-0} > b ? ${a:-0} : b ))
}

puku_busy() {  # while the agent works the send button becomes a solid white circle (the stop button)
  local wid="$1" w h
  eval "$(xdotool getwindowgeometry --shell "$wid")"; w=$WIDTH; h=$HEIGHT
  # scan one pixel row through the upper part of the button, wherever the layout puts it
  import -depth 8 -window "$wid" -crop "$(( w * 550 / 1000 ))x1+$(( w * 400 / 1000 ))+$(( h * 917 / 1000 ))" txt:- 2>/dev/null \
    | sed -n 's/.*(\([0-9]*\),\([0-9]*\),\([0-9]*\)).*/\1 \2 \3/p' \
    | awk '{ if ($1>=225 && $2>=225 && $3>=225) { run++; if (run>=12) f=1 } else run=0 } END { exit !f }'
}

puku_window() {  # id of the visible Puku window for this project folder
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

try_push() {  # $1 = repo dir; only when online
  [ "$online" = yes ] || return 1
  (cd "$1" && timeout 40 git push -q origin main 2>>"$LOG")
}

push_backlog() {  # push commits that were made while offline
  local dir="$1" ahead
  [ "$online" = yes ] || return 0
  ahead=$(git -C "$dir" rev-list --count '@{u}..HEAD' 2>/dev/null || echo 0)
  if [ "${ahead:-0}" -gt 0 ]; then
    try_push "$dir" && log "pushed backlog of $ahead commit(s) for $(basename "$dir")" || log "backlog push failed for $(basename "$dir")"
  fi
}

commit_push() {  # $1 = repo dir, $2 = message ; returns 0 if a commit was made
  local dir="$1" msg="$2"
  cd "$dir" || return 1
  if [ -n "$(git status --porcelain -- . ':!STATUS.md' ':!docs/activity.json')" ]; then
    git add -A && git commit -q -m "$msg" || return 1
    if try_push "$dir"; then log "pushed $(basename "$dir"): $msg"; else log "committed locally, push deferred ($(basename "$dir"))"; fi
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
  if [ "$idx" -eq 1 ] || [ -e "$STATE/needs_new_chat" ]; then
    click 49 85; sleep 2        # "New Chat" button, then the centred composer
    click 613 484; sleep 1
  else
    click 303 927; sleep 1      # left end of the "Send follow-up" placeholder (same spot with or without the browser pane)
  fi
  active="$(xdotool getactivewindow 2>/dev/null)"
  [ "$active" = "$wid" ] || { log "nudge aborted: focus changed after click"; return 1; }
  xdotool type --clearmodifiers --delay 15 -- "$text"; sleep 0.5
  xdotool key --clearmodifiers Return
  echo "$idx" > "$STATE/next_index"; date +%s > "$STATE/last_nudge"
  rm -f "$STATE/needs_new_chat"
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
online="yes"
offline_ticks=0
log "watchdog start (NUDGE=$NUDGE INTERVAL=$INTERVAL IDLE_AFTER=$IDLE_AFTER queue_pos=$(cat "$STATE/next_index" 2>/dev/null || echo 0))"
while [ ! -e "$STATE/STOP" ]; do
  now=$(date +%s)
  if online_check; then online="yes"; else online="no"; fi

  act=$(last_activity); idle=$(( now - act ))
  puku="down"; wid=""; wid="$(puku_window 2>/dev/null)" && puku="up"

  # Puku gone (crash, reboot): relaunch on this folder; the next nudge opens a fresh chat
  if [ "$puku" = "down" ] && ! pgrep -f "$PUKU_PROC_PATTERN" >/dev/null 2>&1; then
    log "Puku is not running: launching it on $PROJECT"
    [ "$(cat "$STATE/was_busy" 2>/dev/null)" = yes ] && touch "$STATE/resend_prev"
    touch "$STATE/needs_new_chat"
    ( setsid nohup "$PUKU_CMD" "$PROJECT" >/dev/null 2>&1 < /dev/null & )
    sleep 60
    continue
  fi

  busy="no"; if [ "$puku" = "up" ] && puku_busy "$wid"; then busy="yes"; idle=0; fi
  # connection lost while Puku was mid-task: that prompt probably failed, send it again later
  # (needs two offline ticks in a row, so a one-tick network blip does not trigger a re-send)
  if [ "$online" = no ]; then offline_ticks=$(( offline_ticks + 1 )); else offline_ticks=0; fi
  [ "$offline_ticks" -ge 2 ] && [ "$busy" = yes ] && touch "$STATE/resend_prev"
  echo "$busy" > "$STATE/was_busy"

  tests=$(run_tests)
  qdone=$(cat "$STATE/next_index" 2>/dev/null || echo 0)
  qtotal=$(awk 'BEGIN{RS="\n---\n"} END{print NR}' "$QUEUE" 2>/dev/null || echo 0)

  changed=0
  commit_push "$PROJECT" "auto: progress snapshot ($tests)" && changed=1
  commit_push "$ERRORS" "auto: findings update" && changed=1
  push_backlog "$PROJECT"; push_backlog "$ERRORS"

  if [ "$NUDGE" = "1" ] && [ "$online" = yes ] && [ "$puku" = "up" ] && [ ! -e "$STATE/PAUSE" ] && [ "$idle" -ge "$IDLE_AFTER" ]; then
    gap=$(( now - $(cat "$STATE/last_nudge" 2>/dev/null || echo 0) ))
    if [ "$gap" -ge "$NUDGE_GAP" ] && [ "$qdone" -lt "$qtotal" ]; then
      if [ -e "$STATE/resend_prev" ]; then
        [ "$qdone" -ge 1 ] && echo $(( qdone - 1 )) > "$STATE/next_index" && log "re-sending interrupted prompt #$qdone"
        rm -f "$STATE/resend_prev"
      fi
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
- Online: $online
- Puku window: $puku
- Puku working now: $busy
- Idle for: ${idle}s (idle threshold ${IDLE_AFTER}s)
- Engine tests: $tests
- Prompt queue: $qdone of $qtotal sent
- Nudging: $([ "$NUDGE" = 1 ] && echo on || echo "off (report-only)")$([ -e "$STATE/PAUSE" ] && echo " (PAUSED)")
- Last commits:
$(cd "$PROJECT" && git log --oneline -5 | sed 's/^/  - /')
EOF
    commit_push "$PROJECT" "auto: status" >/dev/null 2>&1 || { cd "$PROJECT" && git add STATUS.md docs/activity.json && git commit -q -m "auto: status" 2>/dev/null && try_push "$PROJECT"; }
    last_heartbeat=$now
  fi
  log "tick: online=$online puku=$puku busy=$busy idle=${idle}s tests=$tests queue=$qdone/$qtotal"
  sleep "$INTERVAL"
done
log "watchdog stopped"
rm -f "$STATE/STOP" "$STATE/watchdog.pid"
