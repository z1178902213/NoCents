$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
Add-Type -AssemblyName System.Drawing
$maps = @{'mdpi'=48;'hdpi'=72;'xhdpi'=96;'xxhdpi'=144;'xxxhdpi'=192}

function Write-LauncherDensity([string]$source,[int]$pixels,[string]$target) {
    & ffmpeg -loglevel error -y -i $source -vf "scale=$pixels`:$pixels`:flags=lanczos,format=rgb24" -frames:v 1 $target
    if ($LASTEXITCODE -ne 0) { throw "Launcher image build failed: $target" }
}

function Write-Portrait([int]$index,[string]$role) {
    $source = [Drawing.Bitmap]::new("$pwd/docs/brand/clean.png")
    $n = $source.Height
    if ($source.Width -ne 2 * $n) { throw 'Expected two square portraits' }
    $face = $source.Clone([Drawing.Rectangle]::new(($index * $n), 0, $n, $n), [Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $source.Dispose()
    $file = "$pwd/docs/brand/launcher-$role.png"
    $face.Save($file, [Drawing.Imaging.ImageFormat]::Png)
    Write-LauncherDensity $file 256 "web/public/face-$role.png"

    # Keep the lettering inside circular launcher masks, independent of the portrait.
    $canvas = [Drawing.Graphics]::FromImage($face)
    $canvas.SmoothingMode = 'AntiAlias'
    $strip = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(193, 59, 61, 66))
    # The approved Smiley Sans wordmark is a transparent layer shared by both roles.
    $wordmark = [Drawing.Bitmap]::new("$pwd/docs/brand/wordmark.png")
    try {
        $top = [int]($n * .82)
        if ($wordmark.Width -ne $n -or $wordmark.Height -ne ($n - $top)) {
            throw 'The wordmark must fit the bottom 18% of the portrait.'
        }
        $canvas.FillRectangle($strip, 0, $top, $n, $wordmark.Height)
        $canvas.DrawImageUnscaled($wordmark, 0, $top)
        $face.Save($file, [Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $canvas.Dispose(); $strip.Dispose(); $wordmark.Dispose(); $face.Dispose()
    }
}

function Write-LauncherSet([string]$role,[string]$variant) {
    $src="docs/brand/launcher-$role.png"
    $stem="ic_launcher"
    $web="zhizhang"
    if ($variant) { $stem+="_$variant"; $web+="-$variant" }
    Write-LauncherDensity $src 256 "web/public/$web.png"
    foreach ($name in $maps.Keys) {
        $res="web/android/app/src/main/res/mipmap-$name"
        Write-LauncherDensity $src $maps[$name] "$res/$stem.png"
        if (!$variant) { Copy-Item -LiteralPath "$res/$stem.png" -Destination "$res/ic_launcher_round.png" }
        Write-LauncherDensity $src ($maps[$name]*1.5) "$res/${stem}_foreground.png"
    }
}

Write-Portrait 0 female
Write-Portrait 1 male
Write-LauncherSet female ''
Write-LauncherSet male 'male'
& "$PSScriptRoot/build-companion-poses.ps1"
