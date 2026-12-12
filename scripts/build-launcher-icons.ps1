$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$maps=@{'mdpi'=48;'hdpi'=72;'xhdpi'=96;'xxhdpi'=144;'xxxhdpi'=192}
function Write-LauncherDensity([string]$source,[int]$pixels,[string]$target) {
    & ffmpeg -loglevel error -y -i $source -vf "scale=$pixels`:$pixels`:flags=lanczos,format=rgb24" -frames:v 1 $target
    if ($LASTEXITCODE -ne 0) { throw "Launcher image build failed: $target" }
}
function Write-LauncherSet([string]$image,[string]$variant) {
    $src="docs/brand/$image.png"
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
Write-LauncherSet 'steppen' ''
Write-LauncherSet 'step-male' 'male'
Write-LauncherSet 'keeper-female-original' 'classic'

foreach ($role in @('female','male')) {
    $source = if ($role -eq 'male') { 'companion-male-clean' } else { 'companion-female' }
    & ffmpeg -loglevel error -y -i "docs/brand/$source.png" -vf "scale=300:600:flags=lanczos,format=bgra" -c:v libwebp -quality 92 -frames:v 1 "web/public/partner-$role.webp"
    if ($LASTEXITCODE -ne 0) { throw "Partner image build failed: $role" }
}
