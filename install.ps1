param(
    [string]$TargetDir = "$env:LOCALAPPDATA\Aether",
    [string]$Repository = "senoeditzz-lang/Aether-V1",
    [string]$Branch = "main",
    [switch]$AddToPath,
    [switch]$Reinstall,
    [switch]$Update
)

$ErrorActionPreference = "Stop"
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {}

$mode = if ($Reinstall) { "Reinstall" } elseif ($Update) { "Update" } else { "Install" }

$localScriptRoot = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$localInstaller = Join-Path $localScriptRoot "host\install_core.ps1"
$tempStage = $null

try {
    if (Test-Path -LiteralPath $localInstaller) {
        $extRoot = $localScriptRoot
        $installerPath = $localInstaller
    } else {
        $tempStage = Join-Path $env:TEMP ("aether_install_" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
        $stageHost = Join-Path $tempStage "host"
        New-Item -ItemType Directory -Path $stageHost -Force | Out-Null

        $rawBase = "https://raw.githubusercontent.com/$Repository/$Branch/host"
        foreach ($fileName in @(
            "install_core.ps1",
            "requirements.txt",
            "aether_cli.py",
            "aether_paths.py",
            "deadframe_ai.py",
            "depth_normal_ai.py",
            "hw_probe.py",
            "interp_ai.py",
            "media_tools.py",
            "model_manager.py",
            "pick_folder.ps1",
            "roto_ai.py",
            "share_tools.py",
            "vocal_ai.py"
        )) {
            $dst = Join-Path $stageHost $fileName
            try {
                Invoke-WebRequest -Uri "$rawBase/$fileName" -OutFile $dst -UseBasicParsing -TimeoutSec 30
            } catch {
                if ($fileName -in @("install_core.ps1", "requirements.txt", "aether_cli.py")) {
                    throw "Failed to download required file '$fileName' from $rawBase : $_"
                }
            }
        }
        $extRoot = $tempStage
        $installerPath = Join-Path $stageHost "install_core.ps1"
    }

    Write-Host "Aether Core Installer ($mode) -> $TargetDir" -ForegroundColor Cyan
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installerPath `
        -Mode $mode `
        -TargetDir $TargetDir `
        -ExtDir $extRoot `
        -Repository $Repository

    if ($LASTEXITCODE -ne 0) {
        throw "install_core.ps1 exited with code $LASTEXITCODE"
    }

    if ($AddToPath) {
        $normBin = [System.IO.Path]::GetFullPath((Join-Path $TargetDir "bin")).TrimEnd('\')
        $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
        $entries = @()
        if ($userPath) {
            $entries = $userPath -split ';' | Where-Object { $_.Trim() -ne '' }
        }
        $already = $entries | Where-Object { $_.TrimEnd('\').ToLowerInvariant() -eq $normBin.ToLowerInvariant() }
        if (-not $already) {
            $newUserPath = (($entries + $normBin) -join ';')
            [Environment]::SetEnvironmentVariable("Path", $newUserPath, "User")
            if ($env:Path -notlike "*$normBin*") {
                $env:Path = "$env:Path;$normBin"
            }
            Write-Host "Added '$normBin' to User PATH." -ForegroundColor Green
        } else {
            Write-Host "'$normBin' is already in User PATH." -ForegroundColor DarkGray
        }
    }

    Write-Host ""
    Write-Host "Done! Run CLI via:" -ForegroundColor Green
    Write-Host "  `"$TargetDir\bin\aether.cmd`" core status"
} finally {
    if ($tempStage -and (Test-Path -LiteralPath $tempStage)) {
        Remove-Item -LiteralPath $tempStage -Recurse -Force -ErrorAction SilentlyContinue
    }
}
