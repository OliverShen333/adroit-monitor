# Adroit Monitor (Orca plugin)

Right-sidebar panel (`gauge` icon), status bar item (`Adroit: 1 running · 0 pending`) and desktop notifications for
my Slurm jobs on Princeton Adroit, fed by the `adroit-monitor` dashboard (`../server.py`, 127.0.0.1:8620 on the login node).

## Data path (runs on the desktop, data lives on adroit)
Orca plugin workers run on the desktop and have no API for port forwards or paired servers, so the worker picks:

| `transport` | How | Owner setup |
|---|---|---|
| `auto` (default) | `http` if a token is saved, else `terminal` | none |
| `terminal` | Worker opens a background terminal on the paired "Princeton Adroit" server (`terminal.create`) that runs `feed.py`; it reads the output back with `terminal.read`. `feed.py` reads the token locally and polls `/api/snapshot`; nothing secret leaves adroit. | none beyond pairing |
| `http` | SSE from `<url>/events` with `Authorization: Bearer <token>` | a reachable URL (a local forward of port 8620) + token pasted in the panel (stored with the secrets API) |
| `ssh` | `ssh -o BatchMode=yes <host> <feed>` | passwordless ssh from the desktop (no Duo; Windows OpenSSH has no ControlMaster) |

The feed terminal is titled "adroit-monitor feed" and stays in the Adroit workspace; it is restarted if it goes quiet.
`src/feedScript.ts` is generated from `feed.py` (`python3 gen-feed.py`); a test checks they match.

## Install
Orca → Settings → Plugins → add from a folder (this `plugin/` directory on the desktop) or a Git URL once published, approve the
requested access (`orca plugin inspect`), then enable it. Settings → Adroit Monitor holds transport, URL, ssh host, workspace hint
and the notification toggle.

## Develop / test
`orca plugin validate .` and `orca plugin test .` (tests mock the snapshot, the SSE stream, ssh and the terminal feed).
