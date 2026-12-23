"""Storage snapshots for local administrators, restored to a fresh directory."""
import json
import os
import re
import secrets
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path

def directory(store):
    return store.data/'backups'

def create(store, daily=False, rolling=False):
    with store.lock:
        date=datetime.now(timezone.utc).strftime('%Y%m%d')
        suffix='latest' if rolling else 'daily' if daily else secrets.token_hex(5)
        root=directory(store)
        root.mkdir(mode=0o700,exist_ok=True)
        target=root/(date+'-'+suffix+'.zip')
        if daily and target.exists(): return target.name
        archive=store.archive()
        if not archive.is_dir(): raise OSError('archive unavailable')
        with tempfile.NamedTemporaryFile(dir=root,delete=False) as f:
            pending=Path(f.name)
        try:
            with zipfile.ZipFile(pending,'w',zipfile.ZIP_DEFLATED) as z:
                z.write(store.config_file,'config.json')
                for base in [archive/'projects',*archive.glob('REQ-*')]:
                    if not base.is_dir() or base.is_symlink(): continue
                    for path in base.rglob('*'):
                        if path.suffix not in {'.json','.md'} or path.is_symlink() or not path.is_file(): continue
                        rel=path.relative_to(archive)
                        if any(part.startswith('.') for part in rel.parts): continue
                        z.write(path,'archive/'+rel.as_posix())
            with zipfile.ZipFile(pending) as z:
                if z.testzip(): raise OSError('incomplete backup')
            os.replace(pending,target)
        finally: pending.unlink(missing_ok=True)
        return target.name

def restore_copy(store,name):
    if not re.fullmatch(r'[0-9]{8}-(daily|latest|[a-f0-9]{10})\.zip',name): raise ValueError()
    with zipfile.ZipFile(directory(store)/name) as z:
        if z.testzip(): raise ValueError()
        config=json.loads(z.read('config.json'))
        if not isinstance(config.get('users'),list): raise ValueError()
        root=Path(tempfile.mkdtemp(prefix='restored-',dir=directory(store)))
        (root/'archive').mkdir()
        for member in z.namelist():
            if member=='config.json': continue
            dest=(root/member).resolve()
            if not member.startswith('archive/') or not dest.is_relative_to(root.resolve()/'archive'): raise ValueError()
            if dest.suffix=='.json': json.loads(z.read(member))
            dest.parent.mkdir(parents=True,exist_ok=True)
            dest.write_bytes(z.read(member))
        config['archive']=str((root/'archive').resolve())
        (root/'config.json').write_text(json.dumps(config,ensure_ascii=False),encoding='utf-8')
        return str(root)

def route(h,store,body,Problem):
    root=directory(store)
    if h.client_address[0] not in ['127.0.0.1','::1']: raise Problem('백업 관리는 서버 PC에서 진행하세요.',403)
    if h.command=='POST':
        try:
            if 'restore' in body: return h.send({'copy':restore_copy(store,body['restore'])})
            create(store)
        except (zipfile.BadZipFile,ValueError,KeyError,OSError):
            raise Problem('백업 파일과 저장소 상태를 확인하세요. 원본은 유지됩니다.',503)
    return h.send({'folder':str(root),'files':sorted((p.name for p in root.glob('*.zip')),reverse=True),
                   'error':getattr(store,'backup_error',False)})
