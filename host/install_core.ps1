[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$TargetDir,

    [Parameter(Mandatory = $true)]
    [string]$ExtDir,

    [ValidateSet("Install", "Reinstall", "Relocate", "Update")]
    [string]$Mode = "Install",

    [string]$PreviousCoreDir = "",

    [switch]$DeletePrevious,

    [string]$PythonVersion = "3.14.10",

    [string]$Repository = "senoeditzz-lang/Aether-V1",

    [switch]$SkipReleaseBundle
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Emit-Step {
    param(
        [int]$Pct,
        [string]$Label,
        [string]$Detail = ""
    )
    $clamped = [Math]::Max(0, [Math]::Min(100, $Pct))
    [Console]::Out.WriteLine(("STEP:{0}:{1}:{2}" -f $clamped, $Label, $Detail))
}

function Emit-Log {
    param([string]$Message)
    if ($null -ne $Message) {
        $txt = [string]$Message
        if ($txt.Trim().Length -gt 0) {
            [Console]::Out.WriteLine(("LOG:" + $txt.TrimEnd()))
        }
    }
}

function Format-Size {
    param([long]$Bytes)
    if ($Bytes -lt 1KB) { return "$Bytes B" }
    if ($Bytes -lt 1MB) { return ("{0:N1} KB" -f ($Bytes / 1KB)) }
    if ($Bytes -lt 1GB) { return ("{0:N1} MB" -f ($Bytes / 1MB)) }
    return ("{0:N2} GB" -f ($Bytes / 1GB))
}

function Get-NormPath {
    param([string]$PathValue)
    $full = [System.IO.Path]::GetFullPath($PathValue)
    if ($full.Length -gt 3) {
        $full = $full.TrimEnd("\/")
    }
    return $full
}

function Test-DangerousRoot {
    param([string]$PathValue)
    $norm = (Get-NormPath $PathValue).ToLowerInvariant()
    if ($norm -match '^[a-z]:\\?$') { return $true }
    $protected = @(
        $env:SystemRoot,
        $env:ProgramFiles,
        ${env:ProgramFiles(x86)},
        $env:ProgramData,
        $env:USERPROFILE,
        $env:APPDATA,
        $env:LOCALAPPDATA,
        "C:\Users"
    )
    foreach ($p in $protected) {
        if (-not [string]::IsNullOrWhiteSpace($p)) {
            if ((Get-NormPath $p).ToLowerInvariant() -eq $norm) { return $true }
        }
    }
    return $false
}

function Stop-CoreProcesses {
    param([string]$RootDir)
    if ([string]::IsNullOrWhiteSpace($RootDir) -or -not (Test-Path -LiteralPath $RootDir)) { return }
    $normRoot = (Get-NormPath $RootDir).ToLowerInvariant()
    try {
        $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object {
            $_.Name -in @("python", "pythonw", "ffmpeg", "cloudflared")
        }
        foreach ($pr in $procs) {
            try {
                $exe = $pr.Path
                if ($exe -and $exe.ToLowerInvariant().StartsWith($normRoot)) {
                    Stop-Process -Id $pr.Id -Force -ErrorAction SilentlyContinue
                }
            } catch {}
        }
    } catch {}
    Start-Sleep -Milliseconds 250
}

function Invoke-FileDownload {
    param(
        [string]$Url,
        [string]$DestPath,
        [string]$Label,
        [long]$MinBytes = 1024,
        [int]$BasePct = 0,
        [int]$SpanPct = 0
    )
    $dir = Split-Path -Parent $DestPath
    if (-not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $partPath = $DestPath + ".part"
    if (Test-Path -LiteralPath $partPath) {
        Remove-Item -LiteralPath $partPath -Force -ErrorAction SilentlyContinue
    }

    try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13 } catch {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    }

    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.UserAgent = "Aether-Core-Installer/2.0"
    $req.Timeout = 30000
    $req.ReadWriteTimeout = 60000
    $req.AllowAutoRedirect = $true

    $resp = $req.GetResponse()
    try {
        $total = $resp.ContentLength
        $inStream = $resp.GetResponseStream()
        $outStream = [System.IO.File]::Open($partPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
        try {
            $buffer = New-Object byte[] 131072
            [long]$done = 0
            $sw = [System.Diagnostics.Stopwatch]::StartNew()
            $lastEmitMs = 0
            $lastBytes = 0
            [double]$spdMbps = 0.0
            while (($read = $inStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
                $outStream.Write($buffer, 0, $read)
                $done += $read
                $elapsedMs = $sw.ElapsedMilliseconds
                if ($SpanPct -gt 0 -and ($elapsedMs - $lastEmitMs) -ge 380) {
                    $dtSec = ($elapsedMs - $lastEmitMs) / 1000.0
                    if ($dtSec -gt 0.05) {
                        $inst = (($done - $lastBytes) / 1MB) / $dtSec
                        $spdMbps = if ($spdMbps -le 0) { $inst } else { (0.65 * $spdMbps + 0.35 * $inst) }
                    }
                    $lastEmitMs = $elapsedMs
                    $lastBytes = $done
                    if ($total -gt 0) {
                        $frac = [Math]::Min(1.0, $done / [double]$total)
                        $curPct = [int]($BasePct + ($SpanPct * $frac))
                        Emit-Step $curPct $Label ("{0} / {1} · {2:N1} MB/s" -f (Format-Size $done), (Format-Size $total), $spdMbps)
                    } else {
                        Emit-Step $BasePct $Label ("{0} · {1:N1} MB/s" -f (Format-Size $done), $spdMbps)
                    }
                }
            }
        }
        finally {
            $outStream.Close()
            $inStream.Close()
        }
    }
    finally {
        $resp.Close()
    }

    $fi = Get-Item -LiteralPath $partPath -ErrorAction Stop
    if ($fi.Length -lt $MinBytes) {
        Remove-Item -LiteralPath $partPath -Force -ErrorAction SilentlyContinue
        throw "Downloaded $Label looks incomplete ($($fi.Length) bytes)."
    }

    if (Test-Path -LiteralPath $DestPath) {
        Remove-Item -LiteralPath $DestPath -Force -ErrorAction SilentlyContinue
    }
    Move-Item -LiteralPath $partPath -Destination $DestPath -Force
    Emit-Log ("Downloaded {0} ({1})" -f $Label, (Format-Size $fi.Length))
}

function Invoke-ProcessStreaming {
    param(
        [string]$FilePath,
        [string[]]$Arguments,
        [string]$WorkingDir = ""
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $escapedArgs = @()
    foreach ($a in $Arguments) {
        if ($a -match '[\s"]') {
            $escapedArgs += ('"' + ($a -replace '"', '\"') + '"')
        } else {
            $escapedArgs += $a
        }
    }
    $psi.Arguments = ($escapedArgs -join " ")
    if ($WorkingDir) { $psi.WorkingDirectory = $WorkingDir }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    $null = $proc.Start()

    $outLines = New-Object System.Collections.Generic.List[string]
    while (-not $proc.StandardOutput.EndOfStream) {
        $line = $proc.StandardOutput.ReadLine()
        if ($null -ne $line -and $line.Trim().Length -gt 0) {
            $outLines.Add($line)
            Emit-Log $line
        }
    }
    $errText = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    if (-not [string]::IsNullOrWhiteSpace($errText)) {
        foreach ($el in ($errText -split "`r?`n")) {
            if ($el.Trim().Length -gt 0) { Emit-Log $el }
        }
    }
    if ($proc.ExitCode -ne 0) {
        $tail = if ($errText) { ($errText -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -Last 3) -join " | " } else { "Exit code $($proc.ExitCode)" }
        throw "Command failed ($($proc.ExitCode)): $tail"
    }
    return $outLines
}

function Remove-SafeCoreFolder {
    param([string]$DirPath)
    if ([string]::IsNullOrWhiteSpace($DirPath) -or -not (Test-Path -LiteralPath $DirPath)) { return }
    $norm = Get-NormPath $DirPath
    if (Test-DangerousRoot $norm) { return }
    Stop-CoreProcesses $norm

    $leaf = (Split-Path -Leaf $norm).ToLowerInvariant()
    $hasMarker = (Test-Path -LiteralPath (Join-Path $norm ".aether_core.json")) -or
                 (Test-Path -LiteralPath (Join-Path $norm "venv")) -or
                 (Test-Path -LiteralPath (Join-Path $norm "python"))

    if ($hasMarker -or $leaf -eq "aether" -or $leaf -eq "aethercore" -or $leaf -eq "aether core") {
        Remove-Item -LiteralPath $norm -Recurse -Force -ErrorAction SilentlyContinue
    } else {
        foreach ($sub in @("python", "venv", "bin", "models", "lib_thumbs", "PreviewCache", "Pasted", ".aether_core.json", "core_location.json")) {
            $sp = Join-Path $norm $sub
            if (Test-Path -LiteralPath $sp) {
                Remove-Item -LiteralPath $sp -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

function Copy-DirContents {
    param(
        [string]$SrcDir,
        [string]$DstDir,
        [string[]]$ExcludeTopNames = @()
    )
    if (-not (Test-Path -LiteralPath $SrcDir)) { return }
    if (-not (Test-Path -LiteralPath $DstDir)) {
        New-Item -ItemType Directory -Path $DstDir -Force | Out-Null
    }
    Get-ChildItem -LiteralPath $SrcDir -Force | ForEach-Object {
        $skip = $false
        foreach ($ex in $ExcludeTopNames) {
            if ($_.Name -like $ex) { $skip = $true; break }
        }
        if (-not $skip) {
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $DstDir $_.Name) -Recurse -Force
        }
    }
}

function Write-CoreCliLaunchers {
    param(
        [string]$CoreRoot,
        [string]$ExtRoot
    )
    $coreHost = Join-Path $CoreRoot "host"
    if (-not (Test-Path -LiteralPath $coreHost)) {
        New-Item -ItemType Directory -Path $coreHost -Force | Out-Null
    }
    $extHost = Join-Path $ExtRoot "host"
    if (Test-Path -LiteralPath $extHost) {
        Get-ChildItem -LiteralPath $extHost -File | Where-Object {
            $_.Extension -in @(".py", ".txt", ".ps1")
        } | ForEach-Object {
            $dst = Join-Path $coreHost $_.Name
            if ($_.FullName.ToLowerInvariant() -ne $dst.ToLowerInvariant()) {
                Copy-Item -LiteralPath $_.FullName -Destination $dst -Force
            }
        }
    }
    $coreBin = Join-Path $CoreRoot "bin"
    if (-not (Test-Path -LiteralPath $coreBin)) {
        New-Item -ItemType Directory -Path $coreBin -Force | Out-Null
    }
    foreach ($legacyLauncher in @("aether.cmd", "aether.ps1")) {
        $legacyPath = Join-Path $CoreRoot $legacyLauncher
        if (Test-Path -LiteralPath $legacyPath) {
            Remove-Item -LiteralPath $legacyPath -Force -ErrorAction SilentlyContinue
        }
    }
    $cmdContent = "@echo off`r`n`"%~dp0..\venv\Scripts\python.exe`" `"%~dp0..\host\aether_cli.py`" %*`r`n"
    Set-Content -LiteralPath (Join-Path $coreBin "aether.cmd") -Value $cmdContent -Encoding Ascii
    $ps1Content = "& `"`$PSScriptRoot\..\venv\Scripts\python.exe`" `"`$PSScriptRoot\..\host\aether_cli.py`" @args`r`nexit `$LASTEXITCODE`r`n"
    Set-Content -LiteralPath (Join-Path $coreBin "aether.ps1") -Value $ps1Content -Encoding UTF8
}

function Update-VenvPaths {
    param([string]$CoreRoot)
    $pyvenv = Join-Path $CoreRoot "venv\pyvenv.cfg"
    if (-not (Test-Path -LiteralPath $pyvenv)) { return }
    $pyHome = Join-Path $CoreRoot "python"
    $pyExe = Join-Path $pyHome "python.exe"
    $lines = Get-Content -LiteralPath $pyvenv
    $out = @()
    foreach ($ln in $lines) {
        if ($ln -match '^\s*home\s*=') { $out += "home = $pyHome" }
        elseif ($ln -match '^\s*executable\s*=') { $out += "executable = $pyExe" }
        else { $out += $ln }
    }
    [System.IO.File]::WriteAllText($pyvenv, ($out -join "`r`n") + "`r`n", (New-Object System.Text.UTF8Encoding($false)))
}

function Try-InstallFromReleaseManifest {
    param(
        [string]$CoreRoot,
        [string]$TempDir,
        [string]$RepoSlug
    )
    if ([string]::IsNullOrWhiteSpace($RepoSlug)) { return $null }
    $manifestUrl = "https://github.com/$RepoSlug/releases/latest/download/core-manifest.json"
    try {
        $manifest = Invoke-RestMethod -Uri $manifestUrl -TimeoutSec 6 -Headers @{ "User-Agent" = "Aether-Core-Installer/2.0" }
    } catch {
        return $null
    }
    if (-not $manifest -or -not $manifest.url) { return $null }

    $zipUrl = [string]$manifest.url
    $relVer = if ($manifest.version) { [string]$manifest.version } else { "2.0.0" }
    $zipPath = Join-Path $TempDir "Aether-Core-Windows.zip"
    Emit-Step 20 "Downloading Pre-Built Core ($relVer)" $RepoSlug
    Invoke-FileDownload -Url $zipUrl -DestPath $zipPath -Label "Core Bundle $relVer" -MinBytes 10000000 -BasePct 20 -SpanPct 50

    if ($manifest.sha256) {
        $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $expectedHash = ([string]$manifest.sha256).Trim().ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            throw "Core bundle checksum mismatch (expected $expectedHash, got $actualHash)."
        }
    }

    Emit-Step 74 "Extracting Core Bundle" $CoreRoot
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $coreNorm = [System.IO.Path]::GetFullPath($CoreRoot).TrimEnd('\') + '\'
    $zipArchive = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        foreach ($entry in $zipArchive.Entries) {
            $relEntry = $entry.FullName -replace '/', '\'
            if ([string]::IsNullOrWhiteSpace($relEntry) -or $relEntry.EndsWith('\')) { continue }
            $dstPath = [System.IO.Path]::GetFullPath((Join-Path $CoreRoot $relEntry))
            if (-not $dstPath.StartsWith($coreNorm, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
            $dstParent = Split-Path -Parent $dstPath
            if (-not (Test-Path -LiteralPath $dstParent)) {
                New-Item -ItemType Directory -Path $dstParent -Force | Out-Null
            }
            [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dstPath, $true)
        }
    } finally {
        $zipArchive.Dispose()
    }
    Update-VenvPaths $CoreRoot
    return $relVer
}

$TargetDir = Get-NormPath $TargetDir
$ExtDir = Get-NormPath $ExtDir
if (-not [string]::IsNullOrWhiteSpace($PreviousCoreDir)) {
    $PreviousCoreDir = Get-NormPath $PreviousCoreDir
}

if (Test-DangerousRoot $TargetDir) {
    throw "Refusing to use protected system/root directory '$TargetDir' as Aether Core."
}

$tempRoot = Join-Path $TargetDir ".tmp_install"

try {
    Emit-Step 4 "Preparing Core Folder" $TargetDir
    Stop-CoreProcesses $TargetDir

    if ($Mode -eq "Relocate") {
        if ([string]::IsNullOrWhiteSpace($PreviousCoreDir) -or -not (Test-Path -LiteralPath $PreviousCoreDir)) {
            throw "Source Core folder not found for relocation."
        }
        $prevLow = $PreviousCoreDir.ToLowerInvariant()
        $tgtLow = $TargetDir.ToLowerInvariant()
        if ($prevLow -eq $tgtLow) {
            throw "Destination folder is the same as the current Core folder."
        }
        if ($tgtLow.StartsWith($prevLow + "\") -or $prevLow.StartsWith($tgtLow + "\")) {
            throw "Cannot relocate Core inside itself. Pick an independent folder."
        }
        if (-not (Test-Path -LiteralPath (Join-Path $PreviousCoreDir "python\python.exe"))) {
            throw "Source Core does not contain a standalone python runtime. Run Reinstall Core instead."
        }

        Emit-Step 8 "Stopping Active Core Processes" $PreviousCoreDir
        Stop-CoreProcesses $PreviousCoreDir
        New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

        Emit-Step 18 "Moving Standalone Python" "$PreviousCoreDir -> $TargetDir"
        if (Test-Path -LiteralPath (Join-Path $TargetDir "python")) {
            Remove-Item -LiteralPath (Join-Path $TargetDir "python") -Recurse -Force -ErrorAction SilentlyContinue
        }
        Copy-DirContents -SrcDir (Join-Path $PreviousCoreDir "python") -DstDir (Join-Path $TargetDir "python")

        $pyExe = Join-Path $TargetDir "python\python.exe"
        $pyVerOut = (& $pyExe --version 2>&1) -join " "
        if ($pyVerOut -match '(\d+\.\d+\.\d+)') { $PythonVersion = $Matches[1] }

        Emit-Step 36 "Copying Tools, Models & Caches" $TargetDir
        foreach ($sub in @("bin", "models", "repos", "cache", "lib_thumbs", "Pasted", "PreviewCache")) {
            $srcSub = Join-Path $PreviousCoreDir $sub
            if (Test-Path -LiteralPath $srcSub) {
                Emit-Log "Copying $sub\ -> $TargetDir\$sub"
                Copy-DirContents -SrcDir $srcSub -DstDir (Join-Path $TargetDir $sub)
            }
        }

        Emit-Step 60 "Rebuilding Isolated venv for New Location" "venv\"
        $venvDir = Join-Path $TargetDir "venv"
        $venvPy = Join-Path $venvDir "Scripts\python.exe"
        if (Test-Path -LiteralPath $venvDir) {
            Remove-Item -LiteralPath $venvDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        $null = Invoke-ProcessStreaming -FilePath $pyExe -Arguments @("-m", "venv", $venvDir)

        Emit-Step 74 "Migrating Python Packages" "venv\Lib\site-packages"
        $prevSite = Join-Path $PreviousCoreDir "venv\Lib\site-packages"
        $newSite = Join-Path $venvDir "Lib\site-packages"
        if (Test-Path -LiteralPath $prevSite) {
            Copy-DirContents -SrcDir $prevSite -DstDir $newSite -ExcludeTopNames @("pip", "pip-*", "_virtualenv*")
        }

        Emit-Step 88 "Verifying Relocated Core" "Testing isolated imports"
        $null = Invoke-ProcessStreaming -FilePath $venvPy -Arguments @("-c", "import numpy, PIL, imageio_ffmpeg, yt_dlp; print('CORE_IMPORTS_OK')")

        $nowIso = [DateTime]::UtcNow.ToString("o")
        $markerObj = @{
            version = "2.0.0"
            python = $PythonVersion
            standalone = $true
            coreDir = $TargetDir
            installedAt = $nowIso
        }
        [System.IO.File]::WriteAllText((Join-Path $TargetDir ".aether_core.json"), ($markerObj | ConvertTo-Json -Depth 4) + "`n", (New-Object System.Text.UTF8Encoding($false)))

        $cfgObj = @{
            scope = "user"
            owner = ("{0}\{1}" -f $env:COMPUTERNAME, $env:USERNAME)
            machine = $env:COMPUTERNAME
            coreDir = $TargetDir
            extDir = $ExtDir
            installedAt = $nowIso
        }
        $cfgJson = ($cfgObj | ConvertTo-Json -Depth 4) + "`n"
        try {
            [System.IO.File]::WriteAllText((Join-Path $ExtDir "core_location.json"), $cfgJson, (New-Object System.Text.UTF8Encoding($false)))
        } catch {
            $fallbackPtr = Join-Path (Join-Path ($env:LOCALAPPDATA) "Aether") "core_location.json"
            $fbParent = Split-Path -Parent $fallbackPtr
            if (-not (Test-Path -LiteralPath $fbParent)) { New-Item -ItemType Directory -Path $fbParent -Force | Out-Null }
            [System.IO.File]::WriteAllText($fallbackPtr, $cfgJson, (New-Object System.Text.UTF8Encoding($false)))
        }

        Emit-Step 95 "Cleaning Up Previous Core Folder" $PreviousCoreDir
        Remove-SafeCoreFolder $PreviousCoreDir

        Write-CoreCliLaunchers -CoreRoot $TargetDir -ExtRoot $ExtDir

        Emit-Step 100 "Core Relocated & Ready" $TargetDir
        $resultJson = (@{
            ok = $true
            coreDir = $TargetDir
            python = $PythonVersion
            venvPy = $venvPy
            mode = $Mode
        } | ConvertTo-Json -Compress)
        Write-Output ("DONE_CORE:" + $resultJson)
        return
    }

    if ($Mode -eq "Reinstall" -and (Test-Path -LiteralPath $TargetDir)) {
        Emit-Step 8 "Removing Existing Core" $TargetDir
        Emit-Log "Deleting existing Core at $TargetDir"
        Remove-SafeCoreFolder $TargetDir
    }

    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $TargetDir "bin") -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $TargetDir "models") -Force | Out-Null
    New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

    if ($Mode -eq "Update") {
        Stop-CoreProcesses $TargetDir
    }

    $bundleVersion = $null
    if (-not $SkipReleaseBundle -and ($Mode -in @("Install", "Reinstall", "Update"))) {
        $rawVer = Try-InstallFromReleaseManifest -CoreRoot $TargetDir -TempDir $tempRoot -RepoSlug $Repository
        if ($rawVer -is [System.Array]) {
            $rawVer = @($rawVer | Where-Object { $_ -and ([string]$_) -notmatch '^(STEP|LOG|DONE_CORE):' }) | Select-Object -Last 1
        }
        if ($rawVer) {
            $bundleVersion = [string]$rawVer
        }
    }

    $venvDir = Join-Path $TargetDir "venv"
    $venvPy = Join-Path $venvDir "Scripts\python.exe"

    if (-not $bundleVersion) {

    # Step 2: Standalone Python (NuGet package -> completely isolated from host PC Python)
    $pyDir = Join-Path $TargetDir "python"
    $pyExe = Join-Path $pyDir "python.exe"

    if (-not (Test-Path -LiteralPath $pyExe)) {
        Emit-Step 12 "Resolving Standalone Python" "Python 3.14 x64"
        $resolvedVer = $PythonVersion
        try {
            $idx = Invoke-RestMethod -Uri "https://api.nuget.org/v3-flatcontainer/python/index.json" -TimeoutSec 12 -Headers @{ "User-Agent" = "Aether-Core-Installer/2.0" }
            $stable314 = @($idx.versions | Where-Object { $_ -match '^3\.14\.\d+$' }) | Select-Object -Last 1
            if ($stable314) { $resolvedVer = $stable314 }
        } catch {
            Emit-Log "NuGet index lookup fell back to pinned Python $resolvedVer"
        }

        $nupkgUrl = "https://api.nuget.org/v3-flatcontainer/python/$resolvedVer/python.$resolvedVer.nupkg"
        $nupkgPath = Join-Path $tempRoot "python.$resolvedVer.nupkg"
        $nupkgUnpack = Join-Path $tempRoot "py_unpack"

        Emit-Step 15 "Downloading Standalone Python" "v$resolvedVer"
        Invoke-FileDownload -Url $nupkgUrl -DestPath $nupkgPath -Label "Standalone Python $resolvedVer" -MinBytes 10000000 -BasePct 15 -SpanPct 17

        Emit-Step 34 "Extracting Standalone Python" "Installing to python\"
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [System.IO.Compression.ZipFile]::ExtractToDirectory($nupkgPath, $nupkgUnpack)

        $toolsDir = Join-Path $nupkgUnpack "tools"
        if (-not (Test-Path -LiteralPath (Join-Path $toolsDir "python.exe"))) {
            throw "Extracted Python archive did not contain tools\python.exe."
        }
        if (Test-Path -LiteralPath $pyDir) {
            Remove-Item -LiteralPath $pyDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        New-Item -ItemType Directory -Path $pyDir -Force | Out-Null
        Get-ChildItem -LiteralPath $toolsDir -Force | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination $pyDir -Recurse -Force
        }
        $PythonVersion = $resolvedVer
    } else {
        Emit-Step 36 "Standalone Python Ready" $pyExe
    }

    $pyVerOut = (& $pyExe --version 2>&1) -join " "
    Emit-Log "Standalone runtime: $pyVerOut"
    if ($pyVerOut -match '(\d+\.\d+\.\d+)') {
        $PythonVersion = $Matches[1]
    }

    # Step 3: Isolated Virtual Environment
    $venvDir = Join-Path $TargetDir "venv"
    $venvPy = Join-Path $venvDir "Scripts\python.exe"
    if ($Mode -eq "Reinstall" -or -not (Test-Path -LiteralPath $venvPy)) {
        Emit-Step 42 "Creating Virtual Environment" "venv\"
        if (Test-Path -LiteralPath $venvDir) {
            Remove-Item -LiteralPath $venvDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        $null = Invoke-ProcessStreaming -FilePath $pyExe -Arguments @("-m", "venv", $venvDir)
    }

    if (-not (Test-Path -LiteralPath $venvPy)) {
        throw "Failed to create virtual environment at $venvDir"
    }

    Emit-Step 50 "Upgrading pip in Core venv" "python -m pip"
    $null = Invoke-ProcessStreaming -FilePath $venvPy -Arguments @("-m", "pip", "install", "--no-cache-dir", "--upgrade", "pip", "--no-warn-script-location")

    # Step 4: Install Aether AI & Media dependencies
    $reqFile = Join-Path $ExtDir "host\requirements.txt"
    if (-not (Test-Path -LiteralPath $reqFile)) {
        throw "Missing host\requirements.txt at $reqFile"
    }
    Emit-Step 58 "Installing Base Core Packages" "numpy, Pillow, yt-dlp, ffmpeg"
    $null = Invoke-ProcessStreaming -FilePath $venvPy -Arguments @("-m", "pip", "install", "--no-cache-dir", "--no-warn-script-location", "-r", $reqFile)

    # Move bundled ffmpeg into <TargetDir>\bin\ffmpeg.exe and remove duplicate in site-packages
    Emit-Step 74 "Configuring FFmpeg Binary" "bin\ffmpeg.exe"
    $binDir = Join-Path $TargetDir "bin"
    $targetFf = Join-Path $binDir "ffmpeg.exe"
    $imgBinDir = Join-Path $venvDir "Lib\site-packages\imageio_ffmpeg\binaries"
    if (Test-Path -LiteralPath $imgBinDir) {
        $ffSrc = Get-ChildItem -LiteralPath $imgBinDir -Filter "ffmpeg*.exe" | Select-Object -First 1
        if ($ffSrc) {
            Copy-Item -LiteralPath $ffSrc.FullName -Destination $targetFf -Force
            Get-ChildItem -LiteralPath $imgBinDir -Filter "ffmpeg*.exe" | Remove-Item -Force -ErrorAction SilentlyContinue
            Emit-Log "Installed FFmpeg -> $targetFf (removed duplicate from site-packages)"
        }
    }

    # Step 5: Tools & AI Models (migrate valid cached files from previous Core on Install move, or download missing)
    $modelsDir = Join-Path $TargetDir "models"
    if ($Mode -eq "Install" -and -not [string]::IsNullOrWhiteSpace($PreviousCoreDir) -and ($PreviousCoreDir.ToLowerInvariant() -ne $TargetDir.ToLowerInvariant())) {
        if (Test-Path -LiteralPath $PreviousCoreDir) {
            Emit-Step 77 "Migrating Cached Models & Tools" $PreviousCoreDir
            foreach ($pair in @(
                @{ Rel = "bin\cloudflared.exe"; Min = 1000000 },
                @{ Rel = "models\rife49_ens.onnx"; Min = 100000 },
                @{ Rel = "models\rife_v425lite.onnx"; Min = 100000 },
                @{ Rel = "models\Kim_Vocal_2.onnx"; Min = 100000 },
                @{ Rel = "models\nsnet2-20ms-48k-baseline.onnx"; Min = 100000 }
            )) {
                $srcAsset = Join-Path $PreviousCoreDir $pair.Rel
                $dstAsset = Join-Path $TargetDir $pair.Rel
                if ((Test-Path -LiteralPath $srcAsset) -and -not (Test-Path -LiteralPath $dstAsset)) {
                    $fi = Get-Item -LiteralPath $srcAsset -ErrorAction SilentlyContinue
                    if ($fi -and $fi.Length -ge $pair.Min) {
                        Copy-Item -LiteralPath $srcAsset -Destination $dstAsset -Force
                        Emit-Log "Copied $($pair.Rel) from previous Core"
                    }
                }
            }
        }
    }

    Emit-Log "Heavy AI models and Cloudflared download on-demand on first use."

    # Step 6: Verify imports & write markers
    } else {
        $pyVerOut = (& $venvPy --version 2>&1) -join " "
        if ($pyVerOut -match '(\d+\.\d+\.\d+)') {
            $PythonVersion = $Matches[1]
        }
    }

    Emit-Step 98 "Verifying Core Environment" "Testing isolated Python imports"
    $null = Invoke-ProcessStreaming -FilePath $venvPy -Arguments @("-c", "import numpy, PIL, imageio_ffmpeg, yt_dlp; print('CORE_IMPORTS_OK')")

    $nowIso = [DateTime]::UtcNow.ToString("o")
    $markerObj = @{
        version = if ($bundleVersion) { $bundleVersion } else { "2.0.0" }
        python = $PythonVersion
        standalone = $true
        coreDir = $TargetDir
        installedAt = $nowIso
    }
    Write-CoreCliLaunchers -CoreRoot $TargetDir -ExtRoot $ExtDir

    $markerPath = Join-Path $TargetDir ".aether_core.json"
    [System.IO.File]::WriteAllText($markerPath, ($markerObj | ConvertTo-Json -Depth 4) + "`n", (New-Object System.Text.UTF8Encoding($false)))

    $cfgObj = @{
        scope = "user"
        owner = ("{0}\{1}" -f $env:COMPUTERNAME, $env:USERNAME)
        machine = $env:COMPUTERNAME
        coreDir = $TargetDir
        extDir = $ExtDir
        installedAt = $nowIso
    }
    $cfgJson = ($cfgObj | ConvertTo-Json -Depth 4) + "`n"
    try {
        [System.IO.File]::WriteAllText((Join-Path $ExtDir "core_location.json"), $cfgJson, (New-Object System.Text.UTF8Encoding($false)))
    } catch {
        $fallbackPtr = Join-Path (Join-Path ($env:LOCALAPPDATA) "Aether") "core_location.json"
        $fbParent = Split-Path -Parent $fallbackPtr
        if (-not (Test-Path -LiteralPath $fbParent)) {
            New-Item -ItemType Directory -Path $fbParent -Force | Out-Null
        }
        [System.IO.File]::WriteAllText($fallbackPtr, $cfgJson, (New-Object System.Text.UTF8Encoding($false)))
    }

    if ($DeletePrevious -and -not [string]::IsNullOrWhiteSpace($PreviousCoreDir) -and ($PreviousCoreDir.ToLowerInvariant() -ne $TargetDir.ToLowerInvariant())) {
        Emit-Step 99 "Removing Old Core Folder" $PreviousCoreDir
        Remove-SafeCoreFolder $PreviousCoreDir
    }

    Emit-Step 100 "Core Installed & Ready" $TargetDir
    $resultJson = (@{
        ok = $true
        coreDir = $TargetDir
        python = $PythonVersion
        venvPy = $venvPy
        mode = $Mode
    } | ConvertTo-Json -Compress)
    Write-Output ("DONE_CORE:" + $resultJson)
}
finally {
    if ($tempRoot -and (Test-Path -LiteralPath $tempRoot)) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
