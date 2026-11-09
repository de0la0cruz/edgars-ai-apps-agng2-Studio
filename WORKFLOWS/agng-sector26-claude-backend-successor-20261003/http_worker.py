"""One HTTPS POST, no tools, redirects, retries, config files or model fallback.

Not an admission surface. The parent checks all policy and owns the hard deadline.
Uses only the Python standard library. Credential enters via private environment.
Never prints response headers, request, key, stderr detail or exception text.
"""
import http.client
import json
import os
import ssl
import sys

def main():
    packet = json.loads(sys.stdin.buffer.read(1024 * 1024 + 1))
    body = packet['body'].encode('utf-8')
    if len(body) > 1024 * 1024:
        return 2
    conn = http.client.HTTPSConnection('api.anthropic.com', 443,
        timeout=packet['timeout'], context=ssl.create_default_context())
    try:
        conn.request('POST', '/v1/messages', body=body, headers={
            'Content-Type': 'application/json', 'anthropic-version': '2023-06-01',
            'x-api-key': os.environ['ANTHROPIC_API_KEY']})
        response = conn.getresponse()
        # Only status and bounded body leave worker; no headers/credentials.
        sys.stdout.buffer.write(str(response.status).encode() + b'\n')
        left = packet['limit'] + 1
        while left:
            chunk = response.read(min(left, 65536))
            if not chunk:
                break
            sys.stdout.buffer.write(chunk)
            sys.stdout.buffer.flush()
            left -= len(chunk)
        return 0 if left else 3
    finally:
        conn.close()

if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except Exception:
        raise SystemExit(2)
