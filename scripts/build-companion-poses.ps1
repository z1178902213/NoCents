$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    function Write-Pose([string]$source, [string]$target, [string]$crop, [int]$width) {
        # The cool sheet has a translucent white matte. Restore its transparent margin before downsampling.
        $alpha = if ($source -eq 'cool') { "lut=a='clip((val-229)*255/21,0,255)'" } else { "lut=a='clip((val-5)*255/245,0,255)'" }
        $filter = "crop=$crop,$alpha,scale=${width}:-1:flags=lanczos,format=bgra"
        & ffmpeg -loglevel error -y -i "docs/brand/poses/$source.png" -vf $filter -c:v libwebp -quality 92 -frames:v 1 "$dir/$target.webp"
        if ($LASTEXITCODE -ne 0) { throw "Pose export failed: $source $target" }
    }

    $tones = 'gentle','strict','tease','sly','bright','cool'
    for ($i = 0; $i -lt $tones.Length; $i++) {
        $tone = $tones[$i]
        $dir = "web/public/companions/$tone"
        New-Item -Type Directory -Force $dir | Out-Null
        Write-Pose $tone female-idle '443:887:0:0' 300
        Write-Pose $tone female-talk '443:887:444:0' 300
        Write-Pose $tone male-idle '443:887:887:0' 300
        Write-Pose $tone male-talk '443:887:1331:0' 300

        # Each pair shares one 2 x 2 sheet. Trim to the right screen edge.
        $sheet = 'peek-' + (1 + [math]::Floor($i / 2))
        $y = if ($i % 2) { 630 } else { 0 }
        Write-Pose $sheet female-peek "582:618:0:$y" 240
        Write-Pose $sheet male-peek "574:618:640:$y" 240
    }
} finally {
    Pop-Location
}
