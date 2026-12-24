# Recovery after a power or Wi-Fi loss

The supervisor (`ops/watchdog.sh`) keeps all progress in `ops/state/` on disk, so it resumes where it stopped.

| Event | What happens |
|---|---|
| Wi-Fi drops | Commits keep being made locally. Pushes are retried every tick, and the backlog is pushed when the connection returns. Nudging is paused while offline. If Puku was mid-task, that prompt is sent again. |
| Puku closes or crashes | The watchdog relaunches it on this folder and the next prompt opens a fresh chat. |
| Power cut / reboot | After you log in, an autostart entry (`~/.config/autostart/raft-watchdog.desktop`) waits 40 s, starts the watchdog, relaunches Puku, and continues from the saved queue position. The interrupted prompt is sent again. |
| Second start by mistake | Refused, only one watchdog runs. |

## What it cannot do
- Log in for you. After a reboot the machine must reach the desktop (enable auto-login in the display manager if you want that).
- Keep the laptop awake. That needs the sleep and lid settings from earlier (they need `sudo`).
- Restore Puku's model choice: a fresh chat starts on the default model, so check it after a reboot.
- Approve permission prompts or fix a "No active subscription" error.

## Controls
- Pause nudging: `touch ops/state/PAUSE` (delete it to resume)
- Stop: `touch ops/state/STOP`
- Disable autostart: delete `~/.config/autostart/raft-watchdog.desktop`
- Look at the log: `ops/state/watchdog.log`
