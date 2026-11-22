# Using HospitalOS from several computers

Certificate specification for IT: `CERTIFICATE-REQUIREMENTS.md`.

One Windows computer runs HospitalOS and its database. Other computers use Edge or Chrome over the
hospital network. Nothing is installed on them except the hospital certificate.

## 1. Server

1. Give the server a fixed IP address (DHCP reservation or static address) — ask your network admin.
2. Run setup in server mode from an Administrator Command Prompt:
   `setup.bat --mode server --host 192.168.1.20` (add `--names hospital-server` if staff will use a
   computer name instead of the IP address).
3. Setup creates:
   - `data\certs\HospitalOS-Local-CA.cer` — the hospital's own certificate authority (public part);
   - `data\certs\server.pfx` and `server.pfx.pass` — the server certificate and its key (keep private);
   - a Windows Firewall rule "HospitalOS HTTPS 8443" allowing TCP 8443 **from the local subnet only**,
     on Domain and Private network profiles. If your clients are on another subnet, adjust the rule's
     "Remote IP address" scope in Windows Defender Firewall with Advanced Security.
4. `run.bat`. HospitalOS listens on `https://192.168.1.20:8443`.

### Internal DNS name (recommended)

Ask IT to add a DNS record on the hospital's internal DNS server, e.g. `hospitalos.hospital.local →
192.168.1.20`, and include it in the certificate (`--names hospitalos.hospital.local` with the local
CA, or in the certificate your CA issues). Staff then use `https://hospitalos.hospital.local:8443`.
Never publish this name or port on the internet; HospitalOS is for the internal network only.

## 2. Each client computer (once)

Trust the hospital certificate so the browser shows a secure connection:

- Copy `HospitalOS-Local-CA.cer` (only this file) to the client, then in an Administrator Command
  Prompt: `certutil -addstore -f Root HospitalOS-Local-CA.cer`
  (or double-click it → Install Certificate → Local Machine → "Trusted Root Certification Authorities").
- With Active Directory, IT can deploy it to all computers through Group Policy instead.
- Open `https://192.168.1.20:8443` in Edge or Chrome and pin it / create a desktop shortcut.

Do not tell users to click through certificate warnings: that would teach them to ignore real attacks.

## 3. Checks

- From a client: `Test-NetConnection 192.168.1.20 -Port 8443` should succeed.
- The database port (5433) must **not** be reachable from clients — it listens on 127.0.0.1 only.
- `health-check.bat` on the server.

## 4. Changing the server address

The certificate names the address. If the IP changes, stop HospitalOS, move `data\certs\server.pfx`
and `server.pfx.pass` aside, update `HOST` in `config\hospitalos.env`, and run setup again with the
new `--host`: it creates a new certificate (the CA file changes too, so reinstall it on clients).
