import { Moon, Sun } from 'lucide-react';
import type { ThemeMode } from '../types/cbt';

interface ThemeToggleProps {
  theme: ThemeMode;
  onToggle: () => void;
  compact?: boolean;
}

export function ThemeToggle({ theme, onToggle, compact = false }: ThemeToggleProps) {
  const isDark = theme === 'dark';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={isDark ? 'Aktifkan Mode Terang' : 'Aktifkan Mode Gelap'}
      title={isDark ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
      className={`inline-flex items-center gap-1.5 rounded-xl border transition-colors font-semibold text-xs shrink-0 ${
        compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
      } ${
        isDark
          ? 'bg-slate-800/90 border-blue-800 text-orange-300 hover:bg-slate-700'
          : 'bg-white border-slate-200 text-[#0C1F3F] hover:bg-blue-50'
      }`}
    >
      {isDark ? <Sun className="w-4 h-4 text-[#F97316]" /> : <Moon className="w-4 h-4 text-[#0057FF]" />}
      <span className="hidden sm:inline">{isDark ? 'Terang' : 'Gelap'}</span>
    </button>
  );
}
