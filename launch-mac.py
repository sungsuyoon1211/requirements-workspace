import json
import hashlib
import socket
import subprocess
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REVISION = hashlib.sha256(b''.join((ROOT / name).read_bytes() for name in sorted([*ROOT.glob('*.py'), *ROOT.glob('static/*.js'), *ROOT.glob('static/*.css'), ROOT/'static/index.html']))).hexdigest()[:12]
INSTANCE = 'requirements-workspace-mac-local-' + REVISION

def ready(port):
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/bootstrap', timeout=0.5) as response:
            return json.load(response).get('instance') == INSTANCE
    except Exception:
        return False

def main():
    port_file = ROOT / 'local-port.txt'
    try:
        port = int(port_file.read_text())
    except (OSError, ValueError):
        port = 8765
    if not ready(port):
        with socket.socket() as sock:
            try:
                sock.bind(('127.0.0.1', port))
            except OSError:
                sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        import sys
        with (ROOT / 'server.log').open('ab') as log:
            subprocess.Popen([sys.executable, str(ROOT / 'server.py'), '--host', '127.0.0.1', '--port', str(port), '--instance-id', INSTANCE], cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
        for _ in range(100):
            if ready(port):
                break
            time.sleep(0.1)
        else:
            raise RuntimeError('앱 시작에 실패했습니다. server.log를 확인해 주세요.')
        port_file.write_text(str(port))
    subprocess.run(['/usr/bin/open', f'http://127.0.0.1:{port}'], check=True)

if __name__ == '__main__':
    main()
