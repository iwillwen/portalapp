$ErrorActionPreference = 'Stop'
cargo build --locked --bin Portal --release
if ($LASTEXITCODE -ne 0) { throw 'Build failed. Check the Windows SDK and fxc.exe installation.' }
New-Item -ItemType Directory -Force -Path dist | Out-Null
Compress-Archive -Path target\release\Portal.exe -DestinationPath dist\Portal-0.6.13-win-x64.zip -Force
