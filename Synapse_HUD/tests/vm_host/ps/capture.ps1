# In-VM screen capture by a program (GDI BitBlt via CopyFromScreen), then sample pixels where the overlay card is.
param([string]$Out = 'C:/hud/cap.png', [int]$X = 700, [int]$Y = 200)
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
# Card is window x+20..x+380, y+20..y+240; solid magenta #c2185b = (194,24,91) except text and the strip.
$pts = @(@(40, 120), @(360, 120), @(200, 205), @(10, 10))
"screen $($b.Width)x$($b.Height) saved $Out"
foreach ($p in $pts) {
  $c = $bmp.GetPixel($X + $p[0], $Y + $p[1])
  "pixel window+($($p[0]),$($p[1])) screen($($X + $p[0]),$($Y + $p[1])) = ($($c.R),$($c.G),$($c.B))"
}
$g.Dispose(); $bmp.Dispose()
