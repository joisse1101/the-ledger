<#
.SYNOPSIS
Brings the VS Code window of a process to the front. Run by the Ledger backend, not by hand.

.DESCRIPTION
Checks that process -ProcessId still exists and started at -StartTime (a reused id fails), lists its
visible top-level windows, picks the one whose title contains -TitleHint (the session's folder name;
with one window and no match the single window is used), restores it when minimized and brings it to the
front. Exit codes: 0 focused, 2 process gone or changed, 3 no window to focus. It prints nothing.
-DryRun does everything except the Win32 calls that change a window, and exits 0 when it would focus.

.PARAMETER ProcessId
The VS Code main process id.

.PARAMETER StartTime
The UTC start time the hook recorded for that process (ISO 8601). A mismatch of more than 2 seconds fails.

.PARAMETER TitleHint
Part of the window title that picks the right window.

.PARAMETER DryRun
Test only: never changes a window.
#>
param(
    [Parameter(Mandatory)][int]$ProcessId,
    [Parameter(Mandatory)][string]$StartTime,
    [string]$TitleHint = '',
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

try {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    $expected = [DateTime]::Parse($StartTime, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
    if ([Math]::Abs(($process.StartTime.ToUniversalTime() - $expected).TotalSeconds) -gt 2) { exit 2 }
} catch {
    exit 2
}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class LedgerWin {
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    public static List<KeyValuePair<IntPtr, string>> Windows(uint pid) {
        var found = new List<KeyValuePair<IntPtr, string>>();
        EnumWindows((h, l) => {
            uint owner; GetWindowThreadProcessId(h, out owner);
            if (owner != pid || !IsWindowVisible(h)) return true;
            var text = new StringBuilder(512); GetWindowText(h, text, 512);
            if (text.Length > 0) found.Add(new KeyValuePair<IntPtr, string>(h, text.ToString()));
            return true;
        }, IntPtr.Zero);
        return found;
    }
    public static bool Focus(IntPtr h) {
        if (IsIconic(h)) ShowWindow(h, 9);
        keybd_event(0x12, 0, 0, UIntPtr.Zero);   // Alt down/up lets a background process take the foreground
        keybd_event(0x12, 0, 2, UIntPtr.Zero);
        SetForegroundWindow(h);
        return GetForegroundWindow() == h;
    }
}
'@

try {
    $windows = @([LedgerWin]::Windows([uint32]$ProcessId))
    $match = @($windows | Where-Object { $TitleHint -and $_.Value -like "*$TitleHint*" })
    $target = $null
    if ($match.Count -ge 1) { $target = $match[0] } elseif ($windows.Count -eq 1) { $target = $windows[0] }
    if (-not $target) { exit 3 }
    if ($DryRun) { exit 0 }
    if ([LedgerWin]::Focus($target.Key)) { exit 0 }
    exit 3
} catch {
    exit 3
}
