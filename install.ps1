# ipayout - first-time setup for Windows.
# The Claude app needs Git before it can add the plugin's marketplace, and the plugin needs Node.js 20 or later.
# The plugin cannot install them itself (it is not on the computer yet), so this script does: it installs what is
# missing with winget, downloads Microsoft's Azure DevOps MCP server once, adds the plugin when the `claude` command
# is available, and opens the Claude browser extension in Edge or Chrome. Safe to run again.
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
  $AdoPackage = '@azure-devops/mcp@2.11.1'
  $ExtensionId = 'fcoeoabgfenejglbffodgkkbkcdhcgfn'
  $StoreUrl = "https://chromewebstore.google.com/detail/claude/$ExtensionId"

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

  # Microsoft's Azure DevOps MCP server, downloaded now: Claude Code gives a server about 30 seconds to start, and a
  # first download cut off there leaves npm's folder broken. A broken folder from earlier is moved aside (not deleted).
  $sha = [System.Security.Cryptography.SHA512]::Create()
  $hash = (-join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($AdoPackage)) | ForEach-Object { $_.ToString('x2') })).Substring(0, 16)
  $npmCache = $env:npm_config_cache
  if (-not $npmCache) { $npmCache = Join-Path $env:LOCALAPPDATA 'npm-cache' }
  $npxDir = Join-Path (Join-Path $npmCache '_npx') $hash
  if ((Test-Path $npxDir) -and -not (Test-Path (Join-Path $npxDir 'package.json'))) {
    $aside = "$npxDir.broken-" + (Get-Date -Format 'yyyyMMddHHmmss')
    Rename-Item -Path $npxDir -NewName (Split-Path $aside -Leaf) -ErrorAction SilentlyContinue
    Warn "Moved a broken earlier download aside: $aside"
  }
  Say "Downloading Microsoft's Azure DevOps MCP server (first time: up to a minute)."
  $null = (& npx.cmd -y $AdoPackage --help 2>&1 | Out-String)
  if ($LASTEXITCODE -eq 0) { Ok "Azure DevOps MCP server: $AdoPackage" }
  else { Warn 'The download did not finish - /ipayout:setup tries again. A company proxy? Ask IT to allow npm (registry.npmjs.org).' }

  # Claude Code in a terminal or VS Code has the `claude` command: add the plugin now. The desktop app adds it in
  # its Plugins screen (step 2 below).
  $added = $false
  if (Test-Command 'claude') {
    $markets = (& claude plugin marketplace list 2>&1 | Out-String)
    $plugins = (& claude plugin list 2>&1 | Out-String)
    if ($plugins -match [regex]::Escape($PluginId)) {
      Say 'Updating the ipayout plugin to the newest version.'
      & claude plugin marketplace update $MarketplaceName
      & claude plugin update $PluginId
    } else {
      Say 'Adding the ipayout plugin to Claude Code.'
      if ($markets -notmatch [regex]::Escape($MarketplaceName)) { & claude plugin marketplace add $Marketplace }
      & claude plugin install $PluginId
    }
    if ($LASTEXITCODE -eq 0) { Ok 'ipayout plugin installed and up to date'; $added = $true }
    else { Warn 'The plugin was not added here - add it in Claude (step 2).' }
  }

  # The Claude browser extension: ipayout reads Azure DevOps in your signed-in browser through it. A browser only lets
  # a person add an extension, so this opens its page in the right browser and waits until it is there.
  $browsers = @(
    @{ Name = 'Microsoft Edge'; Exe = 'msedge'; Dir = (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data') },
    @{ Name = 'Google Chrome'; Exe = 'chrome'; Dir = (Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data') },
    @{ Name = 'Brave'; Exe = 'brave'; Dir = (Join-Path $env:LOCALAPPDATA 'BraveSoftware\Brave-Browser\User Data') }
  )
  function Test-Extension($Browser) {
    if (-not (Test-Path $Browser.Dir)) { return $false }
    $profiles = Get-ChildItem -Path $Browser.Dir -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'Default' -or $_.Name -match '^Profile \d+$' }
    foreach ($p in $profiles) { if (Test-Path (Join-Path $p.FullName "Extensions\$ExtensionId")) { return $true } }
    return $false
  }
  $found = @($browsers | Where-Object { Test-Path $_.Dir })
  $with = @($found | Where-Object { Test-Extension $_ })
  $extension = $with.Count -gt 0
  if ($extension) { Ok ('Claude extension: in ' + (($with | ForEach-Object { $_.Name }) -join ', ')) }
  elseif ($env:IPAYOUT_INSTALL_EXTENSION -eq 'off') { Warn 'Claude extension: skipped (IPAYOUT_INSTALL_EXTENSION=off).' }
  else {
    if ($found.Count -eq 0) { $found = @($browsers[0]) } # Edge comes with Windows
    $pick = $found[0]
    if ($found.Count -gt 1) {
      Write-Host '  Which browser do you use for Azure DevOps?'
      for ($i = 0; $i -lt $found.Count; $i++) { Write-Host ('    [{0}] {1}' -f ($i + 1), $found[$i].Name) }
      $answer = Read-Host '  Number (Enter = 1)'
      $n = 0
      if ([int]::TryParse($answer, [ref]$n) -and $n -ge 1 -and $n -le $found.Count) { $pick = $found[$n - 1] }
    }
    Say ('Opening the Claude extension in ' + $pick.Name + '.')
    try { Start-Process -FilePath $pick.Exe -ArgumentList $StoreUrl -ErrorAction Stop } catch { Start-Process $StoreUrl }
    if ($pick.Exe -eq 'msedge') { Write-Host '      Click: Allow extensions from other stores -> Allow -> Get -> Add extension.' }
    else { Write-Host '      Click: Add to Chrome -> Add extension.' }
    Write-Host '      Then pin it (puzzle icon -> pin Claude), click it, sign in with your Claude account,'
    Write-Host '      and accept the terms and every pop-up until the extension shows its chat.'
    Write-Host '      Waiting until it is added (up to 5 minutes; press Enter to skip)...'
    $until = (Get-Date).AddMinutes(5)
    while ((Get-Date) -lt $until -and -not (Test-Extension $pick)) {
      $skip = $false
      try { if ([Console]::KeyAvailable) { [void][Console]::ReadKey($true); $skip = $true } } catch { }
      if ($skip) { break }
      Start-Sleep -Seconds 2
    }
    $extension = Test-Extension $pick
    if ($extension) { Ok ('Claude extension: added to ' + $pick.Name) } else { Warn 'Claude extension: not added yet - /ipayout:start opens its page again.' }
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
  Write-Host '  3. In Claude type /chrome and turn on Enabled by default (connects the browser extension; once).'
  Write-Host '  4. Type /ipayout:start - Claude does the rest: your organization and board project, the sign-ins.'
}

Install-Ipayout
