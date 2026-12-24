#Requires AutoHotkey v2.0
#SingleInstance Off

; ============================================================================
;  Right-click helper for scroll_focus.ahk.
;
;  Usage:  AutoHotkey64.exe german_toggle.ahk <off|on> "<path to .exe or .lnk>"
;
;  Writes one line per app to german_apps.txt, next to this file:
;      block GTA5.exe     German letters stay dormant for this app
;      allow Notepad.exe  German letters stay active, even if a built-in rule
;                         in scroll_focus.ahk would block the app
;  scroll_focus.ahk notices the file change within about two seconds.
;
;  The Explorer menu entries are added by install_german_menu.ps1.
; ============================================================================

LIST := A_ScriptDir "\german_apps.txt"

if (A_Args.Length < 2)
    ExitApp

mode   := A_Args[1]
target := A_Args[2]

; A shortcut stands for the exe it points at.
if (StrLower(SubStr(target, -4)) = ".lnk") {
    try
        FileGetShortcut target, &target
    catch
        target := ""
}

if (StrLower(SubStr(target, -4)) != ".exe") {
    Say("Not a normal app: no .exe found")
    ExitApp
}

SplitPath target, &exe
if (mode != "off" && mode != "on") {
    Say("Unknown mode: " mode)
    ExitApp
}

; Drop any older line for this exe, then add the new one.
kept := []
if FileExist(LIST) {
    for line in StrSplit(FileRead(LIST, "UTF-8"), "`n", "`r") {
        parts := StrSplit(Trim(line), " ", , 2)
        if (parts.Length = 2 && Trim(parts[2]) = exe)
            continue
        if (Trim(line) != "")
            kept.Push(Trim(line))
    }
}
kept.Push((mode = "off" ? "block " : "allow ") exe)

out := ""
for line in kept
    out .= line "`n"
f := FileOpen(LIST, "w", "UTF-8-RAW")
f.Write(out)
f.Close()

Say("German letters " (mode = "off" ? "OFF" : "ON") " for " exe)

Say(text) {
    ToolTip text
    Sleep 1800
    ToolTip
    ExitApp
}
