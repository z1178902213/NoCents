param(
    [string]$JavaHome,
    [string]$SdkRoot
)

# Local, offline Windows build. This script never installs or downloads tools.
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$webRoot = Join-Path $projectRoot 'web'
$androidRoot = Join-Path $webRoot 'android'

$jdkCandidates = @($JavaHome, $env:JAVA_HOME) + @(
    Get-ChildItem -LiteralPath (Join-Path $env:USERPROFILE '.jdks') -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | ForEach-Object FullName
)
$selectedJdk = $jdkCandidates | Where-Object {
    $_ -and (Test-Path -LiteralPath (Join-Path $_ 'bin/java.exe')) -and
    (Test-Path -LiteralPath (Join-Path $_ 'release')) -and
    ((Get-Content -LiteralPath (Join-Path $_ 'release') -Raw) -match 'JAVA_VERSION="21[.+"]')
} | Select-Object -First 1
if (-not $selectedJdk) { throw 'JDK 21 is missing. Supply an existing installation with -JavaHome; no download was attempted.' }

if (-not $SdkRoot) { $SdkRoot = $env:ANDROID_HOME }
if (-not $SdkRoot) { $SdkRoot = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
$aapt2 = Join-Path $SdkRoot 'build-tools/34.0.0/aapt2.exe'
foreach ($required in @($aapt2, (Join-Path $SdkRoot 'platforms/android-35/android.jar'))) {
    if (-not (Test-Path -LiteralPath $required)) { throw "Missing SDK file: $required. No download was attempted." }
}
$capacitorCli = Join-Path $webRoot 'node_modules/@capacitor/cli/bin/capacitor'
if (-not (Test-Path -LiteralPath $capacitorCli)) { throw 'Local npm dependencies are missing. No npm install or download was attempted.' }

# Invoke an already extracted Gradle distribution, so its wrapper cannot download.
$gradleHome = $env:GRADLE_USER_HOME
if (-not $gradleHome) { $gradleHome = Join-Path $env:USERPROFILE '.gradle' }
$wrapper = Get-Content -LiteralPath (Join-Path $androidRoot 'gradle/wrapper/gradle-wrapper.properties') -Raw
if ($wrapper -notmatch 'gradle-([\d.]+)-(bin|all)\.zip') { throw 'Cannot identify the required Gradle version.' }
$gradleVersion = $Matches[1]
$gradleKind = $Matches[2]
$distributionRoot = Join-Path $gradleHome "wrapper/dists/gradle-$gradleVersion-$gradleKind"
$gradle = Get-ChildItem -LiteralPath $distributionRoot -Filter 'gradle.bat' -Recurse -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $gradle) { throw "Gradle $gradleVersion is not cached. No download was attempted." }

$savedJava = $env:JAVA_HOME
$savedCache = $env:GRADLE_RO_DEP_CACHE
$savedNpmOffline = $env:npm_config_offline
try {
    $env:JAVA_HOME = $selectedJdk
    $env:npm_config_offline = 'true'
    $localCache = Join-Path $env:LOCALAPPDATA 'JianZhang/gradle-readonly-cache'
    if (-not $env:GRADLE_RO_DEP_CACHE -and (Test-Path -LiteralPath (Join-Path $localCache 'modules-2'))) {
        $env:GRADLE_RO_DEP_CACHE = $localCache
    }
    $sdkProperty = 'sdk.dir=' + ([IO.Path]::GetFullPath($SdkRoot).Replace('\', '/')) + "`n"
    [IO.File]::WriteAllText((Join-Path $androidRoot 'local.properties'), $sdkProperty, [Text.UTF8Encoding]::new($false))
    Push-Location $webRoot
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Web build failed.' }
        & node.exe $capacitorCli sync android
        if ($LASTEXITCODE -ne 0) { throw 'Capacitor sync failed.' }
    } finally { Pop-Location }
    $buildArgs = @('--offline', '--no-daemon', '--console=plain', '--max-workers=2',
        '-Pandroid.builder.sdkDownload=false', "-Pandroid.aapt2FromMavenOverride=$aapt2")
    # Reuse this project's original local debug key when available; never replace a user's global key.
    $projectKey = Join-Path $env:LOCALAPPDATA 'JianZhang/signing/debug.keystore'
    if (Test-Path -LiteralPath $projectKey) {
        $buildArgs += @("-Pandroid.injected.signing.store.file=$projectKey",
            '-Pandroid.injected.signing.store.password=android',
            '-Pandroid.injected.signing.key.alias=androiddebugkey',
            '-Pandroid.injected.signing.key.password=android')
    }
    Push-Location $androidRoot
    try {
        & $gradle @buildArgs assembleDebug
        if ($LASTEXITCODE -ne 0) { throw 'Offline Android build failed. Inspect missing dependencies; nothing was downloaded.' }
    } finally { Pop-Location }
    Write-Host "APK: $(Join-Path $androidRoot 'app/build/outputs/apk/debug/app-debug.apk')"
} finally {
    $env:JAVA_HOME = $savedJava
    $env:GRADLE_RO_DEP_CACHE = $savedCache
    $env:npm_config_offline = $savedNpmOffline
}
