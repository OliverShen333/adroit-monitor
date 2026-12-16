# Adroit Monitor (Orca plugin)

Right-sidebar panel (`gauge` icon), status bar item (`Adroit: 1 running · 0 pending`) and desktop notifications for
my Slurm jobs on Princeton Adroit, fed by the `adroit-monitor` dashboard (`../server.py`, 127.0.0.1:8620 on the login node).

## Data path (runs on the desktop, data lives on adroit)
Orca plugin workers run on the desktop and have no API for port forwards or paired servers, so the worker picks:

| `transport` | How | Owner setup |
|---|---|---|
| `auto` (default) = `tunnel` | The plugin runs `ssh -N -L <port>:127.0.0.1:8620 <user>@<host>` itself (BatchMode, keepalive, auto-reconnect with 2→60 s backoff) and reads the dashboard over HTTP. If something already answers `/healthz` on the local port (your own tunnel) it is reused. | passwordless SSH key (card with steps shown otherwise) + dashboard token in the panel |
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

## Duo (v0.4)
Adroit takes the SSH key and then asks Duo (keyboard-interactive). The tunnel runs `ssh` without BatchMode and with
`SSH_ASKPASS=<helper>`, `SSH_ASKPASS_REQUIRE=force`, so every prompt goes to a tiny helper (`askpass/askpass.cmd` on Windows,
`askpass.sh` elsewhere; written to the temp dir at start) that answers `push` only to Duo prompts and exits non-zero for passwords
or passphrases. One push per connect; automatic reconnects are at least 10 min apart (setting), two unanswered pushes in a row pause
reconnecting until you press **Reconnect (send Duo push)**. `python3 gen-askpass.py` regenerates `src/askpassScript.ts`.
