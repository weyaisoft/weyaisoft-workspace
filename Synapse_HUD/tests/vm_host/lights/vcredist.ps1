# Lights VM proof only (never on the owner's PC): Microsoft's Visual C++ 2015-2022 x64 runtime, which OpenRGB.exe and
# cuesdk's iCUESDK DLL need and the Cua Windows Server image lacks (OpenRGB exits 0xC0000135, the DLL will not load).
# Downloaded from Microsoft's permanent link, installed only if its Authenticode signature is valid.
New-Item -ItemType Directory -Force C:/hud/dl | Out-Null
$f = 'C:/hud/dl/vc_redist.x64.exe'
Invoke-WebRequest -UseBasicParsing 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $f
$sig = Get-AuthenticodeSignature $f
"downloaded $((Get-Item $f).Length) bytes; signer: $($sig.SignerCertificate.Subject) status $($sig.Status)"
if ($sig.Status -ne 'Valid') { 'signature not valid: not installed'; exit 1 }
$p = Start-Process -WindowStyle Hidden -FilePath $f -ArgumentList '/install', '/quiet', '/norestart' -Wait -PassThru
"installer exit $($p.ExitCode); vcruntime140: $(Test-Path C:/Windows/System32/vcruntime140.dll)"
