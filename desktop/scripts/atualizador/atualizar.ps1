# Troca o app.asar do FubasCord instalado pelo que esta nesta pasta.
# Uso: atualizar.ps1 [-Desfazer] [-Pasta "C:\caminho\FubasCord"]
# (sem acentos de proposito: o PowerShell 5.1 le o arquivo como ANSI)
param([string]$Pasta, [switch]$Desfazer)
$ErrorActionPreference = 'Stop'

function Find-FubasCord {
  $keys = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
          'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
  $found = Get-ItemProperty $keys -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -like 'FubasCord*' -and $_.UninstallString -match '^"([^"]+)"' } |
    ForEach-Object { if ($_.UninstallString -match '^"([^"]+)"') { Split-Path $Matches[1] } }
  @($found) + "$env:ProgramFiles\FubasCord", "$env:LOCALAPPDATA\Programs\FubasCord" |
    Where-Object { $_ -and (Test-Path "$_\resources\app.asar") } | Select-Object -First 1
}

function Test-Writable($dir) {
  $probe = Join-Path $dir ('teste-' + [guid]::NewGuid())
  try { [IO.File]::WriteAllText($probe, ''); Remove-Item $probe; $true } catch { $false }
}

try {
  if (-not $Pasta) { $Pasta = Find-FubasCord }
  if (-not $Pasta -or -not (Test-Path "$Pasta\FubasCord.exe")) { throw 'Nao achei o FubasCord instalado neste PC.' }
  $resources = Join-Path $Pasta 'resources'
  $target = Join-Path $resources 'app.asar'
  $backup = "$target.bak"
  $new = Join-Path $PSScriptRoot 'app.asar'

  if (Get-Process FubasCord -ErrorAction SilentlyContinue | Where-Object { -not $_.Path -or $_.Path -eq "$Pasta\FubasCord.exe" }) {
    throw 'O FubasCord esta aberto. Feche e rode de novo.'
  }
  if ($Desfazer -and -not (Test-Path $backup)) { throw 'Nao ha copia do arquivo antigo para voltar.' }
  if (-not $Desfazer -and -not (Test-Path $new)) { throw 'O app.asar novo precisa estar na mesma pasta deste script.' }

  # Em "Arquivos de Programas" o Windows exige administrador: pede permissao e continua la
  if (-not (Test-Writable $resources)) {
    $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')
    if ($admin) { throw "Sem permissao para gravar em $resources" }
    Write-Host 'O Windows vai pedir permissao de administrador...'
    $a = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Pasta `"$Pasta`""
    if ($Desfazer) { $a += ' -Desfazer' }
    $p = Start-Process powershell.exe -ArgumentList $a -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw 'A troca nao foi concluida.' }
  } elseif ($Desfazer) {
    Copy-Item $backup $target -Force
    Remove-Item $backup
  } else {
    if (-not (Test-Path $backup)) { Copy-Item $target $backup }
    Copy-Item $new $target -Force
  }

  if (-not $Desfazer -and (Get-FileHash $new).Hash -ne (Get-FileHash $target).Hash) { throw 'O arquivo instalado nao confere com o novo.' }
  if ($Desfazer) { Write-Host "Pronto: versao anterior restaurada em $Pasta" -ForegroundColor Green }
  else { Write-Host "Pronto: FubasCord atualizado em $Pasta" -ForegroundColor Green }
} catch {
  Write-Host "ERRO: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
