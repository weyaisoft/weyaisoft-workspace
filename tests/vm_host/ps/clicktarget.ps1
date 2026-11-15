# A plain window that logs every mouse-down it receives, used as the window beneath the overlay.
param([string]$Out = 'C:/hud/clicks.log')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
"start $(Get-Date -Format HH:mm:ss.fff)" | Out-File $Out -Encoding utf8
$f = New-Object System.Windows.Forms.Form
$f.Text = 'ClickTarget'; $f.StartPosition = 'Manual'; $f.Location = New-Object System.Drawing.Point(40, 120)
$f.Size = New-Object System.Drawing.Size(560, 400); $f.BackColor = [System.Drawing.Color]::FromArgb(255, 230, 200)
$lbl = New-Object System.Windows.Forms.Label; $lbl.AutoSize = $false; $lbl.Dock = 'Fill'; $lbl.Font = New-Object System.Drawing.Font('Segoe UI', 14)
$lbl.Text = 'ClickTarget: no clicks yet'; $f.Controls.Add($lbl)
$script:n = 0
$lbl.Add_MouseDown({ param($s, $e)
  $script:n++
  $p = [System.Windows.Forms.Cursor]::Position
  $lbl.Text = "ClickTarget: click $($script:n) at client ($($e.X),$($e.Y)) screen ($($p.X),$($p.Y))"
  "$(Get-Date -Format HH:mm:ss.fff) click $($script:n) client=($($e.X),$($e.Y)) screen=($($p.X),$($p.Y))" | Out-File $Out -Append -Encoding utf8
})
[System.Windows.Forms.Application]::Run($f)
