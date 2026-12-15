"""Source-string localization for worker user-facing messages.

Korean is the source language and the default. English translations live in
``locales/en.json`` keyed by the original Korean string. Unknown locales and
missing catalog entries fall back to the source string.
"""
import json
from pathlib import Path

DEFAULT_LANGUAGE = 'ko'
SUPPORTED_LANGUAGES = ('ko', 'en')
LANGUAGE_NAMES = {'ko': 'Korean', 'en': 'English'}

_language = DEFAULT_LANGUAGE
_catalog = None


def is_supported(value):
    return value in SUPPORTED_LANGUAGES


def set_language(language):
    """Set the active locale, falling back to Korean for unsupported values."""
    global _language
    _language = language if is_supported(language) else DEFAULT_LANGUAGE


def get_language():
    return _language


def language_name(language=None):
    """Return the ASR language name (Korean/English) for a locale code."""
    code = get_language() if language is None else language
    if not is_supported(code):
        code = DEFAULT_LANGUAGE
    return LANGUAGE_NAMES[code]


def _translations():
    global _catalog
    if _catalog is None:
        path = Path(__file__).resolve().parent / 'locales' / 'en.json'
        try:
            data = json.loads(path.read_text())
            _catalog = data if isinstance(data, dict) else {}
        except (OSError, ValueError, TypeError):
            _catalog = {}
    return _catalog


def t(source, **variables):
    """Translate a source string, interpolating ``{name}`` placeholders."""
    text = source if _language == DEFAULT_LANGUAGE else _translations().get(source, source)
    for name, value in variables.items():
        text = text.replace('{' + name + '}', str(value))
    return text


# Worker scripts import this module as top-level ``i18n`` (the worker directory
# is on sys.path), while callers may import ``worker.i18n``. Share one module
# object so both import styles observe the same active language.
import sys as _sys

_module = _sys.modules[__name__]
_sys.modules.setdefault('i18n', _module)
_sys.modules.setdefault('worker.i18n', _module)