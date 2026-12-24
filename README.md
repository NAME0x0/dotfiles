<div align="center">

# dotfiles

**A tiling Windows 11 desktop.** komorebi manages the windows, YASB draws the bar,
Rainmeter fills the desktop, Windhawk patches the shell.

One command installs it. A wizard sizes it to your screen. It survives an Explorer crash.

It also sets up the AI coding agents: Claude Code mods, the LIQUID terminal, agent rules and skills
for Claude Code and Codex.

<img src="docs/assets/showcase.svg" width="100%" alt="Animated tour: window tiling and focus movement, the one-command installer, autostart recovering from an Explorer crash, and the full stack." />

![Windows 11](https://img.shields.io/badge/Windows-11-0078D4?style=flat-square&logo=windows11&logoColor=white)
![PowerShell](https://img.shields.io/badge/PowerShell-5.1%2B-5391FE?style=flat-square&logo=powershell&logoColor=white)
![winget](https://img.shields.io/badge/installs%20via-winget-2EA043?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)

</div>

---

## Screenshots

**The desktop.** Rainmeter doing the heavy lifting — clock, calendar, system graphs, folder
launcher, quick launch, reminders, weather — with the YASB bar pinned across the top.

<img src="docs/assets/desktop.png" width="100%" alt="Full desktop: YASB bar across the top, a cmd.exe-styled info panel on the left, central system readouts, calendar and CPU/GPU/RAM graphs on the right, quick launch and reminders below." />

**Tiled.** komorebi in `bsp`, three terminals — winfetch, btm, and a tree of this repo. Day to day
the workspaces run `scrolling` with one column, PaperWM-style, so windows sit in a horizontal
scroll and <kbd>Alt</kbd>+<kbd>Wheel</kbd> moves through them.

<img src="docs/assets/tiling.png" width="100%" alt="Three terminal windows tiled by komorebi in bsp layout: winfetch system info, btm resource monitor, and a directory tree of the repo config folder." />

---

## Quick setup

```powershell
irm https://raw.githubusercontent.com/NAME0x0/dotfiles/main/install.ps1 | iex
```

That one command asks where to put the repo, then:

| Step | What happens |
|:--:|---|
| 1 | Installs 10 packages with `winget` |
| 2 | Deploys every config to the path its app expects, plus the agent rules and skills |
| 3 | Resolves `__USERPROFILE__` placeholders for your account |
| 4 | Imports 11 Windhawk mods and their settings |
| 5 | Registers the crash-resilient autostart task |
| 6 | Runs the wizard: gaps, borders, accent, bar height, font, Rainmeter positions |

Prefer to read the code first? Reasonable:

```powershell
git clone https://github.com/NAME0x0/dotfiles.git "$env:USERPROFILE\dotfiles"
cd "$env:USERPROFILE\dotfiles"
.\install.ps1
```

**Nothing is destroyed.** Every file it replaces is renamed `<name>.bak-<timestamp>` first.
Re-running is safe — the installer and the launcher are both idempotent.

<details>
<summary><b>Installer flags</b></summary>

<br>

| Flag | Effect |
|---|---|
| `-InstallRoot <path>` | Where to keep the repo |
| `-Components komorebi,yasb,…` | Install a subset. Valid: `komorebi` `yasb` `autohotkey` `rainmeter` `windhawk` `terminal` `powershell` `flowlauncher` `autostart` `claude` `liquid` `agents` `skills` `upstream`. All but `upstream` are the default. |
| `-SkipPackages` | Deploy configs without touching winget |
| `-SkipWizard` | Don't run the wizard afterwards |
| `-NonInteractive` | Take every default, never prompt |

```powershell
# window manager only, configs without reinstalling anything
.\install.ps1 -Components komorebi -SkipPackages

# re-tune sizing later, on its own
.\setup-wizard.ps1
```

</details>

---

## The bar

<img src="docs/assets/bar.png" width="100%" alt="The YASB status bar: workspace indicators, pinned app launchers, clock, wifi, volume, battery and power menu." />

YASB, 40px, `JetBrainsMono NF`, adaptive style. Workspace pills on the left track komorebi live over a named pipe.
Labels sit in `"QUOTATION MARKS"` — Off-White × Space Grey × LIQUID red, one accent (`#D71921`)
carried across every surface, the komorebi border and the terminal included.

Left to right:

| Widget | What it does |
|---|---|
| Workspaces + layout | komorebi pills, plus the active layout: click for a layout menu, middle-click for monocle |
| Launchers | Terminal, Neovim, VS Code |
| Cheatsheet | komorebi / Neovim / scroll keybindings, shown instantly by the island resident |
| Window switcher | Also on <kbd>Alt</kbd> <kbd>E</kbd>; arrows + Enter, Delete closes the window |
| Island (center) | Clock pill that expands into a panel: weather, system graphs, now playing, active task, pomodoro, and real DND / focus / theater / scroll-focus toggles. An audio visualizer joins it while sound plays |
| Notes | Quick scratch notes, stored in `%LOCALAPPDATA%\YASB\notes.json` (outside the repo and OneDrive) |
| Claude / Codex usage | Red icon opens the full breakdown; the name label expands on click to the 5-hour window and its reset, and hovering shows both windows, token totals and API status. Needs Claude Code / Codex CLI signed in |
| Wifi, volume, battery | — |
| Control center | DND, mute, mic, snip, theme, volume / mic / brightness sliders, power plan |

The island is one resident PowerShell/WPF process (`island_popup.ps1`) that stays hidden between
clicks; the bar talks to it through `island_toggle.exe`, a tiny launcher compiled from
`island_toggle.cs` at install time. Opening the panel takes about 50 ms, where starting it fresh took 4 s.
The bar's 2-second polls use `island_label.exe`, a console build of the same source. The windowed build
made Windows show the busy pointer on every poll.

---

## The LIQUID terminal

Windows Terminal's Command Prompt profile shows dark water drawn as a grid of dots, behind the text.
A pixel shader draws it. The water stands still at rest and moves only while something works, so an
idle terminal draws no extra frames.

| Part | What it does | Source |
|---|---|---|
| Shader + scheme | A WT fragment puts `liquid.hlsl` and the `LIQUID` colour scheme on the Command Prompt profile. WT's `settings.json` does not change. | `config/claude/mods/liquid/terminal/` |
| Intro | A new interactive cmd tab plays a short show: a red dot grows into a 4D torus, winfetch facts type in, then the picture dissolves into the water. Any key skips it. `set LIQUID_INTRO=off` turns it off. | `config/liquid/intro/` |
| liquid-pulse | One background watcher per login, with no window. It moves the water while a cmd command runs, and while codex, agy or grok works. | `config/claude/mods/liquid/terminal/pulse/` |
| Claude Code | The `liquid` mod moves the water during a Claude Code turn. | `config/claude/mods/liquid/` |
| Agent hooks | The installer adds liquid-pulse hooks for codex (`~/.codex/hooks.json`), agy (`~/.gemini/config/hooks.json`) and grok (`~/.grok/hooks/liquid.json`), and sets grok's terminal theme. Hooks already there stay. | `lib/liquid.mjs` |

```powershell
.\install.ps1 -Components claude,liquid -SkipPackages
```

Then restart Windows Terminal and open Command Prompt.

- **Node.js** runs the mods' build, the intro and the settings edits. The installer gets it with winget. The mods load TypeScript files directly (tested with Node 25).
- **MSVC** compiles liquid-pulse: Visual Studio Build Tools with "Desktop development with C++". Without it, the installer skips liquid-pulse and the rest still works.
- **Codex** asks you to trust new hooks once: run `/hooks` inside codex. **Grok** runs user hooks only in folders that you trust.
- **cmd AutoRun** (`HKCU\Software\Microsoft\Command Processor`) starts the intro. The installer adds one `call` and keeps what is already there. The intro exits at once for `cmd /c` and `cmd /k`, so scripts and tools do not see it.

The design is in the [liquid mod README](config/claude/mods/liquid/README.md) (section "Terminal") and the
[terminal design doc](config/claude/mods/liquid/docs/2026-12-11-liquid-terminal-design.md).

## Claude Code mods

`config/claude/mods/` holds 13 function-hook mods for Claude Code: guards (secrets, CLI habits, config
parsing), producers (usage pacing, dev servers, compactions, screenshots) and two Desktop Code-tab
themes, `liquid` and `olympus`. [Its README](config/claude/mods/README.md) lists each one. The themes
build their public art only.

`.\install.ps1 -Components claude` copies the mods to `~/.claude/mods` and adds them to
`CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json`. It also installs the two-row status line
(`statusline-command.sh`, needs Git Bash and jq). A status line that is already set stays.

## Agent rules and skills

| Part | What | Repo path |
|---|---|---|
| Agent rules | `CLAUDE.md` for Claude Code and `AGENTS.md` for Codex: how to work, how to answer (answer first, risk last, claims labelled verified / inferred / assumed), STE100 writing, workflows and the fast CLI tools to prefer. | `config/agents/` |
| Own skills | 36 skills for Claude Code and 34 Codex versions: audits, scaffolds, CI, Docker, migrations, docs, debugging, `script-mode`, `sfx-generator` and more. | `config/skills/` |
| Third-party | 22 skills, gstack and 3 Claude Code plugins, as a list with sources and licences. Nothing of theirs is copied here. | `config/skills/upstream.json` |

```powershell
.\install.ps1 -Components agents,skills -SkipPackages   # rules + own skills
.\install.ps1 -Components upstream -SkipPackages        # third-party, from each source repo
```

`agents` replaces `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md`; the old files become `.bak-<timestamp>`.
`skills` backs up a changed skill to `~/.claude/skills-backup/` first. `upstream` is not in the default set,
because it runs third-party installers: the [skills CLI](https://github.com/vercel-labs/skills) through
`npx`, gstack's `setup` and `claude plugin install`. It skips what is already installed. The rules name
some of these skills and tools; when one is missing, the agent does the step the plain way.
The [skills README](config/skills/README.md) lists every skill and its source.

---

## Keybindings

Driven by [`config/whkd/whkdrc`](config/whkd/whkdrc). Alt is the modifier throughout — it never
fights Windows' own Win-key bindings.

| Keys | Action |
|---|---|
| <kbd>Alt</kbd> <kbd>H</kbd> <kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd> | Move focus left / down / up / right |
| <kbd>Alt</kbd> <kbd>Shift</kbd> + <kbd>H J K L</kbd> | Move the focused window |
| <kbd>Alt</kbd> <kbd>,</kbd> / <kbd>.</kbd> | Cycle focus previous / next |
| <kbd>Alt</kbd> <kbd>+</kbd> / <kbd>-</kbd> | Resize horizontally |
| <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>+</kbd> / <kbd>-</kbd> | Resize vertically |
| <kbd>Alt</kbd> <kbd>B</kbd> / <kbd>N</kbd> | bsp layout / scrolling layout |
| <kbd>Alt</kbd> + <kbd>Wheel</kbd> | Scroll focus across columns *(AutoHotkey; toggle it from the island's SCROLL button)* |
| <kbd>Alt</kbd> <kbd>E</kbd> | Window switcher *(YASB)* |
| <kbd>Alt</kbd> <kbd>Shift</kbd> + <kbd>Wheel</kbd> | Move window across columns |
| <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>U</kbd> | Toggle hold-to-type German accents (A O U S) |

---

## Autostart that actually starts

This is the part worth stealing even if you want none of the rest.

Windows runs Startup-folder items **one at a time, with a ~30 second timeout each**, in the order
HKLM Run → HKCU Run → Startup folder. If Explorer crashes partway through, the restarted shell
re-runs only `RunOnce`. Everything behind the crash point silently never launches.

That is not hypothetical. On 2026-09-10, update KB5124008 forced a reboot; Explorer crashed
6 minutes into the post-update logon at item 10 of 17 (`ucrtbase.dll`, `0xc0000409`). komorebi,
YASB and the AutoHotkey script were simply never started — for twelve hours, with no error anywhere.
Explorer had crashed four times in the preceding month; the other three happened to land *after*
the queue finished, so nothing broke. It was a coin flip.

So the stack runs from **Task Scheduler**, not the Startup folder:

| Trigger | Delay |
|---|---|
| At logon | 30s |
| Winlogon event 1002 — *the shell crashed and restarted* | 20s |

[`start-desktop.ps1`](config/autostart/start-desktop.ps1) checks each process and starts only what
is missing, so repeated triggers cannot produce duplicates.

**Measured, not estimated.** Killing all four processes and then `explorer.exe`:

```
19:33:27  shell killed        -> Winlogon 1002 logged
19:33:48  task fired          (+21s, matches the PT20S trigger delay)
19:33:55  all four running    komorebi, whkd, yasb, AutoHotkey64
19:33:59  YASB reconnected    to komorebi's named pipe, zero errors
```

**32 seconds, unattended.**

```powershell
# what should be running
Get-Process komorebi,whkd,yasb,AutoHotkey64,Rainmeter

# autostart history
Get-Content "$env:LOCALAPPDATA\komorebi\autostart.log" -Tail 20

# force a run - safe, idempotent
schtasks /run /tn "Desktop WM Autostart"
```

---

## What's in the box

| Component | Role | Project | winget id |
|---|---|---|---|
| **komorebi** | Tiling window manager | [LGUG2Z/komorebi](https://github.com/LGUG2Z/komorebi) · [docs](https://lgug2z.github.io/komorebi/) | `LGUG2Z.komorebi` |
| **whkd** | Hotkey daemon driving komorebi | [LGUG2Z/whkd](https://github.com/LGUG2Z/whkd) | `LGUG2Z.whkd` |
| **YASB** | Status bar | [amnweb/yasb](https://github.com/amnweb/yasb) | `AmN.yasb` |
| **AutoHotkey v2** | Alt+Wheel focus, accent holds, per-app accent switch in Explorer's right-click menu | [autohotkey.com](https://www.autohotkey.com/) | `AutoHotkey.AutoHotkey` |
| **Rainmeter** | Desktop widgets | [rainmeter.net](https://www.rainmeter.net/) | `Rainmeter.Rainmeter` |
| **Windhawk** | Shell and taskbar mods | [windhawk.net](https://windhawk.net/) | `RamenSoftware.Windhawk` |
| **Flow Launcher** | Application launcher | [flowlauncher.com](https://www.flowlauncher.com/) | `Flow-Launcher.Flow-Launcher` |
| **Windows Terminal** | Terminal | [microsoft/terminal](https://github.com/microsoft/terminal) | `Microsoft.WindowsTerminal` |
| **JetBrainsMono NF** | Font for bar and terminal | [nerdfonts.com](https://www.nerdfonts.com/) | `DEVCOM.JetBrainsMonoNerdFont` |
| **Node.js** | Runs the Claude mods' build, the cmd intro, the settings edits and the skills installer | [nodejs.org](https://nodejs.org/) | `OpenJS.NodeJS` |
| **Bun** | Runs gstack's setup (`upstream` only) | [bun.sh](https://bun.sh/) | `Oven-sh.Bun` |

<details>
<summary><b>Where each config lands</b></summary>

<br>

| Repo path | Installed to |
|---|---|
| `config/komorebi/komorebi.json` | `%USERPROFILE%\komorebi.json` |
| `config/whkd/whkdrc` | `%USERPROFILE%\.config\whkdrc` |
| `config/yasb/` | `%USERPROFILE%\.config\yasb\` |
| `config/autohotkey/` | `%USERPROFILE%\.config\komorebi\` |
| `config/claude/mods/` | `%USERPROFILE%\.claude\mods\` |
| `config/claude/statusline-command.sh` | `%USERPROFILE%\.claude\` |
| `config/liquid/intro/` | `%USERPROFILE%\.config\liquid-intro\` |
| `config/agents/CLAUDE.md` | `%USERPROFILE%\.claude\` |
| `config/agents/AGENTS.md` | `%USERPROFILE%\.codex\` |
| `config/skills/claude/` | `%USERPROFILE%\.claude\skills\` |
| `config/skills/codex/` | `%USERPROFILE%\.codex\skills\` |
| `config/autostart/` | `%USERPROFILE%\.config\autostart\` |
| `config/rainmeter/skins/` | `Documents\Rainmeter\Skins\` |
| `config/rainmeter/Rainmeter.ini` | `%APPDATA%\Rainmeter\Rainmeter.ini` |
| `config/windhawk/enabled-mods.json` | `HKLM\SOFTWARE\Windhawk\Engine\Mods\*` |
| `config/terminal/settings.json` | Windows Terminal `LocalState\` |
| `config/powershell/` | `Documents\WindowsPowerShell\` |
| `config/flowlauncher/` | `%APPDATA%\FlowLauncher\Settings\` |

`Documents` is resolved through `GetFolderPath('MyDocuments')`, so OneDrive redirection is handled.

</details>

<details>
<summary><b>Windhawk mods (11 enabled)</b></summary>

<br>

`alt-tab-per-monitor` · `explorer-details-better-file-sizes` · `island-media-controls` ·
`lock-keys-notifier` · `slick-window-arrangement` · `taskbar-dock-animation` ·
`taskbar-show-desktop-button-aero-peek` · `taskbar-tray-system-icon-tweaks` ·
`windows-11-notification-center-styler` · `windows-11-start-menu-styler` ·
`windows-11-taskbar-styler`

Disabled mods are deliberately not included. Windhawk mods aren't on winget — the installer writes
settings for mods you've already added through the Windhawk UI and names any that are missing.
Browse them at [windhawk.net/mods](https://windhawk.net/mods).

This step writes to `HKLM`, so it needs elevation:

```powershell
# from an admin PowerShell
.\install.ps1 -Components windhawk -SkipPackages
```

</details>

---

## Before you push this to your own account

Two things in here are deliberately blank, and a third is deliberately absent.

**Weather API keys.** Both weather skins ship placeholders. Get your own:

| Skin | File (after install) | Placeholder | Key from |
|---|---|---|---|
| Monterey | `…\Skins\Monterey\@Resources\Variables\Weather.inc` | `YOUR_OPENWEATHERMAP_API_KEY` | [openweathermap.org/api](https://openweathermap.org/api) — free tier |
| BigSur | `…\Skins\BigSur\Widgets\Weather\UserVariables.inc` | `YOUR_WEATHERCOM_API_KEY` | the skin's own docs |

`City`, `Latitude` and `Longitude` live in the same files and default to London. Refresh the skin
after editing (right-click → Refresh skin).

**Your username.** Configs are committed with `__USERPROFILE__`, never a literal path.
`Expand-UserPlaceholder` resolves it at install time and doubles backslashes for `.json` and
`.yaml` only — a lone `\U` is an invalid escape that would break the file. If you fork this and
commit a real path, you leak your username *and* break it for everyone else.

**`notes.txt`.** The Rainmeter Notes widget reads `%USERPROFILE%\notes.txt`. The widget ships;
its contents never will. It's in `.gitignore`.

Also not included: Flow Launcher search history, inactive Rainmeter suites, and komorebi's
`applications.json` — that last one is upstream data, fetched fresh by `komorebic fetch-asc`.

---

## Customising

```powershell
.\setup-wizard.ps1
```

Asks for gaps, border width, accent colour, bar height, font size and family, then rescales every
Rainmeter skin position from the `1920x1200` baseline to your display. It edits the **deployed**
configs in your profile, not the repo — so your answers survive `git pull` plus a re-install.

| To change | Edit |
|---|---|
| Keybindings | `%USERPROFILE%\.config\whkdrc` |
| Bar widgets | `%USERPROFILE%\.config\yasb\config.yaml` |
| Bar styling | `%USERPROFILE%\.config\yasb\styles.css` — CSS variables at the top |
| Gaps, borders, animation | `%USERPROFILE%\komorebi.json` |
| Agent rules | `%USERPROFILE%\.claude\CLAUDE.md` and `%USERPROFILE%\.codex\AGENTS.md` — they are the author's working rules, so read them first |
| Third-party skills to install | `config/skills/upstream.json` in the repo, then `.\install.ps1 -Components upstream -SkipPackages` |

```powershell
komorebic check                            # validate config
schtasks /run /tn "Desktop WM Autostart"   # restart what isn't running
```

---

## Troubleshooting

<details>
<summary><b>Workspace pills vanished from the bar</b></summary>

<br>

komorebi is almost certainly fine — YASB is holding a dead pipe handle. `yasbc reload` rebuilds the
listener. whkd is unrelated; it only handles hotkeys and has nothing to do with that widget.

If it happens right after a start, check ordering: komorebi must come up **before** YASB, or YASB's
`komorebic state` query fires before the socket is ready and logs
`Komorebi state query timed out in 0.5 seconds`. The autostart launcher already orders them
correctly.

</details>

<details>
<summary><b>Nothing started after a reboot</b></summary>

<br>

```powershell
Get-Content "$env:LOCALAPPDATA\komorebi\autostart.log" -Tail 20
Get-ScheduledTaskInfo -TaskName "Desktop WM Autostart"
```

Empty log means the task never fired. Did the shell crash?

```powershell
Get-WinEvent -LogName Application -MaxEvents 5 -FilterXPath "*[System[Provider[@Name='Microsoft-Windows-Winlogon'] and (EventID=1002)]]"
```

</details>

<details>
<summary><b>komorebi won't start</b></summary>

<br>

`komorebic check` validates the config and prints where it's looking. komorebi's own log is
`%LOCALAPPDATA%\Temp\komorebi_plaintext.log.<date>` — **timestamps are UTC**, which trips people up
when correlating against Event Viewer.

A UTF-8 BOM on `komorebi.json` will also stop it loading. If you've edited it with a tool that adds
one, strip it.

</details>

<details>
<summary><b>Hotkeys dead</b></summary>

<br>

Confirm `whkd` is running and that `%USERPROFILE%\.config\whkdrc` exists — whkd reads that path and
no other. A stale copy at `.config\whkd\whkdrc` is **not** read, and is a classic time-waster.

</details>

<details>
<summary><b>Windhawk mods did nothing</b></summary>

<br>

Settings only apply to mods already added in the Windhawk UI, the write needs an elevated shell,
and the shell must be restarted afterwards.

</details>

---

## Credits

Rainmeter skins and wallpapers here are third-party work, redistributed for reproducibility.
Authors and licences — read from each skin's own `[Metadata]` block, not assumed — are in
**[ATTRIBUTION.md](ATTRIBUTION.md)**. Part of the BigSur suite is **CC BY-NC-ND**: it ships
unmodified, and modified versions must not be redistributed.

> **komorebi is not free for commercial use.** Running this desktop at work needs a
> [commercial licence](https://lgug2z.com/software/komorebi). Nothing here grants one.

Scripts and configuration in this repo are MIT — see [LICENSE](LICENSE). That covers my work only,
not the bundled skins or the wallpapers, which keep their own terms.

Third-party agent skills and plugins are not bundled: `config/skills/upstream.json` only names them,
and the installer fetches each one from its own repo under its own licence.
