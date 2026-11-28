#!/usr/bin/env bash
# Runs the end-to-end test through the production nginx config (deploy/nginx/default.conf.template),
# with the stand-in server playing Kokoro, Whisper and Ollama. Needs nginx installed locally.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"; chmod 755 "$work"; mkdir -m 777 "$work/body" "$work/proxy" "$work/fcgi" "$work/uwsgi" "$work/scgi"; trap 'nginx -c "$work/nginx.conf" -s stop 2>/dev/null || true; rm -rf "$work"' EXIT
python3 -I - "$here/../../deploy/nginx/default.conf.template" "$work/site.conf" "$here/../dist" <<'PY'
import sys, re
src, out, root = sys.argv[1:4]
env = {'KOKORO_UPSTREAM': '127.0.0.1:8787', 'WHISPER_UPSTREAM': '127.0.0.1:8787', 'OLLAMA_UPSTREAM': '127.0.0.1:8787',
       'STT_MODEL': 'test-stt', 'LLM_MODEL': 'test-llm', 'DEFAULT_VOICE': 'af_heart'}
t = open(src).read()
for k, v in env.items(): t = t.replace('${%s}' % k, v)
assert not re.search(r'\$\{[A-Z_]+\}', t), 'unfilled template variable'
# Local nginx (Ubuntu 1.24) predates `server … resolve`; the test upstream is a fixed IP, so drop it here only.
t = t.replace(' resolve;', ';').replace('resolver 127.0.0.11 valid=10s ipv6=off;', '')
t = t.replace('listen 8080;', 'listen 127.0.0.1:8790;').replace('root /usr/share/nginx/html;', f'root {root};')
open(out, 'w').write(t)
PY
cat > "$work/nginx.conf" <<CONF
worker_processes 1;
pid $work/nginx.pid;
error_log $work/error.log warn;
events {}
http {
  include /etc/nginx/mime.types;
  access_log off;
  client_body_temp_path $work/body; proxy_temp_path $work/proxy; fastcgi_temp_path $work/fcgi; uwsgi_temp_path $work/uwsgi; scgi_temp_path $work/scgi;
  include $work/site.conf;
}
CONF
nginx -t -c "$work/nginx.conf"
nginx -c "$work/nginx.conf"
echo "nginx (production config) on http://127.0.0.1:8790"
curl -fsI http://127.0.0.1:8790/ | grep -i -E 'content-security|x-frame' 
curl -fs http://127.0.0.1:8790/api/config.json; echo
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8790/api/llm/api/tags); echo "ollama admin path → $code (expect 404)"; [ "$code" = 404 ]
if [ "${NGINX_ONLY:-}" = 1 ]; then echo "nginx up; press Ctrl-C"; sleep "${HOLD:-60}"; exit 0; fi
APP_URL=http://127.0.0.1:8790 node "$here/run.mjs"
