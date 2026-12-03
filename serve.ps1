param(
    [int]$Port = 8000
)

$ErrorActionPreference = 'Stop'
$Root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$Listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$MimeTypes = @{
    '.html' = 'text/html; charset=utf-8'
    '.htm'  = 'text/html; charset=utf-8'
    '.js'   = 'text/javascript; charset=utf-8'
    '.mjs'  = 'text/javascript; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.svg'  = 'image/svg+xml'
    '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg'
    '.jpeg' = 'image/jpeg'
    '.webp' = 'image/webp'
    '.ico'  = 'image/x-icon'
    '.txt'  = 'text/plain; charset=utf-8'
    '.wasm' = 'application/wasm'
}

try {
    $Listener.Start()
    $Address = "http://127.0.0.1:$Port/"
    Write-Host "METRO CITY is running at $Address" -ForegroundColor Green
    Write-Host 'Keep this window open while using the project. Press Ctrl+C to stop.'
    Start-Process $Address

    while ($true) {
        $Client = $Listener.AcceptTcpClient()
        try {
            $Stream = $Client.GetStream()
            $Reader = [System.IO.StreamReader]::new($Stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
            $RequestLine = $Reader.ReadLine()
            if ([string]::IsNullOrWhiteSpace($RequestLine)) {
                $Client.Close()
                continue
            }

            while (($Header = $Reader.ReadLine()) -ne $null -and $Header -ne '') { }
            $Parts = $RequestLine -split ' ', 3
            $Method = if ($Parts.Count -ge 1) { $Parts[0] } else { 'GET' }
            $UrlPath = if ($Parts.Count -ge 2) { ($Parts[1] -split '\?', 2)[0] } else { '/' }

            if ($Method -ne 'GET' -and $Method -ne 'HEAD') {
                $Body = [System.Text.Encoding]::UTF8.GetBytes('Method Not Allowed')
                $Status = '405 Method Not Allowed'
                $ContentType = 'text/plain; charset=utf-8'
            } else {
                $Relative = [System.Uri]::UnescapeDataString($UrlPath.TrimStart('/').Replace('/', [System.IO.Path]::DirectorySeparatorChar))
                if ([string]::IsNullOrWhiteSpace($Relative)) { $Relative = 'index.html' }
                $FilePath = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($Root, $Relative))
                $RootPrefix = $Root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar

                if (-not ($FilePath.Equals($Root, [System.StringComparison]::OrdinalIgnoreCase) -or $FilePath.StartsWith($RootPrefix, [System.StringComparison]::OrdinalIgnoreCase))) {
                    $Status = '403 Forbidden'
                    $Body = [System.Text.Encoding]::UTF8.GetBytes('Forbidden')
                    $ContentType = 'text/plain; charset=utf-8'
                } elseif (Test-Path -LiteralPath $FilePath -PathType Container) {
                    $FilePath = Join-Path $FilePath 'index.html'
                    if (Test-Path -LiteralPath $FilePath -PathType Leaf) {
                        $Status = '200 OK'
                        $Body = [System.IO.File]::ReadAllBytes($FilePath)
                        $Extension = [System.IO.Path]::GetExtension($FilePath).ToLowerInvariant()
                        $ContentType = $MimeTypes[$Extension]
                        if (-not $ContentType) { $ContentType = 'application/octet-stream' }
                    } else {
                        $Status = '404 Not Found'
                        $Body = [System.Text.Encoding]::UTF8.GetBytes('Not Found')
                        $ContentType = 'text/plain; charset=utf-8'
                    }
                } elseif (Test-Path -LiteralPath $FilePath -PathType Leaf) {
                    $Status = '200 OK'
                    $Body = [System.IO.File]::ReadAllBytes($FilePath)
                    $Extension = [System.IO.Path]::GetExtension($FilePath).ToLowerInvariant()
                    $ContentType = $MimeTypes[$Extension]
                    if (-not $ContentType) { $ContentType = 'application/octet-stream' }
                } else {
                    $Status = '404 Not Found'
                    $Body = [System.Text.Encoding]::UTF8.GetBytes('Not Found')
                    $ContentType = 'text/plain; charset=utf-8'
                }
            }

            $Head = "HTTP/1.1 $Status`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nConnection: close`r`nCache-Control: no-store`r`nAccess-Control-Allow-Origin: *`r`n`r`n"
            $HeadBytes = [System.Text.Encoding]::ASCII.GetBytes($Head)
            $Stream.Write($HeadBytes, 0, $HeadBytes.Length)
            if ($Method -ne 'HEAD' -and $Body.Length -gt 0) {
                $Stream.Write($Body, 0, $Body.Length)
            }
            $Stream.Flush()
        } catch {
            Write-Warning $_.Exception.Message
        } finally {
            if ($Client) { $Client.Close() }
        }
    }
} finally {
    $Listener.Stop()
}
