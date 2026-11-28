# Guide 2: Install Murph Reader on the voice server

**Before this guide:** finish [Guide 1](01-proxmox-l40s-vm.md). You should have the `murph-voice` VM with the L40S working (`nvidia-smi` shows it) and Tailscale on your laptop and phone.

**What you'll end up with:** Murph Reader at a private `https://murph-voice.<your-tailnet>.ts.net` address. It opens on your laptop and phone wherever you are, as long as Tailscale is on. Nobody else can reach it.

**Time:** about 30-60 minutes. Most of it is downloading about 20 GB of voice and AI models, once.

**Cost:** $0 per minute. Everything runs on your own server.

**How to use this guide**
- Do the steps in order. Copy each grey box, paste it into the VM's console, and press Enter.
- At each ✅ **Checkpoint**, compare what you see. If it doesn't match, stop and send Claude a screenshot.
- Never paste a password, token or key into a chat with Claude.

---

## Step 1: Turn on HTTPS in Tailscale (3 min, on your laptop)

The microphone only works on secure (https) pages, so Tailscale needs to make a certificate for the server.

1. Open **login.tailscale.com/admin/dns**.
2. Under **MagicDNS**, click **Enable** if it isn't already on.
3. Under **HTTPS Certificates**, click **Enable HTTPS**.

✅ **Checkpoint:** both MagicDNS and HTTPS Certificates show as enabled.

## Step 2: Get the code onto the VM (10 min)

The code is in your private GitHub repository, so the VM needs to sign in to GitHub once.

```bash
sudo apt install -y gh git
gh auth login
```
Answer the questions:
- **Where do you use GitHub?** → `GitHub.com`
- **Preferred protocol?** → `HTTPS`
- **Authenticate Git with your GitHub credentials?** → `Yes`
- **How would you like to authenticate?** → `Login with a web browser`

It shows a one-time code. On your laptop, open **github.com/login/device**, type the code and approve.

Then download the code:
```bash
cd ~
gh repo clone flexworx/murph-vercel-app
cd murph-vercel-app
git checkout claude/upbeat-davinci-1yls6x
```
> After the pull request is merged, use `git checkout main` instead of the last line.

✅ **Checkpoint:** `ls deploy` lists `docker-compose.yml`, `install.sh` and `smoke-test.sh`.

## Step 3: Install (20-45 min, mostly waiting)

```bash
cd ~/murph-vercel-app/deploy
./install.sh
```
It checks the GPU, downloads the engines, builds the app (running its tests), starts everything, downloads Qwen and Whisper, and then tests the whole chain.

✅ **Checkpoint:** near the end you see all checks marked **PASS**, similar to:
```
  PASS web server answers
  PASS app page loads
  PASS security headers present
  PASS config: {"sttModel":"…","llmModel":"qwen3:14b","defaultVoice":"af_heart"}
  PASS Ollama admin endpoints are hidden (404)
  PASS Kokoro voices: 50+ available
  PASS Kokoro spoke a sentence: … bytes of MP3 in … ms
  PASS Whisper heard it back: {"text":"Reader, pause the reading please."}
  PASS Qwen understood 'hush for a second' → pause (… ms)

9 passed, 0 failed
```
Then it prints an `https://murph-voice.….ts.net` address. **Write it down.**

If anything says **FAIL** or **STOP**, send Claude a screenshot of the last 30 lines.

## Step 4: Open it on your devices (5 min)

1. On your **laptop**, make sure Tailscale is on, then open the `https://…ts.net` address from Step 3.
2. On your **iPhone**: turn Tailscale on, open the address in **Safari**, tap **Share** → **Add to Home Screen**. It then opens like an app.
3. The first time you tap the 🎙 button, allow the microphone.

✅ **Checkpoint:** drop in a PDF, press ▶, and it reads aloud in a natural voice. Settings (⚙) shows "Murph voices" selected.

---

## Everyday commands (on the VM)

| To… | Run |
|---|---|
| See if everything is running | `cd ~/murph-vercel-app/deploy && docker compose ps` |
| Re-run the health check | `cd ~/murph-vercel-app/deploy && ./smoke-test.sh` |
| Update to the newest version | `cd ~/murph-vercel-app && git pull && cd deploy && ./install.sh` |
| Restart everything | `cd ~/murph-vercel-app/deploy && docker compose restart` |
| See an engine's log | `docker compose logs --tail 100 kokoro` (or `whisper`, `ollama`, `web`) |
| Use the bigger, smarter Qwen | `cd ~/murph-vercel-app/deploy && nano .env`, change the line to `LLM_MODEL=qwen3:32b`, save (Ctrl+O, Enter, Ctrl+X), then run `./install.sh` |

Everything starts again by itself after a reboot.

## If something goes wrong

| What you see | What to do |
|---|---|
| App says "Murph voice server not reachable" | Turn Tailscale on, on that device. Then tap **Retry**. |
| Page won't open at all | On the VM run `docker compose ps`. Every line should say `running`. If not, run `./install.sh` again. |
| 🎙 says "Microphone problem" | Open the `https://` address, not `http://`. On iPhone: Settings → Safari → Microphone → Allow. |
| Voice commands are ignored while it's reading | Start with the wake word: "**Reader**, pause". |
| Install says "Docker can't see the GPU" | Redo Guide 1, step C4. |

## Where your data lives

- **Your documents, notes, highlights, reminders and reading positions** are saved in the browser on each device. They are never sent to the server. Your phone and laptop each keep their own copy. To clear a device, delete the documents in the app's library.
- **The server** only receives the sentence being read (to make the voice), the few seconds of audio after you speak a command, and the text of a section you ask it to summarize. None of it is stored or sent to the internet.
