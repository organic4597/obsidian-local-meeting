"""Small locale helper for the user-run installer.

Korean is the source language. `LOCAL_MEETING_LANG=en` selects English;
anything else keeps the existing Korean behavior.
"""
import json
import os
from pathlib import Path

SUPPORTED_LANGUAGES = ('ko', 'en')
_language = 'ko'
_catalog = None


def _load_catalog():
    global _catalog
    if _catalog is None:
        path = Path(__file__).resolve().parent / 'locales' / 'en.json'
        try:
            _catalog = json.loads(path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            _catalog = {}
    return _catalog


def set_language(language):
    global _language
    value = str(language or '').strip().lower()
    _language = 'en' if value.startswith('en') else 'ko'


def get_language():
    return _language


def is_supported(language):
    return str(language or '').strip().lower() in SUPPORTED_LANGUAGES


def detect_language():
    """Read LOCAL_MEETING_LANG; default to Korean."""
    value = os.environ.get('LOCAL_MEETING_LANG', '')
    return 'en' if str(value).strip().lower().startswith('en') else 'ko'


def t(message, **variables):
    text = message
    if _language == 'en':
        text = _load_catalog().get(message, message)
    for name, value in variables.items():
        text = text.replace('{' + name + '}', str(value))
    return text