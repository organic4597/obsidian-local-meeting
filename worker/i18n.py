"""Source-string localization for worker user-facing messages.

Korean is the source language and the default. Locale files use the shared
``{locale, label, asr, messages, worker, installer, native}`` schema and are
discovered at runtime from configured locale directories plus the bundled
``worker/locales`` and support ``locales`` directories. Worker translations use
the ``worker`` map first, then ``messages``; missing entries fall back to
English and finally to the Korean source string.
"""
import json
import os
import re
import sys
from pathlib import Path

DEFAULT_LANGUAGE = 'ko'
SUPPORTED_LANGUAGES = ('ko', 'en')
LANGUAGE_NAMES = {'ko': 'Korean', 'en': 'English'}
LOCALE_ENV = 'LOCAL_MEETING_LOCALE_DIR'
_LOCALE_PATTERN = re.compile(r'^[A-Za-z0-9-]{2,35}$')
_SECTIONS = ('messages', 'worker', 'installer', 'native')
_MISSING = object()

_language = DEFAULT_LANGUAGE
_catalogs = None
_explicit_directories = []
_legacy_english = None


def _default_directories():
    """Return bundled/support locale directories, best match first.

    The support tree stores ``worker/`` and ``locales/`` as siblings, so the
    repository root ``locales/`` (or an installed ``support/locales``) is the
    shared locale source. The extra candidates keep staged ``dist/support``
    layouts working without configuration.
    """
    here = Path(__file__).resolve().parent
    return [
        here / 'locales',
        here.parent / 'locales',
        here.parent / 'support' / 'locales',
        here.parent.parent / 'support' / 'locales',
    ]


def _environment_directories():
    raw = os.environ.get(LOCALE_ENV, '')
    return [part for part in raw.split(os.pathsep) if part]


def _dedupe(paths):
    result = []
    seen = set()
    for value in paths:
        if value is None:
            continue
        path = Path(value)
        try:
            key = str(path.resolve())
        except OSError:
            key = str(path)
        if key in seen:
            continue
        seen.add(key)
        result.append(path)
    return result


def _string_map(value):
    if value is _MISSING:
        return {}
    if not isinstance(value, dict):
        return None
    if any(not isinstance(key, str) or not isinstance(item, str) for key, item in value.items()):
        return None
    return dict(value)


def _read_locale_file(path):
    """Parse one locale file, returning None for invalid/mismatched metadata."""
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError, TypeError):
        return None
    if not isinstance(data, dict):
        return None
    locale = data.get('locale')
    if not isinstance(locale, str) or not _LOCALE_PATTERN.fullmatch(locale):
        return None
    if locale != path.stem:
        return None
    label = data.get('label')
    if not isinstance(label, str) or not label.strip():
        return None
    asr_value = data.get('asr', _MISSING)
    asr = None
    if asr_value is not _MISSING:
        if not isinstance(asr_value, dict):
            return None
        code = asr_value.get('code')
        name = asr_value.get('name')
        if not isinstance(code, str) or not isinstance(name, str):
            return None
        asr = {'code': code, 'name': name}
    maps = {}
    for section in _SECTIONS:
        values = _string_map(data.get(section, _MISSING))
        if values is None:
            return None
        maps[section] = values
    return {'locale': locale, 'label': label.strip(), 'asr': asr, **maps}


def _load_legacy_english():
    """Load the bundled flat worker/locales/en.json compatibility catalog."""
    global _legacy_english
    if _legacy_english is None:
        path = Path(__file__).resolve().parent / 'locales' / 'en.json'
        try:
            data = json.loads(path.read_text(encoding='utf-8'))
        except (OSError, ValueError, TypeError):
            data = {}
        _legacy_english = data if isinstance(data, dict) and all(
            isinstance(key, str) and isinstance(value, str) for key, value in data.items()
        ) else {}
    return _legacy_english


def _load_catalogs():
    global _catalogs, _explicit_directories
    explicit = _dedupe([*_explicit_directories, *_environment_directories()])
    directories = _dedupe([*explicit, *_default_directories()])
    catalogs = {}
    for directory in directories:
        try:
            paths = sorted(directory.glob('*.json'))
        except OSError:
            continue
        for path in paths:
            entry = _read_locale_file(path)
            if entry is None or entry['locale'] in catalogs:
                continue
            catalogs[entry['locale']] = entry
    _catalogs = catalogs


def _ensure_loaded():
    if _catalogs is None:
        _load_catalogs()


def configure(directories=None):
    """Load locale files from ``directories`` and the default locations.

    ``directories`` may be one path or an iterable of paths. Earlier paths win
    over later paths and the defaults. ``LOCAL_MEETING_LOCALE_DIR`` (path-list
    separated) is also honored so child worker processes share the same files.
    """
    global _language, _explicit_directories
    if directories is None:
        values = []
    elif isinstance(directories, (str, os.PathLike)):
        values = [directories]
    else:
        values = list(directories)
    _explicit_directories = _dedupe([*values, *_environment_directories()])
    _load_catalogs()
    if _language not in SUPPORTED_LANGUAGES and _language not in _catalogs:
        _language = DEFAULT_LANGUAGE


def locale_directories():
    """Return explicitly configured directories for child process args."""
    _ensure_loaded()
    return [str(path) for path in _explicit_directories]


def available_languages():
    """Return selectable locale codes with built-in Korean/English first."""
    _ensure_loaded()
    extras = sorted(locale for locale in _catalogs if locale not in SUPPORTED_LANGUAGES)
    return [*SUPPORTED_LANGUAGES, *extras]


def is_supported(value):
    _ensure_loaded()
    return value in SUPPORTED_LANGUAGES or value in _catalogs


def set_language(language):
    """Set the active locale, falling back to Korean for unsupported values."""
    global _language
    _language = language if is_supported(language) else DEFAULT_LANGUAGE


def get_language():
    return _language


def _asr(locale):
    entry = _catalogs.get(locale) if _catalogs is not None else None
    if entry and entry.get('asr'):
        return entry['asr']
    if locale == 'ko':
        return {'code': 'ko', 'name': 'Korean'}
    if locale == 'en':
        return {'code': 'en', 'name': 'English'}
    return {'code': locale, 'name': locale}


def language_name(language=None):
    """Return the ASR language name (for example ``Xx``) for a locale code."""
    _ensure_loaded()
    code = get_language() if language is None else language
    if not is_supported(code):
        code = DEFAULT_LANGUAGE
    return _asr(code)['name']


def language_code(language=None):
    """Return the ASR language code (for example ``xx``) for a locale code."""
    _ensure_loaded()
    code = get_language() if language is None else language
    if not is_supported(code):
        code = DEFAULT_LANGUAGE
    return _asr(code)['code']


def _usable(value):
    return isinstance(value, str) and bool(value.strip())


def _lookup(locale, source):
    entry = _catalogs.get(locale)
    if entry:
        for section in ('worker', 'messages'):
            value = entry[section].get(source)
            if _usable(value):
                return value
    if locale == 'en':
        value = _load_legacy_english().get(source)
        if _usable(value):
            return value
    return None


def t(source, **variables):
    """Translate a source string, interpolating ``{name}`` placeholders.

    Lookup order is the active locale's ``worker`` map, its ``messages`` map,
    bundled English, then the Korean source. Blank translations are treated as
    missing so they cannot erase the source text.
    """
    _ensure_loaded()
    text = None
    if _language != DEFAULT_LANGUAGE:
        text = _lookup(_language, source)
        if text is None and _language != 'en':
            text = _lookup('en', source)
    if text is None:
        text = source
    for name, value in variables.items():
        text = text.replace('{' + name + '}', str(value))
    return text


# Worker scripts import this module as top-level ``i18n`` (the worker directory
# is on sys.path), while callers may import ``worker.i18n``. Share one module
# object so both import styles observe the same active language.
_module = sys.modules[__name__]
sys.modules.setdefault('i18n', _module)
sys.modules.setdefault('worker.i18n', _module)