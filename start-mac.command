#!/bin/zsh
set -eu
cd -- "${0:A:h}"
for runtime in "${REQUIREMENTS_PYTHON:-}" "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3" /opt/homebrew/bin/python3 /usr/local/bin/python3 python3; do
  if [[ -n "$runtime" ]] && "$runtime" -c 'import sys;sys.exit(sys.version_info < (3,11))' 2>/dev/null; then
    exec "$runtime" launch-mac.py
  fi
done
print 'Python 3.11 이상을 설치한 후 다시 실행하세요.'
exit 1
