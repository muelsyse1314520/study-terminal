$ErrorActionPreference = 'Stop'
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + ';' + $env:PSModulePath
$project = Split-Path -Parent $PSScriptRoot
$cache = Join-Path $project '.cache'
$runtime = Join-Path $project 'vendor/office'
$version = '26.8.3'
$expected = '0e6918c273eabbdbbd800ee0dacbbf130a14c13c2e4cec861b06dd59e015bf94'
$marker = Join-Path $runtime 'study-runtime.txt'
if ((Test-Path $marker) -and ((Get-Content $marker -Raw).Trim() -eq $expected) -and (Test-Path (Join-Path $runtime 'program/soffice.com'))) { exit 0 }
New-Item -ItemType Directory -Force $cache,$runtime | Out-Null
$name = "LibreOffice_${version}_Win_x86-64.msi"
$msi = Join-Path $cache $name
if ((Test-Path "$msi.part") -and (Get-FileHash "$msi.part").Hash -eq $expected) {
  Move-Item -LiteralPath "$msi.part" -Destination $msi -Force
}
if (!(Test-Path $msi) -or (Get-FileHash $msi).Hash -ne $expected) {
  $urls = @("https://download.documentfoundation.org/libreoffice/stable/$version/win/x86_64/$name","https://downloadarchive.documentfoundation.org/libreoffice/old/$version/win/x86_64/$name")
  foreach ($url in $urls) {
    & curl.exe -fL --retry 2 --connect-timeout 20 --max-time 900 -o "$msi.part" $url
    if ($LASTEXITCODE -eq 0 -and (Get-FileHash "$msi.part").Hash -eq $expected) {
      Move-Item -LiteralPath "$msi.part" -Destination $msi -Force
      break
    }
  }
}
if (!(Test-Path $msi) -or (Get-FileHash $msi).Hash -ne $expected) { throw 'LibreOffice download or checksum failed.' }
$job = Start-Process msiexec.exe -ArgumentList "/a `"$msi`" /qn TARGETDIR=`"$runtime`" /L*v `"$cache\office-extract.log`"" -WindowStyle Hidden -Wait -PassThru
if ($job.ExitCode -ne 0 -or !(Test-Path (Join-Path $runtime 'program/soffice.com'))) { throw "Office extraction failed ($($job.ExitCode)); see .cache/office-extract.log" }
# The administrative image contains a redundant installer database.
Get-ChildItem -LiteralPath $runtime -Filter '*.msi' -File | Remove-Item
Set-Content -LiteralPath $marker -Value $expected
