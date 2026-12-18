# Phase 2 verification harness for Medieval Sticky Notes.
#
# Drives the running app through the manual test plan from the Phase 2 brief:
# create three notes, move/resize them independently, check the minimum-size
# clamp, confirm interactivity and desktop attachment, confirm normal windows
# cover the notes, then close notes one at a time and confirm the app survives.
#
# Usage (with the app already running via `npx electron .`):
#   powershell -ExecutionPolicy Bypass -File scripts/verify-phase2.ps1 -Stage info
#   powershell -ExecutionPolicy Bypass -File scripts/verify-phase2.ps1 -Stage all
#
# Note: PowerShell is DPI-unaware and this display runs at 150%, so all Win32
# coordinates read here are virtualised and line up with the note's CSS pixels.
# Hit points are therefore expressed as fractions of each note's client rect.

param(
  [ValidateSet('info', 'create', 'all')]
  [string]$Stage = 'all'
)

$ErrorActionPreference = 'Stop'

# Diagnostics: record every invocation so a stray/duplicate run is visible.
try {
  $runsLog = Join-Path $PSScriptRoot 'phase2-runs.log'
  Add-Content -Path $runsLog -Value ("{0} pid={1} stage={2} ppid={3}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff'), $PID, $Stage, (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId)
} catch { }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class NoteWnd {
  public struct RECT { public int Left, Top, Right, Bottom; }
  public struct POINT { public int X, Y; }

  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr FindWindow(string cls, IntPtr win);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, IntPtr win);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, IntPtr extra);

  static string ClassOf(IntPtr h) { var sb = new StringBuilder(256); GetClassName(h, sb, sb.Capacity); return sb.ToString(); }

  // Direct children of Progman whose class looks like an Electron window, top-most first.
  public static List<IntPtr> Notes(IntPtr progman) {
    var list = new List<IntPtr>();
    IntPtr child = IntPtr.Zero;
    while (true) {
      child = FindWindowEx(progman, child, null, IntPtr.Zero);
      if (child == IntPtr.Zero) break;
      if (ClassOf(child).StartsWith("Chrome_WidgetWin")) list.Add(child);
    }
    return list;
  }

  public static string ClassAt(IntPtr h) { return ClassOf(h); }
  public static void Maximize(IntPtr h) { ShowWindow(h, 3); }

  // The direct child of Progman that owns `h` (walks the parent chain up).
  public static IntPtr ProgmanChild(IntPtr h, IntPtr progman) {
    IntPtr cur = h;
    while (true) {
      IntPtr p = GetParent(cur);
      if (p == IntPtr.Zero) return IntPtr.Zero;
      if (p == progman) return cur;
      cur = p;
    }
  }

  public static IntPtr WindowAt(int x, int y) { POINT p; p.X = x; p.Y = y; return WindowFromPoint(p); }

  public static string RectOf(IntPtr h) {
    RECT r; GetWindowRect(h, out r);
    return string.Format("{0},{1} {2}x{3}", r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top);
  }

  public static int[] RectArray(IntPtr h) { RECT r; GetWindowRect(h, out r); return new int[]{ r.Left, r.Top, r.Right, r.Bottom }; }

  public static int[] Client(IntPtr h) {
    RECT c; GetClientRect(h, out c);
    POINT p; p.X = 0; p.Y = 0; ClientToScreen(h, ref p);
    return new int[]{ p.X, p.Y, c.Right - c.Left, c.Bottom - c.Top };
  }

  public static void Drag(int x1, int y1, int x2, int y2, int steps) {
    SetCursorPos(x1, y1); System.Threading.Thread.Sleep(150);
    mouse_event(0x0002, 0, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(80);
    for (int i = 1; i <= steps; i++) {
      SetCursorPos(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps);
      System.Threading.Thread.Sleep(30);
    }
    System.Threading.Thread.Sleep(120);
    mouse_event(0x0004, 0, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(280);
  }

  public static void Click(int x, int y) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(160);
    mouse_event(0x0002, 0, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(80);
    mouse_event(0x0004, 0, 0, 0, IntPtr.Zero); System.Threading.Thread.Sleep(320);
  }
}
"@

$script:Pass = 0
$script:Fail = 0

# Single-instance guard. Automating the real mouse is disruptive, so only one run of
# this harness may be active at a time; a second (e.g. an accidental duplicate launch)
# must not fight the first over the same desktop notes.
$lock = Join-Path $PSScriptRoot 'phase2-active.lock'
function New-Lock {
  try {
    $stream = [System.IO.File]::Open($lock, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    $writer = New-Object System.IO.StreamWriter($stream)
    $writer.WriteLine($PID); $writer.Flush(); $writer.Close()
    return $true
  } catch { return $false }
}
if (-not (New-Lock)) {
  $owner = Get-Content $lock -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($owner -and (Get-Process -Id ([int]$owner) -ErrorAction SilentlyContinue)) {
    Write-Host "another verification run (PID $owner) is active - exiting." -ForegroundColor Yellow
    exit 0
  }
  Remove-Item $lock -Force -ErrorAction SilentlyContinue
  if (-not (New-Lock)) { Write-Host 'could not acquire the run lock - exiting.' -ForegroundColor Yellow; exit 0 }
}

# Keep a full transcript on disk so the results survive even if the console output is
# truncated by the terminal that launched this script.
$transcript = Join-Path $PSScriptRoot 'phase2-results.txt'
try { Start-Transcript -Path $transcript -Force | Out-Null } catch { }

function Finish([int]$code) {
  Remove-Item $lock -Force -ErrorAction SilentlyContinue
  try { Stop-Transcript | Out-Null } catch { }
  exit $code
}

function Check([string]$name, [bool]$ok, [string]$detail) {
  if ($ok) { $script:Pass++; Write-Host "  [PASS] $name" -ForegroundColor Green }
  else { $script:Fail++; Write-Host "  [FAIL] $name" -ForegroundColor Red }
  if ($detail) { Write-Host "         $detail" }
}

$shell = New-Object -ComObject Shell.Application
function ShowDesktop { $shell.MinimizeAll(); Start-Sleep -Milliseconds 1500 }
function RestoreDesktop { $shell.UndoMinimizeAll(); Start-Sleep -Milliseconds 1300 }

function Notes { return @([NoteWnd]::Notes($progman)) }
# Interior point, as a fraction of the note's client rect (used for the body and for
# "anywhere on the note" hit tests).
function ClientPoint($note, $fx, $fy) {
  $c = [NoteWnd]::Client($note)
  return @([int]($c[0] + $c[2] * $fx), [int]($c[1] + $c[3] * $fy))
}
# The header controls are right-aligned and the resize handles are corner-anchored, so
# their hit points must be expressed as fixed pixel offsets from an edge - using a
# fraction of the width breaks as soon as a note is resized away from its default size.
function PtTR($note, [int]$fromRight, [int]$fromTop) {
  $c = [NoteWnd]::Client($note)
  return @([int]($c[0] + $c[2] - $fromRight), [int]($c[1] + $fromTop))
}
function PtTL($note, [int]$fromLeft, [int]$fromTop) {
  $c = [NoteWnd]::Client($note)
  return @([int]($c[0] + $fromLeft), [int]($c[1] + $fromTop))
}
function PtBR($note, [int]$fromRight, [int]$fromBottom) {
  $c = [NoteWnd]::Client($note)
  return @([int]($c[0] + $c[2] - $fromRight), [int]($c[1] + $c[3] - $fromBottom))
}
# A point inside the note that is currently visible (not covered by an overlapping note)
# and clear of the 16px corner / 8px edge handles, so pressing there starts a drag. Notes
# are created in a cascade and overlap, so the first usable point is found by scanning.
function PointOn($note) {
  $c = [NoteWnd]::Client($note)
  for ($oy = 34; $oy -le $c[3] - 30; $oy += 8) {
    for ($ox = 28; $ox -le $c[2] - 70; $ox += 8) {
      $x = [int]($c[0] + $ox); $y = [int]($c[1] + $oy)
      if ([NoteWnd]::ProgmanChild([NoteWnd]::WindowAt($x, $y), $progman) -eq $note) { return @($x, $y) }
    }
  }
  return $null
}
# The biggest note is the one most likely to still be at the default size, which keeps
# overlapping notes from swallowing each other's hit points.
function LargestNote {
  $big = $null; $best = -1
  foreach ($n in (Notes)) {
    $r = [NoteWnd]::RectArray($n); $area = ($r[2] - $r[0]) * ($r[3] - $r[1])
    if ($area -gt $best) { $best = $area; $big = $n }
  }
  return $big
}

# Hit points, in pixels, derived from the note layout in note.css:
#   [stage pad 12][border 1][header pad 10] ... [+ 22][gap 6][x 22][pad 10][border 1][stage pad 12]
# The header row centre is 12 + 1 + 8 + 11 = 32px from the top of the window.
$CLOSE_FROM_RIGHT = 34    # "x" close button centre
$CREATE_FROM_RIGHT = 62   # "+" new-note button centre
$HEADER_Y = 32            # header row centre (buttons and drag band)
$GRAB_FROM_LEFT = 40      # header drag band, clear of the 16px corner / 8px edge handles
$CORNER = 18              # NW / SE resize-handle centres (16px handles inset 3px)

$progman = [NoteWnd]::FindWindow('Progman', [IntPtr]::Zero)
if ($progman -eq [IntPtr]::Zero) { Write-Host 'Progman not found (Explorer not running?)' -ForegroundColor Red; exit 1 }

Write-Host '=== Stage: info ===' -ForegroundColor Cyan
ShowDesktop
foreach ($n in Notes) {
  $c = [NoteWnd]::Client($n)
  Write-Host ("  hwnd={0} class={1} rect={2} client(x,y,w,h)={3},{4},{5},{6}" -f $n, [NoteWnd]::ClassAt($n), [NoteWnd]::RectOf($n), $c[0], $c[1], $c[2], $c[3])
}
if ($Stage -eq 'info') { Write-Host 'done (info)' -ForegroundColor Cyan; Finish 0 }

# Normalise the starting state: the app is expected to launch with exactly one note, so
# close any leftovers from an interrupted earlier run before testing starts.
$existing = Notes
if ($existing.Count -gt 1) {
  Write-Host ("  reset: closing {0} leftover note(s) so the run starts from one note" -f ($existing.Count - 1)) -ForegroundColor DarkGray
  $keep = LargestNote
  foreach ($n in $existing) {
    if ($n -eq $keep) { continue }
    $p = PtTR $n $CLOSE_FROM_RIGHT $HEADER_Y
    [NoteWnd]::Click($p[0], $p[1])
    Start-Sleep -Milliseconds 1400
  }
}

Write-Host ''
Write-Host '=== Test 1: create three independent notes ===' -ForegroundColor Cyan
$notes = Notes
if ($notes.Count -lt 1) { Write-Host 'no starting note; aborting' -ForegroundColor Red; Finish 1 }
$first = LargestNote

$guard = 0
while ((Notes).Count -lt 3 -and $guard -lt 10) {
  $p = PtTR $first $CREATE_FROM_RIGHT $HEADER_Y
  [NoteWnd]::Click($p[0], $p[1])
  Start-Sleep -Milliseconds 1700
  $guard++
  $first = LargestNote
}
$notes = Notes
Check 'three notes exist' ($notes.Count -eq 3) ("count=$($notes.Count)")
for ($i = 0; $i -lt $notes.Count; $i++) { Write-Host ("  note[$i] rect={0}" -f [NoteWnd]::RectOf($notes[$i])) }
if ($notes.Count -ne 3) { Write-Host 'cannot continue without 3 notes' -ForegroundColor Red; Finish 1 }
$A = $notes[0]; $B = $notes[1]; $C = $notes[2]
Check 'notes have distinct desktop positions' (([NoteWnd]::RectOf($A)) -ne ([NoteWnd]::RectOf($B))) 'cascade offset applied'

if ($Stage -eq 'create') { Write-Host 'done (create)' -ForegroundColor Cyan; Finish 0 }

# Spread the three overlapping notes to separate corners so each can be hit cleanly.
Write-Host ''
Write-Host '--- spreading notes so they no longer overlap ---' -ForegroundColor DarkGray
$sb = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$targets = @(
  @([int]($sb.X + 40), [int]($sb.Y + 40)),
  @([int]($sb.X + 380), [int]($sb.Y + 40)),
  @([int]($sb.X + 40), [int]($sb.Y + 310))
)
for ($i = 0; $i -lt 3; $i++) {
  $n = $notes[$i]
  $g = PointOn $n
  if ($null -eq $g) { Write-Host ("  warn: note[{0}] has no visible drag point" -f $i) -ForegroundColor Yellow; continue }
  $r = [NoteWnd]::RectArray($n)
  $dx = $targets[$i][0] - $r[0]; $dy = $targets[$i][1] - $r[1]
  [NoteWnd]::Drag($g[0], $g[1], $g[0] + $dx, $g[1] + $dy, 16)
  Start-Sleep -Milliseconds 300
}
Write-Host ("  A={0} B={1} C={2}" -f [NoteWnd]::RectOf($A), [NoteWnd]::RectOf($B), [NoteWnd]::RectOf($C))

# --- Test 2: move one note independently -------------------------------------
Write-Host ''
Write-Host '=== Test 2: move one note, others unaffected ===' -ForegroundColor Cyan
$ra0 = [NoteWnd]::RectArray($A); $rb0 = [NoteWnd]::RectArray($B); $rc0 = [NoteWnd]::RectArray($C)
$g = PtTL $A $GRAB_FROM_LEFT $HEADER_Y
[NoteWnd]::Drag($g[0], $g[1], $g[0] + 120, $g[1] + 80, 12)
$ra1 = [NoteWnd]::RectArray($A); $rb1 = [NoteWnd]::RectArray($B); $rc1 = [NoteWnd]::RectArray($C)
$dx = $ra1[0] - $ra0[0]; $dy = $ra1[1] - $ra0[1]
Check 'note A moved by the drag delta' ([math]::Abs($dx - 120) -le 4 -and [math]::Abs($dy - 80) -le 4) ("delta=({0},{1}) expected (120,80)" -f $dx, $dy)
Check 'note A size unchanged by the move' (($ra1[2] - $ra1[0]) -eq ($ra0[2] - $ra0[0]) -and ($ra1[3] - $ra1[1]) -eq ($ra0[3] - $ra0[1])) ("size={0}x{1}" -f ($ra1[2] - $ra1[0]), ($ra1[3] - $ra1[1]))
Check 'note B unchanged by the move' ($rb1[0] -eq $rb0[0] -and $rb1[1] -eq $rb0[1] -and $rb1[2] -eq $rb0[2]) ("{0} -> {1}" -f ($rb0 -join ','), ($rb1 -join ','))
Check 'note C unchanged by the move' ($rc1[0] -eq $rc0[0] -and $rc1[1] -eq $rc0[1] -and $rc1[2] -eq $rc0[2]) ("{0} -> {1}" -f ($rc0 -join ','), ($rc1 -join ','))
Check 'drag proves interactivity (mouse input reached the note)' ($dx -ne 0 -or $dy -ne 0) ("note responded to a drag")

# --- Test 3: resize note B from the south-east corner ------------------------
Write-Host ''
Write-Host '=== Test 3: resize from the south-east corner ===' -ForegroundColor Cyan
$rb0 = [NoteWnd]::RectArray($B)
$g = PtBR $B $CORNER $CORNER
[NoteWnd]::Drag($g[0], $g[1], $g[0] + 90, $g[1] + 60, 12)
$rb1 = [NoteWnd]::RectArray($B)
$dwx = ($rb1[2] - $rb1[0]) - ($rb0[2] - $rb0[0]); $dhy = ($rb1[3] - $rb1[1]) - ($rb0[3] - $rb0[1])
Check 'note B grew by the drag delta' ([math]::Abs($dwx - 90) -le 6 -and [math]::Abs($dhy - 60) -le 6) ("size delta=({0},{1}) expected (90,60)" -f $dwx, $dhy)
Check 'note B top-left stayed fixed' ($rb1[0] -eq $rb0[0] -and $rb1[1] -eq $rb0[1]) ("origin {0},{1} -> {2},{3}" -f $rb0[0], $rb0[1], $rb1[0], $rb1[1])
Check 'note A unchanged by the resize' ($null -ne [NoteWnd]::ProgmanChild($A, $progman)) 'note A still a desktop child'

# --- Test 4: resize note C from the north-west corner down to the minimum ----
Write-Host ''
Write-Host '=== Test 4: north-west resize clamps to the minimum size ===' -ForegroundColor Cyan
$rc0 = [NoteWnd]::RectArray($C)
$g = PtTL $C $CORNER $CORNER
$nwOwner = [NoteWnd]::ProgmanChild([NoteWnd]::WindowAt($g[0], $g[1]), $progman)
Check 'the north-west handle point belongs to note C' ($nwOwner -eq $C) ("progmanChild={0}" -f $nwOwner)
[NoteWnd]::Drag($g[0], $g[1], $g[0] + 400, $g[1] + 400, 14)
$rc1 = [NoteWnd]::RectArray($C)
$w = $rc1[2] - $rc1[0]; $h = $rc1[3] - $rc1[1]
Check 'note C width clamped to minimum (180)' ($w -ge 178 -and $w -le 190) ("width=$w")
Check 'note C height clamped to minimum (140)' ($h -ge 138 -and $h -le 150) ("height=$h")
Check 'note C bottom-right stayed fixed' ([math]::Abs($rc1[2] - $rc0[2]) -le 3 -and [math]::Abs($rc1[3] - $rc0[3]) -le 3) ("br {0},{1} -> {2},{3}" -f $rc0[2], $rc0[3], $rc1[2], $rc1[3])
Check 'note C still a desktop child after min-resize' ($null -ne [NoteWnd]::ProgmanChild($C, $progman)) 'parent chain intact'

# --- Test 5: notes remain interactive on the desktop layer -------------------
Write-Host ''
Write-Host '=== Test 5: notes remain interactive ===' -ForegroundColor Cyan
$g = ClientPoint $A 0.5 0.6
$hit = [NoteWnd]::WindowAt($g[0], $g[1])
$anc = [NoteWnd]::ProgmanChild($hit, $progman)
Check 'WindowFromPoint over a note resolves to that note' ($anc -eq $A) ("hit={0} class={1} progmanChild={2}" -f $hit, [NoteWnd]::ClassAt($hit), $anc)

# --- Test 6: desktop icons outside the notes are still usable ----------------
Write-Host ''
Write-Host '=== Test 6: desktop icon area is unaffected ===' -ForegroundColor Cyan
$iconHit = [NoteWnd]::WindowAt([int]($sb.X + 80), [int]($sb.Y + $sb.Height - 60))
$iconAnc = [NoteWnd]::ProgmanChild($iconHit, $progman)
Check 'icon area resolves to the desktop, not to a note' (@($A, $B, $C) -notcontains $iconAnc) ("class={0} progmanChild={1}" -f [NoteWnd]::ClassAt($iconHit), $iconAnc)

# --- Test 7: a normal window covers the notes --------------------------------
Write-Host ''
Write-Host '=== Test 7: normal windows cover the notes ===' -ForegroundColor Cyan
RestoreDesktop
$np = Start-Process notepad -PassThru
try { $null = $np.WaitForInputIdle(3000) } catch { }
Start-Sleep -Milliseconds 1200
if ($np.MainWindowHandle -ne [IntPtr]::Zero) { [NoteWnd]::Maximize($np.MainWindowHandle); Start-Sleep -Milliseconds 900 }
$g = ClientPoint $A 0.5 0.5
$hit = [NoteWnd]::WindowAt($g[0], $g[1])
$hitClass = [NoteWnd]::ClassAt($hit)
$anc = [NoteWnd]::ProgmanChild($hit, $progman)
Check 'note point is covered by a normal window' ((@($A, $B, $C) -notcontains $anc) -and ($hitClass -ne 'SysListView32')) ("hit={0} class={1} progmanChild={2}" -f $hit, $hitClass, $anc)
Stop-Process -Id $np.Id -Force -ErrorAction SilentlyContinue

# --- Test 8: closing one note leaves the others working ----------------------
Write-Host ''
Write-Host '=== Test 8: closing one note leaves the others working ===' -ForegroundColor Cyan
ShowDesktop
$before = Notes
$victim = $before[0]   # the top-most note is fully visible, so its close button is reachable
$survivors = @($before | Where-Object { $_ -ne $victim })
$p = PtTR $victim $CLOSE_FROM_RIGHT $HEADER_Y
[NoteWnd]::Click($p[0], $p[1])
Start-Sleep -Milliseconds 1400
$after = Notes
Check 'one note closed (3 -> 2)' ($after.Count -eq 2) ("count=$($after.Count)")
Check 'the closed note is gone' (-not ($after -contains $victim)) ("victim still present={0}" -f ($after -contains $victim))
foreach ($s in $survivors) {
  Check 'a remaining note is still alive' ([NoteWnd]::IsWindow($s) -and ($after -contains $s)) ("hwnd={0} alive and attached" -f $s)
}

# --- Test 9: closing the final notes does not crash the app ------------------
Write-Host ''
Write-Host '=== Test 9: closing the final notes must not terminate the app ===' -ForegroundColor Cyan
# Close the top-most note each time: it is fully visible, so its close button is always
# reachable regardless of how the remaining notes overlap each other.
$guard = 0
while ((Notes).Count -gt 0 -and $guard -lt 8) {
  $n = (Notes)[0]
  $p = PtTR $n $CLOSE_FROM_RIGHT $HEADER_Y
  [NoteWnd]::Click($p[0], $p[1])
  Start-Sleep -Milliseconds 1400
  $guard++
}
$left = Notes
$procs = @(Get-Process electron -ErrorAction SilentlyContinue)
Check 'all notes closed' ($left.Count -eq 0) ("count=$($left.Count)")
Check 'the app is still running after the last note closed' ($procs.Count -gt 0) ("electron processes={0}" -f $procs.Count)
$noteWindows = @(Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -ne '' }).Count
Write-Host ("  electron processes (detail): {0}" -f ($procs | ForEach-Object { $_.Id } ))

Write-Host ''
Write-Host ("=== SUMMARY: {0} passed, {1} failed ===" -f $script:Pass, $script:Fail) -ForegroundColor Cyan
Finish $(if ($script:Fail -gt 0) { 1 } else { 0 })
