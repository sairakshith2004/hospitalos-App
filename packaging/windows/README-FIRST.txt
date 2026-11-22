HospitalOS for Windows — read this first
========================================

HospitalOS is a hospital management system that runs on ONE Windows computer (the server) and is
used from Edge or Chrome on any computer in the hospital network. All data lives in one PostgreSQL
database on the server. Other computers never connect to the database; they only open the
HospitalOS web page over HTTPS.

STATUS OF THIS PACKAGE
  * Development candidate. It has NOT yet been run on Windows by its developers: it was built and
    tested on macOS, and a Windows automated test exists but had not run when this package was made.
    Test it on a spare Windows 11 PC before relying on it (see docs\OPERATOR-GUIDE.md, "First test").
  * Use synthetic (made-up) data only until the hospital has completed security, privacy, legal and
    clinical reviews and formal acceptance testing.

WHAT YOU NEED
  * Windows 11 (or Windows 10) 64-bit. Administrator rights for the first setup.
  * runtime\node\node.exe — Node.js 24 (included when the package was built with --with-node;
    otherwise copy node.exe from the official Node.js 24 Windows x64 ZIP into runtime\node\).
  * PostgreSQL 17 binaries in runtime\pgsql (NOT included — see "PostgreSQL" below).

POSTGRESQL (one-time)
  Recommended: install PostgreSQL 16/17 as a normal Windows service and run
     setup.bat --existing-postgres        (see README-WINDOWS.md)
  Alternative (portable, no service):
  1. Download the PostgreSQL 17 "Windows x64 binaries" ZIP from the official PostgreSQL download
     page (EnterpriseDB). Check the file against a checksum from a source your IT team trusts.
  2. Extract it so that this file exists:   runtime\pgsql\bin\pg_ctl.exe
     (The ZIP contains a "pgsql" folder: put it inside "runtime".)
  HospitalOS creates its own private database cluster in data\pgdata. It listens on this computer
  only (127.0.0.1) and never on the network.

QUICK START — single-computer demonstration (synthetic data)
  1. Double-click setup.bat. Demo accounts and their passwords are shown ONCE: write them down.
  2. Double-click run.bat. The browser opens http://localhost:8080
  3. Double-click stop.bat when finished. Your data is kept.

QUICK START — hospital server (other computers connect over the network)
  1. Find this computer's fixed network address (e.g. 192.168.1.20). Ask IT for a fixed address.
  2. Open "Command Prompt" as Administrator in this folder and run:
        setup.bat --mode server --host 192.168.1.20
     This creates the database, a hospital certificate (HTTPS), a firewall rule for the local
     network, and asks you to create the first Super Administrator with your own password.
  3. run.bat — HospitalOS is then at https://192.168.1.20:8443
  4. On every other computer: install data\certs\HospitalOS-Local-CA.cer once (docs\MULTI-COMPUTER-SETUP.md).

DAILY USE
  run.bat ........... start HospitalOS (and its database)
  stop.bat .......... stop HospitalOS (and its database); data is kept
  health-check.bat .. check the application, database, disk space and last backup
  backup.bat ........ make a verified backup now (data\backups)
  restore.bat ....... restore a backup (stop HospitalOS first; asks you to type the database name)

MORE
  README-WINDOWS.md ............. START HERE: install with your existing PostgreSQL service
  DEMO-LOGINS.md, USER-GUIDE.md . demonstration accounts and a 10-minute walkthrough
  TEST-REPORT.md ................ what was tested, and what was not
  docs\OPERATOR-GUIDE.md ........ installation, first test, daily operation, upgrades
  docs\MULTI-COMPUTER-SETUP.md .. HTTPS certificate, firewall, client computers
  docs\BACKUP-AND-RESTORE.md .... schedules, encryption, restore drills
  docs\TROUBLESHOOTING.md ....... common problems
  VERSION.txt, THIRD-PARTY-NOTICES.txt

NEVER
  * Never copy config\hospitalos.env, data\certs or data\backups to email, chat or USB drives you
    do not control. They contain passwords, keys and patient data.
  * Never delete the data folder: it IS the hospital's database.
