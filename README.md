# Clock Enhanced

A minimal clock for [EdgeStation](https://chainlist.github.io/edgestation/docs) with timers built in.

- **Analog or Digital.** One setting switches every size. The analog face is four marks and thin
  hands; the digital face stacks hours over minutes in small and tall sizes.
- **Tap the clock to start a timer.** On the analog face, drag around the dial: the arc runs from
  the minute hand to when the timer ends. On the digital face, use − / + or swipe on the time.
- **Last used.** One tap restarts your last timer. Bigger sizes keep your last three.
- **Quick timers.** Preset buttons, set in the settings as minutes or `Name=minutes`
  (`Tea=12, 5, 10, 25, 60`).
- **Pomodoro.** Focus, break and long break after four rounds, with pause, skip and reset.
- **Several timers at once,** each with pause and remove.
- **Keeps running** while its page is off screen or EdgeStation is closed.
- A chime plays when a timer or a pomodoro phase ends (setting), and the card shows who's done
  with **+1 min** and **Dismiss**.
- Closed Ambient shows the running focus or timer countdown.
- Fits every size from 1x1 to 4x2. Colors follow your EdgeStation theme, or pick Mint.

## Install

In PowerShell:

```powershell
irm https://github.com/ACurry-Git/edgestation-clock-enhanced/releases/latest/download/install.ps1 | iex
```

Then in EdgeStation open Settings → Widgets → Installed → Rescan, and add Clock Enhanced to a page.

## Settings

| Setting | Choices | Default |
| --- | --- | --- |
| Face | Analog, Digital | Analog |
| Colors | Match EdgeStation, Mint | Match EdgeStation |
| Time format | Automatic, 12-hour, 24-hour | Automatic |
| Quick timers | Comma list of minutes or `Name=minutes` | `5, 10, 15, 25, 30, 60` |
| Pomodoro focus / break / long break | 15–50 / 3–15 / 10–30 minutes | 25 / 5 / 15 |
| Sound when a timer ends | On, Off | On |

## Develop

```sh
npm install
npm run build   # dist/main.js
npm run check   # type check
```

Raising `version` in `manifest.json` on `main` publishes a release with `widget.zip`,
`manifest.json` and `install.ps1`.
