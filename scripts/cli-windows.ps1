$ErrorActionPreference = 'Stop'
cargo build --locked --release --no-default-features --features cli --bin portal-cli
if ($LASTEXITCODE -ne 0) { throw 'CLI build failed.' }
New-Item -ItemType Directory -Force -Path dist | Out-Null
Copy-Item target\release\portal-cli.exe dist\portal-cli.exe -Force
Compress-Archive -Path dist\portal-cli.exe,CLI.md -DestinationPath dist\portal-cli-x64-win.zip -Force
