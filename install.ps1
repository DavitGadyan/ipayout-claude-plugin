# ipayout - first-time setup for Windows.
# The Claude app needs Git before it can add the plugin's marketplace, and the plugin needs Node.js 20 or later.
# The plugin cannot install them itself (it is not on the computer yet), so this script does: it installs what is
# missing with winget, then adds the plugin when the `claude` command is available. Safe to run again.
#
# Run in PowerShell (Start menu -> type PowerShell -> Enter), paste this line, press Enter:
#   irm https://raw.githubusercontent.com/DavitGadyan/ipayout-claude-plugin/main/install.ps1 | iex
#
# Works in Windows PowerShell 5.1 and PowerShell 7. No administrator window needed: Windows asks for permission
# when an installer needs it.

function Install-Ipayout {
  $Marketplace = 'DavitGadyan/ipayout-claude-plugin'
  $MarketplaceName = 'ipayout-tools'
  $PluginId = 'ipayout@ipayout-tools'
  $MinNode = 20
  $GitId = 'Git.Git'
  $NodeId = 'OpenJS.NodeJS.LTS'

  function Say([string]$Text) { Write-Host "ipayout: $Text" }
  function Ok([string]$Text) { Write-Host "  OK  $Text" -ForegroundColor Green }
  function Warn([string]$Text) { Write-Host "  !   $Text" -ForegroundColor Yellow }
  function Test-Command([string]$Name) { [bool](Get-Command $Name -ErrorAction SilentlyContinue) }
  # programs installed a moment ago are on the PATH stored in Windows, not yet in this window's copy
  function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$machine;$user"
  }
  function Get-NodeMajor {
    if (-not (Test-Command 'node')) { return 0 }
    $v = (& node --version 2>$null | Out-String).Trim()
    if ($v -match '^v(\d+)\.') { return [int]$Matches[1] }
    return 0
  }
  function Install-Package([string]$Id, [string]$What) {
    Say "Installing $What - Windows may ask for permission; click Yes."
    $listed = (& winget list --id $Id --exact --accept-source-agreements 2>$null | Out-String)
    if ($listed -match [regex]::Escape($Id)) {
      & winget upgrade --id $Id --exact --source winget --accept-package-agreements --accept-source-agreements --silent
    } else {
      & winget install --id $Id --exact --source winget --accept-package-agreements --accept-source-agreements --silent
    }
    Update-SessionPath
  }

  Say 'Checking this computer: Git, and Node.js 20 or later.'
  $needGit = -not (Test-Command 'git')
  $nodeMajor = Get-NodeMajor
  $needNode = $nodeMajor -lt $MinNode
  if (-not $needGit) { Ok ('Git: ' + (& git --version | Out-String).Trim()) }
  if (-not $needNode) { Ok ('Node.js: ' + (& node --version | Out-String).Trim()) }
  elseif ($nodeMajor -gt 0) { Warn "Node.js $nodeMajor is too old - ipayout needs $MinNode or later." }

  if (($needGit -or $needNode) -and -not (Test-Command 'winget')) {
    Warn 'winget (App Installer) is not on this computer, so this script cannot install the programs itself.'
    Write-Host '      Install them from these pages (they open now), keep the default options, then run this command again:'
    if ($needGit) { Write-Host '      Git:     https://git-scm.com/download/win'; Start-Process 'https://git-scm.com/download/win' }
    if ($needNode) { Write-Host '      Node.js: https://nodejs.org/en/download  (the LTS Windows Installer, .msi)'; Start-Process 'https://nodejs.org/en/download' }
    Write-Host '      A company computer where you cannot install programs? Ask IT to install Git and Node.js LTS.'
    return
  }

  $failed = $false
  if ($needGit) {
    Install-Package $GitId 'Git'
    if (Test-Command 'git') { Ok ('Git: ' + (& git --version | Out-String).Trim()) }
    else { Warn 'Git did not install. No permission to install programs? Ask IT to install Git (winget id Git.Git).'; $failed = $true }
  }
  if ($needNode) {
    Install-Package $NodeId 'Node.js LTS'
    $nodeMajor = Get-NodeMajor
    if ($nodeMajor -ge $MinNode) { Ok ('Node.js: ' + (& node --version | Out-String).Trim()) }
    else { Warn 'Node.js 20 or later did not install. Ask IT to install Node.js LTS (winget id OpenJS.NodeJS.LTS).'; $failed = $true }
  }
  if ($failed) { return }

  # Claude Code in a terminal or VS Code has the `claude` command: add the plugin now. The desktop app adds it in
  # its Plugins screen (step 2 below).
  $added = $false
  if (Test-Command 'claude') {
    Say 'Adding the ipayout plugin to Claude Code.'
    $markets = (& claude plugin marketplace list 2>&1 | Out-String)
    if ($markets -notmatch [regex]::Escape($MarketplaceName)) { & claude plugin marketplace add $Marketplace }
    & claude plugin install $PluginId
    if ($LASTEXITCODE -eq 0) { Ok 'ipayout plugin installed'; $added = $true }
    else { Warn 'The plugin was not added here - add it in Claude (step 2).' }
  }

  Write-Host ''
  Say 'Done. Next:'
  Write-Host '  1. Quit Claude completely and open it again (it finds Git and Node.js only after that):'
  Write-Host '     desktop app - right-click the Claude icon near the clock -> Quit; terminal or VS Code - close and reopen it.'
  if ($added) {
    Write-Host "  2. ipayout is installed. Desktop app: if it is not under Plugins, add it there: Add marketplace -> $Marketplace."
  } else {
    Write-Host "  2. Desktop app: Code tab -> + -> Plugins -> Add marketplace -> $Marketplace -> install ipayout."
    Write-Host "     Terminal or VS Code: /plugin marketplace add $Marketplace, then /plugin install $PluginId"
  }
  Write-Host '  3. Type /ipayout:start - Claude sets up the rest (your Azure DevOps organization, the browser extension).'
}

Install-Ipayout
