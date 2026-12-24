// liquid-pulse: the LIQUID terminal's water for commands and for agents other than Claude Code. The WT shader reads
// four signal cells in the bottom-right corner (hooks/signal.ts); Claude Code draws them itself. This draws them for
// everything else, while work runs, then lets the water glide to a stop.
//
//   liquid-pulse.exe                 the watcher: one per login, no window, no console. Sleeps until a job event.
//   liquid-pulse.exe worker <pid>    a worker: attaches to the console of cmd.exe <pid> and draws the cells while that
//                                    tab's "working" event is set, glides, lingers 3 s, exits. Started by the watcher.
//   liquid-pulse.exe tab <pid>       tell the watcher about an interactive cmd.exe (the intro does this over the pipe)
//   liquid-pulse.exe on | off        an agent hook: this agent turn started or ended (the tab is the hook's own)
//
// The watcher puts each registered cmd.exe in a Job Object on one completion port, so a process that starts or exits in
// any tab wakes it. A command is a process whose parent is the tab's shell (cmd.exe, or a nested interactive shell),
// not a GUI program, alive 300 ms. While an agent (claude, codex, grok, agy) runs in a tab, its processes are not
// commands: codex, grok and agy say when they work through their hooks; claude draws its own cells.
// The watcher never attaches to a console, so closing a tab never ends it. A worker lives only while its tab works.
#define NOMINMAX
#include <windows.h>
#include <winternl.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <map>
#include <set>
#include <string>
#pragma comment(lib, "ntdll.lib")
#pragma comment(lib, "advapi32.lib")

namespace {

const ULONG_PTR KEY_PIPE = 1;  // a message from the pipe thread; job keys are tab ids from 16 up
const DWORD DEBOUNCE_MS = 300; // a command shorter than this never moves the water
const DWORD TICK_MS = 33;      // a worker's frame: about 30 a second, like the mod's blits
const DWORD LINGER_MS = 3000;  // a worker waits this long at rest for the next command before it exits
const DWORD IDLE_EXIT_MS = 10 * 60 * 1000; // the watcher exits after this long with no tab
const double EASE_MS = 400.0, STEPS_PER_S = 64.0, WATER_RATE = 1.3; // hooks/signal.ts
const int CHECK_A = 0xA, CHECK_B = 0x5, CHECK_C = 0xC, CHECK_D = 0x3;

std::wstring pipeName() {
  wchar_t user[256] = L"user";
  DWORD n = 256;
  GetUserNameW(user, &n);
  return std::wstring(L"\\\\.\\pipe\\liquid-pulse-") + user;
}
std::wstring eventName(DWORD pid) { return L"Local\\liquid-pulse-" + std::to_wstring(pid); }

std::wstring baseName(const std::wstring& path) {
  size_t s = path.find_last_of(L"\\/");
  std::wstring b = s == std::wstring::npos ? path : path.substr(s + 1);
  for (auto& c : b) c = towlower(c);
  return b;
}

std::wstring imageOf(HANDLE p) {
  wchar_t img[MAX_PATH * 2] = L"";
  DWORD len = MAX_PATH * 2;
  return QueryFullProcessImageNameW(p, 0, img, &len) ? std::wstring(img, len) : std::wstring();
}

DWORD parentOf(HANDLE p) {
  PROCESS_BASIC_INFORMATION pbi{};
  ULONG n = 0;
  if (NtQueryInformationProcess(p, ProcessBasicInformation, &pbi, sizeof pbi, &n) != 0) return 0;
  return (DWORD)(ULONG_PTR)pbi.Reserved3; // InheritedFromUniqueProcessId
}

std::wstring commandLineOf(HANDLE p) {
  // ProcessCommandLineInformation (60), Windows 8.1 and later: a UNICODE_STRING followed by its buffer.
  BYTE buf[8192];
  ULONG n = 0;
  if (NtQueryInformationProcess(p, (PROCESSINFOCLASS)60, buf, sizeof buf, &n) != 0) return L"";
  auto* us = (UNICODE_STRING*)buf;
  return std::wstring(us->Buffer, us->Length / sizeof(wchar_t));
}

// True for a GUI program (its PE subsystem is Windows GUI): it outlives no command line and never counts.
bool isGui(const std::wstring& path) {
  static std::map<std::wstring, bool> cache;
  auto it = cache.find(path);
  if (it != cache.end()) return it->second;
  bool gui = false;
  HANDLE f = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (f != INVALID_HANDLE_VALUE) {
    IMAGE_DOS_HEADER dos{};
    DWORD r = 0;
    if (ReadFile(f, &dos, sizeof dos, &r, nullptr) && r == sizeof dos && dos.e_magic == IMAGE_DOS_SIGNATURE) {
      SetFilePointer(f, dos.e_lfanew, nullptr, FILE_BEGIN);
      IMAGE_NT_HEADERS64 nt{};
      if (ReadFile(f, &nt, sizeof nt, &r, nullptr) && r >= offsetof(IMAGE_NT_HEADERS64, OptionalHeader) + 70 && nt.Signature == IMAGE_NT_SIGNATURE) {
        // Subsystem sits at the same offset (68) in the 32- and 64-bit optional headers.
        WORD sub = *(WORD*)((BYTE*)&nt.OptionalHeader + 68);
        gui = sub == IMAGE_SUBSYSTEM_WINDOWS_GUI;
      }
    }
    CloseHandle(f);
  }
  cache[path] = gui;
  return gui;
}

bool isAgent(const std::wstring& b) { return b == L"claude.exe" || b == L"codex.exe" || b == L"grok.exe" || b == L"agy.exe"; }
bool isShell(const std::wstring& b) { return b == L"cmd.exe" || b == L"pwsh.exe" || b == L"powershell.exe"; }
bool isIgnored(const std::wstring& b) { return b == L"conhost.exe" || b == L"openconsole.exe" || b == L"liquid-pulse.exe"; }

// An interactive shell: cmd.exe without /c, or pwsh/powershell with no arguments past the program and -NoLogo style
// switches. Its own children are commands; it is not one.
bool isInteractiveShell(const std::wstring& b, HANDLE p) {
  std::wstring cl = commandLineOf(p);
  for (auto& c : cl) c = towlower(c);
  if (b == L"cmd.exe") return cl.find(L"/c") == std::wstring::npos && cl.find(L"/k") == std::wstring::npos;
  return cl.find(L"-c") == std::wstring::npos && cl.find(L"-f") == std::wstring::npos && cl.find(L".ps1") == std::wstring::npos;
}

// ------------------------------------------------------------------------------------------------- the watcher

struct Tab {
  DWORD cmdPid = 0;
  HANDLE job = nullptr;
  HANDLE working = nullptr;               // manual-reset event the worker follows
  HANDLE worker = nullptr;                // the worker's process, while one runs
  std::set<DWORD> shells;                 // the tab's cmd.exe and nested interactive shells
  std::map<DWORD, ULONGLONG> commands;    // pid -> when it started
  std::set<DWORD> agents;
  bool hookWorking = false;
  bool on = false;
};

struct PipeMsg {
  std::string text;
  DWORD client = 0;
};

HANDLE port;
std::map<ULONG_PTR, Tab> tabs;
ULONG_PTR nextKey = 16;

DWORD WINAPI pipeThread(void*) {
  std::wstring name = pipeName();
  for (;;) {
    HANDLE pipe = CreateNamedPipeW(name.c_str(), PIPE_ACCESS_INBOUND, PIPE_TYPE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                                   PIPE_UNLIMITED_INSTANCES, 0, 512, 0, nullptr);
    if (pipe == INVALID_HANDLE_VALUE) { Sleep(1000); continue; }
    if (ConnectNamedPipe(pipe, nullptr) || GetLastError() == ERROR_PIPE_CONNECTED) {
      char buf[512];
      DWORD got = 0;
      std::string text;
      while (text.size() < 256 && ReadFile(pipe, buf, sizeof buf, &got, nullptr) && got) text.append(buf, got);
      auto* m = new PipeMsg{text, 0};
      GetNamedPipeClientProcessId(pipe, &m->client);
      PostQueuedCompletionStatus(port, 0, KEY_PIPE, (LPOVERLAPPED)m);
    }
    DisconnectNamedPipe(pipe);
    CloseHandle(pipe);
  }
}

void startWorker(Tab& t) {
  if (t.worker && WaitForSingleObject(t.worker, 0) == WAIT_TIMEOUT) return;
  if (t.worker) CloseHandle(t.worker);
  t.worker = nullptr;
  wchar_t self[MAX_PATH * 2];
  GetModuleFileNameW(nullptr, self, MAX_PATH * 2);
  std::wstring cl = L"\"" + std::wstring(self) + L"\" worker " + std::to_wstring(t.cmdPid);
  STARTUPINFOW si{sizeof si};
  PROCESS_INFORMATION pi{};
  if (CreateProcessW(self, cl.data(), nullptr, nullptr, FALSE, DETACHED_PROCESS | CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
    CloseHandle(pi.hThread);
    t.worker = pi.hProcess;
  }
}

// Recomputes whether the tab works; returns ms until a waiting command passes the debounce (INFINITE: none waits).
DWORD update(Tab& t) {
  ULONGLONG now = GetTickCount64();
  bool on = false;
  DWORD wait = INFINITE;
  if (!t.agents.empty()) on = t.hookWorking;
  else
    for (auto& [pid, at] : t.commands) {
      if (now - at >= DEBOUNCE_MS) on = true;
      else wait = std::min(wait, (DWORD)(DEBOUNCE_MS - (now - at)));
    }
  if (on != t.on) {
    t.on = on;
    if (on) {
      SetEvent(t.working);
      startWorker(t);
    } else ResetEvent(t.working);
  }
  return on ? INFINITE : wait;
}

void closeTab(ULONG_PTR key) {
  auto it = tabs.find(key);
  if (it == tabs.end()) return;
  Tab& t = it->second;
  if (t.working) { ResetEvent(t.working); CloseHandle(t.working); }
  if (t.worker) CloseHandle(t.worker);
  if (t.job) CloseHandle(t.job); // no kill-on-close: the tab's processes are left alone
  tabs.erase(it);
}

void addTab(DWORD pid) {
  for (auto& [k, t] : tabs) if (t.cmdPid == pid) return;
  HANDLE p = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!p) return;
  if (baseName(imageOf(p)) != L"cmd.exe") { CloseHandle(p); return; }
  HANDLE job = CreateJobObjectW(nullptr, nullptr);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION li{};
  li.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_BREAKAWAY_OK; // a program that asks to leave the job may
  SetInformationJobObject(job, JobObjectExtendedLimitInformation, &li, sizeof li);
  ULONG_PTR key = nextKey++;
  JOBOBJECT_ASSOCIATE_COMPLETION_PORT acp{(PVOID)key, port};
  SetInformationJobObject(job, JobObjectAssociateCompletionPortInformation, &acp, sizeof acp);
  if (!AssignProcessToJobObject(job, p)) { CloseHandle(job); CloseHandle(p); return; }
  CloseHandle(p);
  Tab& t = tabs[key];
  t.cmdPid = pid;
  t.job = job;
  t.shells.insert(pid);
  t.working = CreateEventW(nullptr, TRUE, FALSE, eventName(pid).c_str());
}

void onNewProcess(Tab& t, DWORD pid) {
  if (t.shells.count(pid)) return;
  HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!p) return;
  std::wstring img = imageOf(p), b = baseName(img);
  DWORD parent = parentOf(p);
  if (isAgent(b)) {
    if (!t.agents.count(parent)) t.agents.insert(pid); // an agent's own helper (agy --bg-updater) is not an agent
  }
  else if (!isIgnored(b) && t.shells.count(parent) && !isGui(img)) {
    if (isShell(b) && isInteractiveShell(b, p)) t.shells.insert(pid);
    else t.commands[pid] = GetTickCount64();
  }
  CloseHandle(p);
}

void onExit(ULONG_PTR key, Tab& t, DWORD pid) {
  if (pid == t.cmdPid) { closeTab(key); return; }
  t.shells.erase(pid);
  t.commands.erase(pid);
  if (t.agents.erase(pid) && t.agents.empty()) t.hookWorking = false;
}

void onPipe(const PipeMsg& m) {
  if (m.text.rfind("tab ", 0) == 0) { addTab(strtoul(m.text.c_str() + 4, nullptr, 10)); return; }
  bool on = m.text.rfind("on", 0) == 0;
  if (!on && m.text.rfind("off", 0) != 0) return;
  HANDLE c = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, m.client);
  if (!c) return;
  bool found = false;
  for (auto& [k, t] : tabs) {
    BOOL in = FALSE;
    if (IsProcessInJob(c, t.job, &in) && in) { t.hookWorking = on; found = true; }
  }
  // A hook run outside the job (an agent's sandbox, a broken-away launcher): its parent chain reaches the agent.
  for (int up = 0; !found && up < 8; up++) {
    DWORD parent = parentOf(c);
    CloseHandle(c);
    c = parent ? OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, parent) : nullptr;
    if (!c) return;
    for (auto& [k, t] : tabs)
      if (t.agents.count(parent)) { t.hookWorking = on; found = true; }
  }
  if (c) CloseHandle(c);
}

int watcher() {
  HANDLE one = CreateMutexW(nullptr, TRUE, L"Local\\liquid-pulse-watcher");
  if (!one || GetLastError() == ERROR_ALREADY_EXISTS) return 0;
  port = CreateIoCompletionPort(INVALID_HANDLE_VALUE, nullptr, 0, 1);
  CreateThread(nullptr, 0, pipeThread, nullptr, 0, nullptr);
  ULONGLONG emptySince = GetTickCount64();
  DWORD wait = IDLE_EXIT_MS;
  for (;;) {
    DWORD msg = 0;
    ULONG_PTR key = 0;
    LPOVERLAPPED ov = nullptr;
    BOOL got = GetQueuedCompletionStatus(port, &msg, &key, &ov, wait);
    if (got && key == KEY_PIPE) {
      auto* m = (PipeMsg*)ov;
      onPipe(*m);
      delete m;
    } else if (got) {
      auto it = tabs.find(key);
      if (it != tabs.end()) {
        DWORD pid = (DWORD)(ULONG_PTR)ov;
        if (msg == JOB_OBJECT_MSG_NEW_PROCESS) onNewProcess(it->second, pid);
        else if (msg == JOB_OBJECT_MSG_EXIT_PROCESS || msg == JOB_OBJECT_MSG_ABNORMAL_EXIT_PROCESS) onExit(key, it->second, pid);
        else if (msg == JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO) closeTab(key);
      }
    }
    wait = INFINITE;
    for (auto& [k, t] : tabs) wait = std::min(wait, update(t));
    if (tabs.empty()) {
      ULONGLONG gone = GetTickCount64() - emptySince;
      if (gone >= IDLE_EXIT_MS) return 0;
      wait = std::min(wait, (DWORD)(IDLE_EXIT_MS - gone));
    } else emptySince = GetTickCount64();
  }
}

// ------------------------------------------------------------------------------------------------- the worker

double approach(double from, double to, double dt) {
  double v = to + (from - to) * std::exp(-dt / EASE_MS);
  return std::fabs(v - to) < 0.5 / 255.0 ? to : v;
}

void cell(std::string& s, int r, int g, int b) {
  char buf[48];
  snprintf(buf, sizeof buf, "\x1b[48;2;%d;%d;%dm ", r * 17, g * 17, b * 17);
  s += buf;
}

// Draws cells D, C, B, A at the bottom-right of the visible window, unless output fills them. False: the console is gone.
bool draw(HANDLE out, double working, uint16_t clock) {
  CONSOLE_SCREEN_BUFFER_INFO bi{};
  if (!GetConsoleScreenBufferInfo(out, &bi)) return false;
  int rows = bi.srWindow.Bottom - bi.srWindow.Top + 1, cols = bi.srWindow.Right - bi.srWindow.Left + 1;
  if (cols < 8 || rows < 2) return true;
  wchar_t under[4] = {};
  DWORD got = 0;
  ReadConsoleOutputCharacterW(out, under, 4, COORD{(SHORT)(bi.srWindow.Right - 3), bi.srWindow.Bottom}, &got);
  for (DWORD i = 0; i < got; i++)
    if (under[i] != L' ' && under[i] != 0) return true; // output there: never cover it, skip this frame
  int w = (int)std::lround(working * 15.0), hi = clock >> 8, lo = clock & 255;
  std::string s = "\x1b" "7";
  char cup[32];
  snprintf(cup, sizeof cup, "\x1b[%d;%dH", rows, cols - 3);
  s += cup;
  cell(s, CHECK_D, lo >> 4, lo & 15);
  cell(s, CHECK_C, hi >> 4, hi & 15);
  cell(s, CHECK_B, 0, 0);
  cell(s, CHECK_A, w, 0);
  s += "\x1b" "8";
  DWORD mode = 0;
  GetConsoleMode(out, &mode);
  bool vt = mode & ENABLE_VIRTUAL_TERMINAL_PROCESSING;
  if (!vt) SetConsoleMode(out, mode | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
  DWORD wrote = 0;
  BOOL ok = WriteFile(out, s.data(), (DWORD)s.size(), &wrote, nullptr);
  if (!vt) SetConsoleMode(out, mode);
  return ok != FALSE;
}

int worker(DWORD pid) {
  HANDLE working = OpenEventW(SYNCHRONIZE, FALSE, eventName(pid).c_str());
  if (!working) return 1;
  FreeConsole();
  if (!AttachConsole(pid)) return 1;
  SetConsoleCtrlHandler(nullptr, TRUE);
  SetConsoleOutputCP(GetConsoleOutputCP());
  HANDLE out = CreateFileW(L"CONOUT$", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr);
  if (out == INVALID_HANDLE_VALUE) return 1;
  double w = 0.0, clock = 0.0; // each run starts at clock 0: the water at rest, so it starts with no jump
  ULONGLONG last = GetTickCount64();
  for (;;) {
    bool target = WaitForSingleObject(working, 0) == WAIT_OBJECT_0;
    ULONGLONG now = GetTickCount64();
    double dt = (double)std::min<ULONGLONG>(now - last, 100);
    last = now;
    w = approach(w, target ? 1.0 : 0.0, dt);
    clock = std::fmod(clock + dt / 1000.0 * STEPS_PER_S * WATER_RATE * w, 65536.0);
    if (!draw(out, w, (uint16_t)clock)) return 0;
    if (!target && w == 0.0) {
      // At rest: the cells stay (the water stays where it stopped); wait a little for the next command.
      if (WaitForSingleObject(working, LINGER_MS) != WAIT_OBJECT_0) return 0;
      last = GetTickCount64();
      continue;
    }
    Sleep(TICK_MS);
  }
}

int client(const char* text) {
  std::wstring name = pipeName();
  for (int i = 0; i < 10; i++) {
    HANDLE h = CreateFileW(name.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr);
    if (h != INVALID_HANDLE_VALUE) {
      DWORD w = 0;
      WriteFile(h, text, (DWORD)strlen(text), &w, nullptr);
      CloseHandle(h);
      return 0;
    }
    if (GetLastError() != ERROR_PIPE_BUSY) return 1; // no watcher: nothing to tell
    WaitNamedPipeW(name.c_str(), 200);
  }
  return 1;
}

} // namespace

int wmain(int argc, wchar_t** argv) {
  if (argc == 1) return watcher();
  std::wstring mode = argv[1];
  if (mode == L"worker" && argc > 2) return worker(wcstoul(argv[2], nullptr, 10));
  if (mode == L"tab" && argc > 2) {
    char buf[32];
    snprintf(buf, sizeof buf, "tab %lu\n", wcstoul(argv[2], nullptr, 10));
    return client(buf);
  }
  if (mode == L"on" || mode == L"off") {
    // Agents write the hook's JSON to stdin. Read it to its end (at most 500 ms), so the agent never meets a closed pipe.
    HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
    HANDLE drain = in && in != INVALID_HANDLE_VALUE && GetFileType(in) == FILE_TYPE_PIPE
                       ? CreateThread(nullptr, 0, [](void* h) -> DWORD {
                           char buf[4096];
                           DWORD got = 0;
                           while (ReadFile((HANDLE)h, buf, sizeof buf, &got, nullptr) && got) {}
                           return 0;
                         }, in, 0, nullptr)
                       : nullptr;
    client(mode == L"on" ? "on\n" : "off\n");
    if (drain) { WaitForSingleObject(drain, 500); CloseHandle(drain); }
    return 0; // a hook never fails: with no watcher there is nothing to move
  }
  return 2;
}
