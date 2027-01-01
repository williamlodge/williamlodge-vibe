# Deploying VIBE to vibe.williamlodge.com

VIBE builds to plain static files. There is no server code, database or background process.
Do not deploy without William's approval.

## Before you start: which server?

Checked on 2027-01-01 with public DNS:

- `williamlodge.com` points to **144.126.130.122**.
- `vibe.williamlodge.com` has **no DNS record yet**.

Older notes list the VPS as 187.124.235.228. The subdomain must be created on the server that
actually hosts `williamlodge.com` today. Confirm which one that is before running anything,
and use that address wherever `SERVER_IP` appears below.

## 1. Create the subdomain (DirectAdmin, in the browser)

1. Log in to DirectAdmin as `admin`.
2. Open **Account Manager → Subdomain Management** for `williamlodge.com`.
3. Add the subdomain `vibe`.
4. Open **SSL Certificates** and request a free Let's Encrypt certificate that includes
   `vibe.williamlodge.com`.

DirectAdmin creates the web folder. It is normally one of these; check which exists in step 4:

- `/home/admin/domains/williamlodge.com/public_html/vibe`
- `/home/admin/domains/vibe.williamlodge.com/public_html`

If the DNS for `williamlodge.com` is managed outside DirectAdmin, also add an **A record**
named `vibe` pointing to `SERVER_IP` there.

## 2. Build on the laptop (PowerShell)

```powershell
cd C:\Users\william\projects
git clone https://github.com/williamlodge/williamlodge-vibe.git
cd williamlodge-vibe
npm install
npm run build
```

`npm run build` type-checks the code and writes the site into the `dist` folder.

## 3. Upload the build (PowerShell)

Pack the build into one file and copy it to the server's transfer folder:

```powershell
tar -czf "$env:USERPROFILE\Downloads\vpsdownload\vibe-dist.tar.gz" -C dist .
scp "$env:USERPROFILE\Downloads\vpsdownload\vibe-dist.tar.gz" root@SERVER_IP:/root/vpsdownload/
```

## 4. Put it live (SSH server shell, as root)

```bash
ssh root@SERVER_IP
```

Find the web folder DirectAdmin created, and set it as `WEB`:

```bash
ls -d /home/admin/domains/williamlodge.com/public_html/vibe /home/admin/domains/vibe.williamlodge.com/public_html 2>/dev/null
WEB=/home/admin/domains/vibe.williamlodge.com/public_html   # change if the other folder is the one that exists
```

Keep a copy of whatever is there now, so you can roll back:

```bash
mkdir -p /root/vpsdownload/backups
tar -czf /root/vpsdownload/backups/vibe-before-$(date +%Y%m%d-%H%M%S).tar.gz -C "$WEB" .
```

Unpack the new build over it and give the files to the `admin` user:

```bash
tar -xzf /root/vpsdownload/vibe-dist.tar.gz -C "$WEB"
chown -R admin:admin "$WEB"
```

`chown -R` here only touches the VIBE web folder. Check `echo "$WEB"` shows the right path
before running it.

## 5. Check it

Open https://vibe.williamlodge.com in a browser. You should see the start screen
("You Control the Room."). Press START THE SHOW and confirm you hear music.

## Rolling back

In the SSH server shell, restore the most recent backup:

```bash
ls -t /root/vpsdownload/backups/vibe-before-*.tar.gz | head -1
tar -xzf "$(ls -t /root/vpsdownload/backups/vibe-before-*.tar.gz | head -1)" -C "$WEB"
```

This puts the old files back. Files that exist only in the new build stay in the folder but
are no longer referenced.

## Updating later

Repeat steps 2 to 4 (`git pull` instead of `git clone`). File names in `dist/assets` change
with every build, so browsers pick up the new version without a cache clear.

## The homepage link

The "Control the Vibe" console on `williamlodge.com` links to `https://vibe.williamlodge.com`.
Deploy VIBE first, then the homepage change, so that link is never dead.
