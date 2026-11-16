# anim.ps1 [0|1]: read (no argument) or set Windows' client-area animation (SPI 0x1042 get, 0x1043 set) in the guest.
param([string]$Set = '')
Add-Type -Name S -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SystemParametersInfo(int a, int b, ref int c, int d); [DllImport("user32.dll", EntryPoint="SystemParametersInfo")] public static extern bool Set(int a, int b, IntPtr c, int d);'
if ($Set -ne '') { [W.S]::Set(0x1043, 0, [IntPtr][int]$Set, 3) | Out-Null }
$v = 0; [W.S]::SystemParametersInfo(0x1042, 0, [ref]$v, 0) | Out-Null
"client area animation: $v"
