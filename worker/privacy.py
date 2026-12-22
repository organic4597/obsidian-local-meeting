"""Local-only permission hardening and retention for private recording sessions."""
import os
import stat
from pathlib import Path

DIR_MODE = 0o700
FILE_MODE = 0o600


def secure_session_tree(directory):
    """Make an existing session tree private, skipping symlinks and missing paths."""
    root = Path(directory)
    try:
        info = os.lstat(root)
    except OSError:
        return False
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
        return False
    os.chmod(root, DIR_MODE)
    for current, dirnames, filenames in os.walk(root, followlinks=False):
        current_path = Path(current)
        for name in list(dirnames):
            path = current_path / name
            try:
                mode = os.lstat(path).st_mode
            except OSError:
                continue
            if stat.S_ISLNK(mode) or not stat.S_ISDIR(mode):
                dirnames.remove(name)
                continue
            try:
                os.chmod(path, DIR_MODE)
            except OSError:
                pass
        for name in filenames:
            path = current_path / name
            try:
                mode = os.lstat(path).st_mode
            except OSError:
                continue
            if not stat.S_ISREG(mode):
                continue
            try:
                os.chmod(path, FILE_MODE)
            except OSError:
                pass
    return True
