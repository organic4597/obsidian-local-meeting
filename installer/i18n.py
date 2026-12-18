"""Runtime locale discovery for the user-run installer.

Korean is the source language and the default. Locale files use the shared
``locales/<code>.json`` schema; installer strings come from the ``installer``
section, falling back to ``messages``, then bundled English, then the Korean
source string.
"""
import json
import os
import re
from pathlib import Path

DEFAULT_LANGUAGE = 'ko'
BUILTIN_LANGUAGES = ('ko', 'en')
BUILTIN_LABELS = {'ko': '한국어', 'en': 'English'}
SUPPORTED_LANGUAGES = BUILTIN_LANGUAGES  # backwards-compatible alias
LOCALE_PATTERN = re.compile(r'^[A-Za-z0-9-]{2,35}$')
MAP_KEYS = ('messages', 'worker', 'installer', 'native')

_language = DEFAULT_LANGUAGE
_registry = None
_extra_directories = []


def _normalize_code(value):
    return str(value or '').strip().lower().replace('_', '-')


def _candidate_codes(value):
    """Return locale-code candidates for an env/system locale value."""
    text = str(value or '').strip()
    if not text:
        return []
    text = text.split('@', 1)[0].split('.', 1)[0]
    code = _normalize_code(text)
    if not code:
        return []
    candidates = [code]
    if '-' in code:
        base = code.split('-', 1)[0]
        if base and base not in candidates:
            candidates.append(base)
    return candidates


def _read_locale_file(path, legacy=False):
    """Load one locale file, returning None when it is not usable."""
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError, TypeError):
        return None
    if not isinstance(data, dict):
        return None
    if 'locale' not in data:
        # Legacy installer/locales/en.json is a flat installer catalog.
        if not legacy:
            return None
        code = path.stem
        if not LOCALE_PATTERN.fullmatch(code):
            return None
        if not all(isinstance(key, str) and isinstance(value, str) for key, value in data.items()):
            return None
        return {
            'locale': code,
            'label': BUILTIN_LABELS.get(code.lower(), code),
            'messages': {},
            'worker': {},
            'installer': dict(data),
            'native': {},
        }
    code = data.get('locale')
    label = data.get('label')
    if not isinstance(code, str) or not LOCALE_PATTERN.fullmatch(code) or code != path.stem:
        return None
    if not isinstance(label, str) or not label.strip():
        return None
    maps = {}
    for key in MAP_KEYS:
        value = data.get(key, {})
        if value is None:
            value = {}
        if not isinstance(value, dict):
            return None
        maps[key] = {
            source: translated
            for source, translated in value.items()
            if isinstance(source, str) and isinstance(translated, str)
        }
    return {'locale': code, 'label': label.strip(), **maps}


def _installer_catalog(file):
    """Merge messages then installer sections; installer wins, blanks ignored."""
    catalog = {}
    for section in ('messages', 'installer'):
        for source, translated in file.get(section, {}).items():
            if translated.strip():
                catalog[source] = translated
    return catalog


def _locale_directories():
    here = Path(__file__).resolve().parent
    bundle = here.parent
    directories = [(Path(path), False) for path in _extra_directories]
    directories.extend([
        (bundle / 'locales', False),
        (bundle / 'support' / 'locales', False),
        (here / 'locales', True),
    ])
    return directories


def _build_registry():
    registry = {}
    for directory, legacy in _locale_directories():
        try:
            paths = sorted(Path(directory).glob('*.json'))
        except OSError:
            continue
        for path in paths:
            file = _read_locale_file(path, legacy=legacy)
            if file is None:
                continue
            catalog = _installer_catalog(file)
            key = _normalize_code(file['locale'])
            entry = registry.get(key)
            if entry is None:
                if not (file.get('installer') or file.get('messages')):
                    # A file with no installer/messages section is not
                    # selectable for installer UI.
                    continue
                registry[key] = {
                    'locale': file['locale'],
                    'label': file['label'],
                    'catalog': dict(catalog),
                }
            else:
                # Duplicate locale: the higher-priority file wins, while
                # lower-priority files only fill missing keys.
                for source, translated in catalog.items():
                    entry['catalog'].setdefault(source, translated)
    for code in BUILTIN_LANGUAGES:
        registry.setdefault(code, {
            'locale': code,
            'label': BUILTIN_LABELS[code],
            'catalog': {},
        })
    return registry


def _ensure_registry():
    global _registry
    if _registry is None:
        _registry = _build_registry()
    return _registry


def configure(directories=None):
    """Set extra locale directories and rebuild the runtime registry.

    Configured directories take precedence over the bundle ``locales/``,
    ``support/locales`` and legacy ``installer/locales`` directories.
    """
    global _extra_directories, _registry, _language
    if directories is None:
        _extra_directories = []
    elif isinstance(directories, (str, bytes, os.PathLike)):
        _extra_directories = [Path(directories)]
    else:
        _extra_directories = [Path(path) for path in directories]
    _registry = None
    if _normalize_code(_language) not in _ensure_registry():
        _language = DEFAULT_LANGUAGE


def available_languages():
    """Return selectable locale codes, builtins first."""
    registry = _ensure_registry()
    languages = [registry[code]['locale'] for code in BUILTIN_LANGUAGES if code in registry]
    languages.extend(
        registry[key]['locale']
        for key in sorted(registry)
        if key not in BUILTIN_LANGUAGES
    )
    return languages


def locale_label(locale):
    """Return the self-name label for a locale code."""
    for candidate in _candidate_codes(locale):
        entry = _ensure_registry().get(candidate)
        if entry is not None:
            return entry['label']
    return str(locale or '').strip() or BUILTIN_LABELS[DEFAULT_LANGUAGE]


def set_language(language):
    """Set the active locale, falling back to Korean for unknown values."""
    global _language
    registry = _ensure_registry()
    for candidate in _candidate_codes(language):
        entry = registry.get(candidate)
        if entry is not None:
            _language = entry['locale']
            return
    _language = DEFAULT_LANGUAGE


def get_language():
    return _language


def is_supported(language):
    registry = _ensure_registry()
    return any(candidate in registry for candidate in _candidate_codes(language))


def _system_locale_values():
    return [os.environ.get('LC_ALL', ''), os.environ.get('LANG', '')]


def detect_language():
    """Resolve LOCAL_MEETING_LANG/system locale to an available locale.

    ``LOCAL_MEETING_LANG`` wins when set; unknown values fall back to Korean.
    System locales are mapped (``ja_JP`` -> ``ja``) only when a locale file
    supplies installer strings.
    """
    registry = _ensure_registry()
    env_value = os.environ.get('LOCAL_MEETING_LANG', '')
    if str(env_value).strip():
        for candidate in _candidate_codes(env_value):
            entry = registry.get(candidate)
            if entry is not None:
                return entry['locale']
        return DEFAULT_LANGUAGE
    for value in _system_locale_values():
        for candidate in _candidate_codes(value):
            entry = registry.get(candidate)
            if entry is not None:
                return entry['locale']
    return DEFAULT_LANGUAGE


def _catalog_for(language):
    entry = _ensure_registry().get(_normalize_code(language))
    return entry['catalog'] if entry is not None else {}


def t(message, /, **variables):
    """Translate a source string, interpolating ``{name}`` placeholders."""
    text = message
    if _language != DEFAULT_LANGUAGE:
        translated = _catalog_for(_language).get(message)
        if (not isinstance(translated, str) or not translated.strip()) and _language != 'en':
            translated = _catalog_for('en').get(message)
        if isinstance(translated, str) and translated.strip():
            text = translated
    for name, value in variables.items():
        text = text.replace('{' + name + '}', str(value))
    return text