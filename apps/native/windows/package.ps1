$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot
try {
    $out = Join-Path $PSScriptRoot "build"
    $stage = Join-Path $out ([guid]::NewGuid().ToString("N"))
    cargo build --locked --release -p Portal --bin Portal
    if ($LASTEXITCODE) { throw "Desktop build failed" }
    dotnet publish Share.csproj -c Release -o $stage
    if ($LASTEXITCODE) { throw "Share target build failed" }
    Copy-Item "../../../target/release/Portal.exe" $stage
    Copy-Item "../../web/assets/portal-192.png" (Join-Path $stage "Logo.png")
    Copy-Item "AppxManifest.xml" $stage
    MakeAppx.exe pack /d $stage /p (Join-Path $out "Portal.msix") /o
    if ($LASTEXITCODE) { throw "Package validation failed" }
} finally {
    Pop-Location
}
