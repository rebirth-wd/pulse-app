# Database backups (D48)

The live database is dumped every night at about 1:17 am Queensland time by `.github/workflows/backup.yml`. Each dump is encrypted, checked, and kept for 30 days under **Actions > Database backup > (a run) > Artifacts**.

Neon's own history on the Free plan covers the last six hours only. Use Neon's restore for a mistake made in the last few hours, and a nightly dump for anything older.

## Switch it on (once)

1. Make a passphrase of 32 or more characters and save it in your password manager. Without it a backup cannot be opened, by anyone.
2. GitHub > `rebirth-wd/pulse-app` > Settings > Secrets and variables > Actions > New repository secret. Name `BACKUP_PASSPHRASE`, value the passphrase.
3. Actions > Database backup > Run workflow, and check the run ends with "backup ok".

Until the secret exists, each nightly run skips with a notice and stores nothing.

## Restore

Restore into a new, empty database first and look at it before pointing anything at it.

```
unzip pulse-2026-12-01.dump.enc.zip
export BACKUP_PASSPHRASE='...'
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -pass env:BACKUP_PASSPHRASE -in pulse-2026-12-01.dump.enc -out pulse.dump
pg_restore --list pulse.dump | head
pg_restore --no-owner --dbname "postgresql://OWNER:PASSWORD@HOST/NEW_DATABASE?sslmode=require" pulse.dump
```

`pg_restore` must be version 17 or newer. The dump keeps the row-level security rules and the app role's permissions, so the role must exist before restoring into a new Neon project or server:

```
psql "postgresql://OWNER:PASSWORD@HOST/NEW_DATABASE?sslmode=require" -c "CREATE ROLE pulse_app NOLOGIN NOBYPASSRLS"
```

Then give `pulse_app` its login and password the way the deploy workflow does (delete the Hyperdrive config `pulse-db` and redeploy, after pointing `DATABASE_URL_MIGRATIONS` at the restored database).

Checked on 2026-12-01 against a local PostgreSQL: a dump restored into an empty database came back with all 22 tables, all 18 security policies and the app role's permissions.

## What is in a dump

Everything in the `pulse` database, including enquiries (names, emails, phone numbers, messages). That is why the file is encrypted with AES-256 before it is stored, and why the passphrase must be long: the repository is public, so anyone signed in to GitHub can download the encrypted file.

GitHub switches scheduled workflows off after 60 days without a commit to the repository. If that happens, Actions shows a banner with an "Enable workflow" button.
