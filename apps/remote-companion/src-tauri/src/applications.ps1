$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$target = $env:PIMUS_APPLICATION_TARGET
$path = $null
if ([IO.Path]::IsPathRooted($target)) {
    $path = $target
} else {
    $roots = @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths',
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths'
    )
    foreach ($root in $roots) {
        $key = Get-Item -LiteralPath (Join-Path $root $target) -ErrorAction SilentlyContinue
        if ($key) {
            $registered = ([string]$key.GetValue('')).Trim([char]34)
            if ($registered -and (Test-Path -LiteralPath $registered -PathType Leaf)) {
                $path = $registered
                break
            }
        }
    }
    if (!$path) {
        $path = (Get-Command -Name $target -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Path
    }
}
if (!$path -or !(Test-Path -LiteralPath $path -PathType Leaf)) { return }
if ($env:PIMUS_APPLICATION_METADATA -ne '1') {
    [Console]::WriteLine($path)
    return
}

$file = Get-Item -LiteralPath $path
$name = $file.VersionInfo.ProductName
if ([string]::IsNullOrWhiteSpace($name)) { $name = $file.VersionInfo.FileDescription }
if ([string]::IsNullOrWhiteSpace($name)) { $name = $file.BaseName }
$png = $null
try {
    Add-Type -AssemblyName System.Drawing
    $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($file.FullName)
    if ($icon) {
        $image = $icon.ToBitmap()
        $bytes = New-Object System.IO.MemoryStream
        try {
            $image.Save($bytes, [System.Drawing.Imaging.ImageFormat]::Png)
            $png = [Convert]::ToBase64String($bytes.ToArray())
        } finally {
            $bytes.Dispose()
            $image.Dispose()
            $icon.Dispose()
        }
    }
} catch {
    # An unreadable icon still leaves the shortcut usable.
}
[Console]::WriteLine((@{name = $name.Trim(); icon = $png} | ConvertTo-Json -Compress))
