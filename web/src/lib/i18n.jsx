// UI wording comes from /content/strings.json (owned by Person B), fetched at runtime so
// wording changes need no rebuild. Lookup: chosen language -> English -> the key itself.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const StringsContext = createContext(null);
const usable = (v) => typeof v === 'string' && v !== '' && v !== 'TODO';

export function StringsProvider({ initialLang = 'en', children }) {
  const [table, setTable] = useState(null);
  const [lang, setLang] = useState(initialLang);

  useEffect(() => {
    let live = true;
    fetch('/content/strings.json', { cache: 'no-cache' })
      .then((r) => r.json())
      .then((json) => live && setTable(json))
      .catch(() => live && setTable({}));
    return () => { live = false; };
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = useCallback((key, vars) => {
    let v = table?.[lang]?.[key];
    if (!usable(v)) v = table?.en?.[key];
    if (!usable(v)) v = key;
    if (vars) v = v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
    return v;
  }, [table, lang]);

  const value = useMemo(() => ({ t, lang, setLang, ready: Boolean(table) }), [t, lang, table]);
  if (!table) return null; // strings load in one small request; avoids a flash of raw keys
  return <StringsContext.Provider value={value}>{children}</StringsContext.Provider>;
}

export function useStrings() {
  return useContext(StringsContext);
}

/** Sets document.title as "<page> · LostPoint". */
export function usePageTitle(key) {
  const { t } = useStrings();
  useEffect(() => {
    document.title = `${t(key)} · ${t('app.name')}`;
  }, [t, key]);
}
