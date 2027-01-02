import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  isLocaleCode
} from './schema.ts';
import { hasMessageTranslation, translateMessage } from '../../i18n/ui-messages.js';

const textSources = new WeakMap();
const attributeSources = new WeakMap();
const titleSource = document.title;
let activeLocale = DEFAULT_LOCALE;

function normalizeText(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function translateTextNode(node) {
  const current = node.nodeValue;
  const previous = textSources.get(node);
  const source = previous && current === previous.rendered ? previous.source : current;
  const normalizedSource = normalizeText(source);
  const translated = translateMessage(normalizedSource, activeLocale);
  const leading = source.match(/^\s*/)?.[0] ?? '';
  const trailing = source.match(/\s*$/)?.[0] ?? '';
  const rendered = translated ? `${leading}${translated}${trailing}` : source;

  textSources.set(node, { source, rendered });
  if (current !== rendered) node.nodeValue = rendered;
}

function translateAttribute(element, attribute) {
  const current = element.getAttribute(attribute);
  if (current === null) return;

  let sources = attributeSources.get(element);
  if (!sources) {
    sources = new Map();
    attributeSources.set(element, sources);
  }

  const previous = sources.get(attribute);
  const source = previous && current === previous.rendered ? previous.source : current;
  const normalizedSource = normalizeText(source);
  const rendered = translateMessage(normalizedSource, activeLocale);
  sources.set(attribute, { source, rendered });
  if (current !== rendered) element.setAttribute(attribute, rendered);
}

function translateElement(element) {
  if (element.matches('#languageSelect option')) return;
  ['aria-label', 'title', 'placeholder', 'alt'].forEach(attribute => translateAttribute(element, attribute));
  element.querySelectorAll('[aria-label], [title], [placeholder], [alt]').forEach(child => {
    if (!child.matches('#languageSelect option')) {
      ['aria-label', 'title', 'placeholder', 'alt'].forEach(attribute => translateAttribute(child, attribute));
    }
  });

  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!normalizeText(node.nodeValue)) return NodeFilter.FILTER_REJECT;
      if (node.parentElement?.closest('script, style, noscript, #languageSelect')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  while (walker.nextNode()) translateTextNode(walker.currentNode);
}

function applyLocale(locale) {
  activeLocale = locale;
  const metadata = SUPPORTED_LOCALES[locale];
  document.documentElement.lang = metadata.code;
  document.documentElement.dir = metadata.dir;
  if (document.body) translateElement(document.body);
  document.title = translateMessage(titleSource, locale);
  window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  document.dispatchEvent(new CustomEvent('medtrack:localechange', {
    detail: { locale }
  }));
}

export function getLocale() {
  return activeLocale;
}

export function setLocale(locale) {
  if (!isLocaleCode(locale)) {
    throw new RangeError(`Unsupported locale: ${locale}`);
  }
  applyLocale(locale);
}

export function initializeI18n(languageSelect) {
  if (!languageSelect) return;

  Object.values(SUPPORTED_LOCALES).forEach(({ code, nativeLabel }) => {
    const option = document.createElement('option');
    option.value = code;
    option.textContent = nativeLabel;
    languageSelect.append(option);
  });

  const savedLocale = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  const initialLocale = savedLocale && isLocaleCode(savedLocale) ? savedLocale : DEFAULT_LOCALE;
  const observer = new MutationObserver(records => {
    records.forEach(record => {
      if (record.type === 'characterData') {
        translateTextNode(record.target);
        return;
      }
      record.addedNodes.forEach(node => {
        if (node.nodeType === Node.TEXT_NODE) translateTextNode(node);
        else if (node.nodeType === Node.ELEMENT_NODE) translateElement(node);
      });
    });
  });

  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  languageSelect.addEventListener('change', () => {
    if (isLocaleCode(languageSelect.value)) setLocale(languageSelect.value);
  });
  window.medtrackI18n = { getLocale, setLocale, translateMessage, hasMessageTranslation };
  applyLocale(initialLocale);
}
