# TapLex Secure: protected provider setup and recovery

## Read this first

This continues TapLex v89. The website still uses its existing `nfc_units`, jobs, claims, destinations and resolver. There is no database migration and no second NFC registry. This guide does not prove production readiness. The provider has software/vector/simulated-chip tests; a real new sticker and phone must still pass the acceptance checklist below.

**Leave the existing development sticker (UID 0475105ABD2390, TLX000001) alone.** The enrollment command refuses that UID. Its registration and factory-key test continue unchanged. Use a different factory-new NTAG 424 DNA sticker for the first production trial. This release supports factory-to-production commissioning and recovery of that exact target version. It does not support rotation from arbitrary existing production keys, LRP, RandomID, TagTamper or unfamiliar file permissions. Never guess a key or keep retrying authentication.

Think of three pieces:

1. **TapLex website:** remembers which inventory unit the sticker belongs to and where taps go.
2. **Protected provider:** keeps the keys, authenticates taps, and creates encrypted programming commands.
3. **Your computer + reader:** carries commands to the sticker. It never receives an AES key.

## Chosen hosting and key storage

Use one Ubuntu 24.04 EC2 instance, Node 24, an encrypted EBS volume, an instance IAM role, AWS Secrets Manager and Caddy HTTPS. Start with 2 GB RAM; check your region's EC2 estimate before launch. Budget roughly $15–30/month for compute, disk and public IPv4, excluding unusual traffic/backups. This is a planning estimate, not an AWS quote. IPv4 alone costs $0.005/hour (about $3.65 at 730 hours). Secrets Manager costs $0.40 per secret/month plus $0.05 per 10,000 calls. One tag/version = one secret containing five keys. Twenty tag bundles add about $8/month; 100 add $40. Older recovery bundles still incur storage charges. Requests currently fetch a bundle per verification; account for that latency and API charge.

Sources (reviewed October 27, 2026):
- https://aws.amazon.com/secrets-manager/pricing/
- https://aws.amazon.com/vpc/pricing/
- https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_GetSecretValue.html

Secrets Manager encrypts and authorizes storage. It **does not perform NTAG crypto**. The Node process retrieves a bundle using its role and performs AES-128 CBC (no padding), AES block encryption, NIST CMAC, EV2 authentication, command encryption/MAC, response MAC verification, ChangeKey and readback. Raw AES keys exist in this protected process's RAM. They are not HSM-non-exportable. A compromised host/role could retrieve keys. No production keys are in the browser, D1, source, environment variables, APDU JSON, logs or desktop.

A generic AWS KMS AES key cannot replace these operations: do not route CMAC/EV2 through an assumed Encrypt API. This adapter uses Secrets Manager storage plus OpenSSL primitives. A genuinely non-exportable HSM/SAM integration would be a different reviewed backend. The existing adapter boundary is retained for that future work.

NXP references: https://www.nxp.com/docs/en/application-note/AN12196.pdf (Rev 2.0); https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf (§§9.1,10.5–10.8). Supported SDM: file 2, key 2 metadata, key 1 MAC, C1/F121, ASCII encrypted PICC, empty MAC-input range. Exact NDEF bytes and offsets come from `secureNdef`; existing permanent `/t/` URLs stay unchanged.

## What you need

- AWS account with MFA and billing alerts; permission to create EC2, IAM and Secrets Manager resources.
- Control of DNS for `taplex.co` and a hostname such as `secure-provider.taplex.co`.
- Existing TapLex administrator access.
- Your PC/SC ISO14443-4 reader (ACR1552U) and a **separate** factory sticker.
- Desktop Python 3 and `pyscard`.
- A person comfortable checking AWS permissions/firewalls for the initial host setup. Do not give them your TapLex or AWS password.

## 1. Prepare AWS and the host

In AWS, choose one region and keep it consistent (the examples use `us-west-2`). In IAM create an **EC2 role** named `TapLexSecureProvider`. Give it only this read policy, replacing REGION and ACCOUNT_ID with your values:

```json
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"secretsmanager:GetSecretValue","Resource":"arn:aws:secretsmanager:REGION:ACCOUNT_ID:secret:taplex-secure/tags/*"}]}
```

This uses the AWS-managed `aws/secretsmanager` encryption key. If you choose a customer-managed KMS key, additionally grant this role `kms:Decrypt` for that exact key. Do not grant PutSecretValue, deletion or broad AdministratorAccess to the running provider.

Create a separate enrollment role/profile with `secretsmanager:CreateSecret` and `secretsmanager:TagResource` restricted to the same prefix. Never attach this enrollment role permanently to the server. Use an MFA-backed administrative session to enroll each immutable bundle.

In EC2 launch Ubuntu 24.04 with encrypted root EBS, the provider IAM role, IMDSv2 required and the desired small instance size. Require IMDS hop limit 1. Allow inbound 443 and 80 for Caddy certificates, and SSH 22 only from your own IP. **Do not open 8788.** Install Node 24 using the official Node distribution, Caddy using its official Ubuntu instructions, and AWS CLI v2 using AWS's official installer. Confirm:

```bash
node --version
aws --version
caddy version
```

Node must report v24.x. Official installation references:
- https://nodejs.org/en/download
- https://caddyserver.com/docs/install#debian-ubuntu-raspbian
- https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html

Copy the current TapLex source checkout to `/opt/taplex` on this host using your authorized source checkout/deployment process. Do not place a Git token into commands, files or the server's permanent config. The protected provider needs only `server/secure/` and its lockfile; it does not need D1 or your whole website runtime.

Run on the host:

```bash
sudo useradd --system --home /var/lib/taplex-provider --shell /usr/sbin/nologin taplex-provider
sudo install -d -m 700 /etc/taplex-provider
sudo install -d -m 700 -o taplex-provider -g taplex-provider /var/lib/taplex-provider
cd /opt/taplex/server/secure/provider
npm ci --ignore-scripts
sudo install -m 600 config.example /etc/taplex-provider/config
sudo install -m 644 taplex-provider.service /etc/systemd/system/taplex-provider.service
```

The `useradd` command is one-time; if the user already exists, continue with the other commands. Source files must be readable by the service user but writable only by the deployment administrator.

Generate the two bearer credentials into root-only files. These are access tokens, **not tag AES keys**. Nothing is printed:

```bash
sudo node --input-type=module -e 'import{randomBytes}from"node:crypto";import{writeFileSync}from"node:fs";for(const n of ["site-token","provisioner-token"])writeFileSync("/etc/taplex-provider/"+n,randomBytes(32).toString("base64url"),{mode:0o600,flag:"wx"})'
```

`wx` refuses to overwrite existing tokens. Keep encrypted administrator backups of these credentials. Do not paste them in chat, screenshots or support logs.

Edit `/etc/taplex-provider/config` with `sudoedit`; set your AWS region, retain the journal path and **leave provisioning disabled**. Install your DNS A record pointing the provider hostname at this server. Copy `Caddyfile.example` into `/etc/caddy/Caddyfile`, replacing the example hostname with your actual one. Do not enable request-body or Authorization-header logging.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now taplex-provider
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo systemctl is-active taplex-provider
```

## 2. Connect the website and desktop

In the TapLex Sites runtime settings, enter:

| Name | Value | Secret? |
| --- | --- | --- |
| `TAPLEX_SECURE_PROVIDER_URL` | Your actual `https://secure-provider.taplex.co/` | No |
| `TAPLEX_SECURE_PROVIDER_TOKEN` | Contents of `/etc/taplex-provider/site-token` | Yes |

Use your secure credential manager/file transfer to enter the token into the secret field. Do not put it into `.env.example`, browser console, public files or a URL. Publish the environment change through Sites. If you have no actual HTTPS provider yet, leave these unset; a placeholder URL is not a connected service.

On Windows PowerShell, in the folder containing the latest `taplex-secure-provision.py` downloaded from TapLex:

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install pyscard
$env:TAPLEX_SECURE_PROVIDER_URL = "https://secure-provider.taplex.co"
.\.venv\Scripts\python.exe .\taplex-secure-provision.py --identify
```

Place the **new** sticker on the reader first. This last command only identifies it and prints its UID hash. It does not program it. On macOS/Linux use `python3 -m venv .venv`, `.venv/bin/python -m pip install pyscard` and `.venv/bin/python taplex-secure-provision.py --identify`; Linux also needs its PC/SC service/driver installed.

The utility recognizes `TAPLEX_PROVISIONER_TOKEN` if your secure terminal environment supplies it. Otherwise it prompts **Desktop provisioner token (hidden)**. Enter the value from the host's `/etc/taplex-provider/provisioner-token` there. This is different from the site token. Do not place the token literally in a PowerShell command/history. The utility also prompts separately for the one-time TapLex job token.

## 3. Enroll the new sticker's protected keys

Choose its **existing NFC inventory row**; copy its database unit ID from the security page URL. Identify the physical UID using your reader's trusted read-only tool. The enrollment command requires the 14-character UID, not the printed hash. Do not use UID `0475105ABD2390`.

On the protected host, using a temporary MFA-backed enrollment AWS profile (configured with `aws configure sso --profile taplex-enroll`, then `aws sso login --profile taplex-enroll`), run:

```bash
cd /opt/taplex
AWS_PROFILE=taplex-enroll AWS_REGION=us-west-2 node server/secure/provider/enroll.mjs YOUR_EXISTING_UNIT_UUID YOUR_NEW_14_HEX_UID kms:trial-tag-001 1
```

Replace the three descriptive values; keep version `1` for the first factory trial. This creates `taplex-secure/tags/trial-tag-001/v1`. All five random AES keys are generated on the protected host and sent directly to Secrets Manager. They are never printed or written to a plaintext file. A duplicate secret name fails rather than replacing recovery keys.

Before writing any sticker, rehearse restoring access to this secret with the provider's read-only role. Check it using the private adapter self-check below, which prints only pass/fail:

```bash
cd /opt/taplex
AWS_REGION=us-west-2 node --input-type=module -e 'import{awsStore}from"./server/secure/provider/aws-store.mjs";const b=await awsStore.load("kms:trial-tag-001",1);if(b.keys.length!==5)throw Error("CHECK_FAILED");console.log("Key-store recovery read passed; no key values displayed.")'
```

Also rehearse an encrypted EBS snapshot/restore of `/var/lib/taplex-provider/commissioning.sqlite` while the provider is stopped. Keep the Secrets Manager bundles, AWS access recovery and journal backup. The journal alone cannot recover lost AES keys. Do not delete bundles or change their contents.

## 4. Enable only after the recovery rehearsal

Keep the original development tag away from the reader. On the host, change only this line in `/etc/taplex-provider/config`:

```text
TAPLEX_ENABLE_PROVISIONING=reviewed-backup-and-recovery
```

Then:

```bash
sudo systemctl restart taplex-provider
```

In TapLex Admin → NFC Inventory → this new unit → Security → Provision, enter:

- Key reference: `kms:trial-tag-001`
- Key version: `1`
- Physical UID hash: the value from `--identify`

This queues an existing TapLex provisioning job. Copy its job ID and one-time token privately. No new inventory record is created. Keep the existing chosen destination.

On Windows:

```powershell
.\.venv\Scripts\python.exe .\taplex-secure-provision.py --job-id YOUR_JOB_ID
```

Enter the **one-time job token** and then the **desktop provisioner token** at the hidden prompts. Keep the sticker still. The provider fetches the authoritative plan from TapLex, confirms unit/UID/key version, authenticates EV2, changes keys 1–4 then 0, authenticates every target key, writes NDEF, reads back file settings and a public SDM URL, verifies SDM and issues a short-lived receipt. TapLex validates that receipt plus a second backend SDM proof before marking the existing unit provisioned. This is not counted as a physical tap or an admission.

## 5. If anything stops, follow this exact recovery path

1. **Stop.** Do not run random reset/ChangeKey scripts, factory-reset guesses or repeated retries. Put this sticker aside and label its unit ID and key reference/version. Do not sell it.
2. Record only job ID, unit ID, time and whether the computer/provider lost power. Do not log APDUs, response bodies, keys or tokens.
3. Restore the provider host, its same journal and IAM access to the **same unchanged key bundle**. A restart discards EV2 sessions intentionally. The durable journal keeps the unit/key/resolver binding and last command intent; it does not assume a missing response means a write failed.
4. Close any other desktop programming process. Reconnect the reader or remove and replace the tag to reset the RF session. Do not resume an old EV2 APDU.
5. If the original 15-minute TapLex job is still valid, reuse it. If expired, wait until it is no longer queued and create a new job for the **same inventory unit, UID hash, key reference, version and permanent resolver**. No new enrollment and no new AES keys.
6. Run:

```powershell
.\.venv\Scripts\python.exe .\taplex-secure-provision.py --job-id YOUR_VALID_JOB_ID --recover
```

7. The service reads current key versions, selects either factory or target keys, authenticates them and the physical UID, skips already-changed keys, then writes/verifies the intended NDEF settings only if SDM was not yet enabled. If SDM was already enabled by this exact job binding, recovery skips all NDEF/settings writes and verifies the existing configuration. A version is only a candidate selector; successful EV2 authentication proves the actual key. Initial SDM enable initializes the hardware read counter as specified by NXP. Recovery never disables/re-enables an already-enabled SDM profile, and never restores factory keys. Preexisting SDM outside this recorded factory commissioning is rejected. Unknown versions, mismatching UID, changed plan/key reference or unexpected permissions stop recovery.
8. If recovery stops again, **quarantine** the tag. Preserve its keys/journal and have the operator inspect the state. There is no universal rollback after a key write. Losing both the current master key and its stored bundle can make the sticker unrecoverable.

HTTP retries must not retransmit physical APDUs. Within a live session the provider handles an identical response/step idempotently, but the desktop deliberately stops on uncertainty. A completed receipt is bound to the full plan/job, expires in 15 minutes and can be checked again for an idempotent backend completion. A different plan cannot reuse it.

## Required acceptance checklist before calling this production-ready

- Provision one separate physical sticker end-to-end and retain its recovery bundle.
- Tap it with an ordinary NFC phone, logged out. It must reach the existing destination.
- Confirm one fresh SDM read adds exactly one verified physical tap.
- Refresh the same URL: no extra physical tap, reward, check-in or admission.
- A lower valid counter is rejected; a changed MAC is rejected.
- Edit this same unit's destination in TapLex; tap again without rewriting the sticker and confirm the new destination.
- On a disposable trial tag, interrupt one provisioning write and successfully recover with the exact same bundle.
- Verify the original STANDARD tags, TLX000001 development diagnostics and existing profile/contact flow still work.
- Review IAM, backups, logging, token scopes, service monitoring and the independent protocol/security review.

Until all checks pass: **software implementation complete for the restricted profile; deployment and physical commissioning unverified.** This work does not create an AWS account/instance, set DNS, enter credentials, connect a nonexistent provider URL or program a physical chip automatically.

## Change where a tag opens, clearly

This does not program the chip or change any keys.

1. Open TapLex Admin → NFC Inventory.
2. Find your existing tag row and open **View Secure Analytics / Security & tag details**.
3. Select **Destination**.
4. The **Current destination** box shows where it opens now. **Open current destination** lets you check that page without tapping the sticker.
5. Under **Change destination**, select an existing published TapLex page, or paste its path/full TapLex URL. For another website, paste its complete `https://` URL.
6. Click **Save destination**. Stay on this tag page and wait for the success message. The Current destination box updates.
7. Tap again to test. The permanent `/t/` or registered `/s/` sticker link stays the same. You do not have to rewrite the sticker.

If a schedule warning appears, an enabled schedule can override the default at its scheduled time. This editor preserves those rules. If validation fails, your entered URL stays in the field; fix it and save again. **Cancel changes** restores the currently saved URL.
