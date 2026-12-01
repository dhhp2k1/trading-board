#requires -Version 5.1

$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'Alpaca configuration requires Windows DPAPI.'
}

$key = $null
$secret = $null
$temporary = $null
try {
    $securityManifest = Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1'
    Import-Module -Name $securityManifest -ErrorAction Stop
    $key = Read-Host -Prompt 'Alpaca API Key ID' -AsSecureString
    $secret = Read-Host -Prompt 'Alpaca API Secret Key' -AsSecureString
    if (!$key -or !$secret -or $key.Length -eq 0 -or $secret.Length -eq 0 -or
            $key.Length -gt 1024 -or $secret.Length -gt 1024) {
        throw 'Both credentials are required.'
    }

    # With no encryption-key argument, Windows PowerShell uses current-user DPAPI.
    $payload = @{
        version = 1
        key = ConvertFrom-SecureString -SecureString $key
        secret = ConvertFrom-SecureString -SecureString $secret
    } | ConvertTo-Json -Compress

    $base = $env:APPDATA
    if (!$base) {
        $base = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.config'
    }
    $directory = Join-Path $base 'TradingBoard'
    [void][IO.Directory]::CreateDirectory($directory)
    $destination = Join-Path $directory 'alpaca.dpapi.json'
    $temporary = Join-Path $directory ([Guid]::NewGuid().ToString('N') + '.tmp')
    [IO.File]::WriteAllText($temporary, $payload, [Text.Encoding]::ASCII)

    # The file is always a complete pair. Retry brief sharing and first-write races.
    for ($attempt = 0; ; $attempt++) {
        try {
            if ([IO.File]::Exists($destination)) {
                [IO.File]::Replace($temporary, $destination, [NullString]::Value)
            } else {
                [IO.File]::Move($temporary, $destination)
            }
            break
        } catch [IO.IOException] {
            if ($attempt -ge 4) { throw }
            Start-Sleep -Milliseconds 50
        }
    }
    Write-Host 'Alpaca credentials saved for this Windows user.'
} catch {
    throw 'Alpaca configuration failed. Enter both credentials and try again.'
} finally {
    if ($temporary -and [IO.File]::Exists($temporary)) {
        try { [IO.File]::Delete($temporary) } catch {}
    }
    if ($key) { $key.Dispose() }
    if ($secret) { $secret.Dispose() }
}
