# make remote-install on Windows: build the NSIS installer, stop the running
# copy, install it silently for this user, and open it. Run from the
# repository root; Windows PowerShell 5.1 is enough.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$productName = 'Pimus Remote'
$executable = 'pimus-remote.exe'
$prerequisites = 'https://v2.tauri.app/start/prerequisites/'

# One install at a time, as lockf does on macOS: a second run fails rather
# than waits, so two builds never race for the same target directory.
$lock = New-Object System.Threading.Mutex($false, 'Local\PimusRemoteInstall')
if (-not $lock.WaitOne(0)) {
    throw 'Another make remote-install is already running.'
}

function Invoke-Checked {
    param([string] $Command, [string[]] $Arguments)
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Command $($Arguments -join ' ') failed with exit code $LASTEXITCODE"
    }
}

function Get-RunningRemote {
    Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($executable)) -ErrorAction SilentlyContinue
}

try {
    # rustup installs here and a shell opened before it ran does not see it yet.
    $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
    if (($env:Path -split ';') -notcontains $cargoBin) {
        $env:Path = "$env:Path;$cargoBin"
    }
    if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
        throw "Rust is not installed. Install the Tauri prerequisites first: $prerequisites"
    }
    # The MSVC Rust toolchain links with Visual Studio's C++ build tools.
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $buildTools = if (Test-Path $vswhere) {
        & $vswhere -products '*' -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    }
    if (-not $buildTools) {
        throw "The Visual Studio C++ build tools are not installed. Install the Tauri prerequisites first: $prerequisites"
    }

    if (-not (Test-Path 'apps\remote-companion\node_modules\.bin\tauri.cmd')) {
        Invoke-Checked pnpm @('install', '--frozen-lockfile')
    }
    Invoke-Checked pnpm @('--filter', 'pimus-remote-companion', 'tauri', 'build', '--bundles', 'nsis', '--', '--locked')

    $targetDir = if ($env:CARGO_TARGET_DIR) {
        if ([IO.Path]::IsPathRooted($env:CARGO_TARGET_DIR)) { $env:CARGO_TARGET_DIR }
        else { Join-Path 'apps\remote-companion\src-tauri' $env:CARGO_TARGET_DIR }
    } else {
        'apps\remote-companion\src-tauri\target'
    }
    $installer = Get-ChildItem (Join-Path $targetDir 'release\bundle\nsis') -Filter '*-setup.exe' |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $installer) {
        throw "The build left no installer under $targetDir\release\bundle\nsis."
    }

    # The tray app has no window to close, so ask it to exit the way Task
    # Manager's End task does, and force it only if it is still there.
    if (Get-RunningRemote) {
        & taskkill.exe /IM $executable | Out-Null
        $remaining = 10
        while ((Get-RunningRemote) -and $remaining -gt 0) {
            Start-Sleep -Seconds 1
            $remaining--
        }
        if (Get-RunningRemote) {
            Get-RunningRemote | Stop-Process -Force
            Start-Sleep -Seconds 1
        }
        if (Get-RunningRemote) {
            throw "$productName is still running. Quit it from the tray and retry make remote-install."
        }
    }

    # /S installs silently for the current user, over any earlier version.
    $setup = Start-Process -FilePath $installer.FullName -ArgumentList '/S' -Wait -PassThru
    if ($setup.ExitCode -ne 0) {
        throw "$($installer.Name) failed with exit code $($setup.ExitCode)"
    }

    $uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$productName"
    $installDir = (Get-ItemProperty -Path $uninstallKey -Name InstallLocation -ErrorAction SilentlyContinue).InstallLocation
    if (-not $installDir) {
        $installDir = Join-Path $env:LOCALAPPDATA $productName
    }
    $installed = Join-Path $installDir.Trim('"') $executable
    if (-not (Test-Path $installed)) {
        throw "The installer finished but $installed is missing."
    }
    Start-Process -FilePath $installed
    Write-Host "Installed and opened $installed"
}
finally {
    $lock.ReleaseMutex()
    $lock.Dispose()
}
