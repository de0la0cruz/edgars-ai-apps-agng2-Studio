"""Create private mock-only configuration; refuse existing live configuration."""
from pathlib import Path
import os, secrets, shlex, re
root=Path(__file__).resolve().parent.parent
p=root/'.env'
expected={'MOCK_EXTERNAL_SERVICES':'true','CLOUD_BRIDGE_ENABLED':'false','DATABASE_URL':'postgres://agng:agng@127.0.0.1:15432/agng','REDIS_URL':'redis://127.0.0.1:16379'}
if p.exists():
    values={}
    allowed=set(expected)|{'NODE_ENV','APP_BASE_URL','AUTH_SECRET','TOKEN_ENCRYPTION_KEY','NORMALIZED_STORAGE_DIR','OPENAI_API_KEY','DROPBOX_APP_KEY','DROPBOX_APP_SECRET','TRUST_PROXY_HEADERS','LOG_LEVEL','AGNG_AEN_PROFILE'}
    for line in p.read_text().splitlines():
        if not line or line.startswith('#'): continue
        tokens=shlex.split(line)
        if len(tokens)!=1 or '=' not in tokens[0]: raise SystemExit('Existing .env is not canonical mock configuration.')
        k,v=tokens[0].split('=',1)
        if k not in allowed or k in values or line!=k+'='+shlex.quote(v): raise SystemExit('Existing .env is not canonical mock configuration.')
        values[k]=v
    if any(values.get(k)!=v for k,v in expected.items()):
        raise SystemExit('Existing .env is not this isolated mock profile; preserved unchanged.')
    for key in ('OPENAI_API_KEY','DROPBOX_APP_KEY','DROPBOX_APP_SECRET','CLOUD_BRIDGE_ENDPOINT'):
        if values.get(key): raise SystemExit('Provider configuration present; refuse mock launcher.')
    print('Existing isolated mock profile retained. No secrets printed.')
else:
    storage=Path.home()/'Library/Application Support/agng2 Studio/mock-normalized'
    storage.mkdir(parents=True,exist_ok=True,mode=0o700)
    values=dict(expected,NODE_ENV='development',APP_BASE_URL='http://localhost:3000',AUTH_SECRET=secrets.token_urlsafe(48),TOKEN_ENCRYPTION_KEY=__import__('base64').b64encode(secrets.token_bytes(32)).decode(),NORMALIZED_STORAGE_DIR=str(storage),OPENAI_API_KEY='',DROPBOX_APP_KEY='',DROPBOX_APP_SECRET='',TRUST_PROXY_HEADERS='false',LOG_LEVEL='info',AGNG_AEN_PROFILE='disabled')
    # Shell source-safe encoding; no interpolation or command substitution in values.
    body='\n'.join(k+'='+shlex.quote(v) for k,v in values.items())+'\n'
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,'w') as f:f.write(body)
    print('Created private mock-only .env. No secrets printed.')
