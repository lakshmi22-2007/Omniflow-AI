import React, { createContext, useContext, useEffect, useState } from 'react';
import { TRANSLATIONS, type Locale } from '../lib/i18n';

interface ThemeContextValue {
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: string) => string;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    const saved = window.localStorage.getItem('omniflow-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [locale, setLocaleState] = useState<Locale>(() => {
    if (typeof window === 'undefined') return 'en';
    const saved = window.localStorage.getItem('omniflow-locale');
    return saved === 'ta' ? 'ta' : 'en';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('omniflow-theme', theme);
  }, [theme]);

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    window.localStorage.setItem('omniflow-locale', next);
    document.documentElement.lang = next;
  };

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  const t = (key: string) => TRANSLATIONS[locale][key] ?? TRANSLATIONS.en[key] ?? key;

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, locale, setLocale, t }}>
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
