# HTTPS certificate requirements

HospitalOS always uses HTTPS on the hospital network (production refuses to start on a network
address without it). Give this page to the IT team or certificate authority (CA) issuing the
certificate.

## Option A (recommended for production) — certificate from the hospital's trusted CA

| Requirement | Value |
|---|---|
| Issued by | The hospital's internal (enterprise) CA already trusted by all hospital PCs, e.g. Active Directory Certificate Services, or a public CA if the DNS name is publicly registered (the server itself must still not be reachable from the internet) |
| Subject Alternative Names (SAN) | **Every** name staff will type, e.g. DNS `hospitalos.hospital.local` **and** IP `192.168.1.20` (the server's reserved address). HospitalOS refuses a certificate that does not name the server's configured address |
| Extended key usage | Server Authentication (1.3.6.1.5.5.7.3.1) |
| Key | RSA 2048 bits or more (or ECDSA P-256), generated for this server only |
| Validity | Currently valid; ≤ 398 days recommended. HospitalOS warns when fewer than 30 days remain |
| Format delivered to HospitalOS | **PFX / PKCS#12** containing the private key and the full chain (server + intermediate certificates), protected by a passphrase |
| PFX encryption | **AES-256** (Windows: `Export-PfxCertificate … -CryptoAlgorithmOption AES256_SHA256`, or "AES256-SHA256" in the export wizard). Node.js 24 cannot open legacy TripleDES/RC2-encrypted PFX files |
| Passphrase | Given to the IT person running the import in person; it is stored only in `data\certs\server.pfx.pass` (Administrators-only folder) |

Install it during setup or later:

```
setup.bat --existing-postgres --mode server --host 192.168.1.20 --tls-pfx D:\certs\hospitalos.pfx
runtime\node\node.exe app\server\ops\hosctl.js import-certificate D:\certs\hospitalos.pfx
```

The import checks the passphrase, the validity dates and that the certificate names the configured
address **before** using it; the previous certificate is kept as `data\certs\server.pfx.<time>.bak`.
Restart HospitalOS (`stop.bat`, `run.bat`) afterwards.

## Option B — HospitalOS local CA (when the hospital has no CA)

Server-mode setup creates `HospitalOS Local CA` (RSA 3072, 10 years) and a server certificate (RSA
2048, 2 years) naming `--host`, the computer name and any `--names`. Install
`data\certs\HospitalOS-Local-CA.cer` into **Trusted Root Certification Authorities** on every
workstation (Group Policy or `certutil -addstore -f Root HospitalOS-Local-CA.cer`). The CA's private
key is deleted from the Windows store after issuing, so it cannot sign anything else.

## Never

- Never tell staff to click through a certificate warning — that hides real interception.
- Never copy `server.pfx` or its passphrase by email or chat; never commit them to source control
  (the HospitalOS package and repository exclude them by design).
- Never forward port 8443 (or any HospitalOS/PostgreSQL port) from the internet.

## Renewal

Record the expiry date in the server checklist (`DEDICATED-SERVER.md` item 10). Issue the new
certificate before expiry and run `import-certificate`; clients trusting the same CA need no change.

## Verification status

Certificate import and checks are tested automatically on macOS with a CA-signed certificate. The
Windows certificate creation (PowerShell) and import on the hospital's real server are **not yet
tested** and are part of the go-live checks.
