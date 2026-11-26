import { useEffect, useRef } from 'react';
import katex from 'katex';

function KatexFormula({ formula, displayMode = false }: { formula: string; displayMode?: boolean }) {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!spanRef.current) return;
    try {
      katex.render(formula, spanRef.current, {
        displayMode,
        throwOnError: false,
        trust: false,
        strict: false,
      });
    } catch {
      if (spanRef.current) {
        spanRef.current.textContent = formula;
      }
    }
  }, [formula, displayMode]);

  return <span ref={spanRef} className={displayMode ? 'block my-2 overflow-x-auto' : 'inline-block align-middle mx-0.5'} />;
}

function hasArabicChars(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(text);
}

interface MathArabicRendererProps {
  text: string;
  mathFormula?: string;
  arabicText?: string;
  className?: string;
}

export function MathArabicRenderer({
  text,
  mathFormula,
  arabicText,
  className = '',
}: MathArabicRendererProps) {
  // Parse inline $...$ dan block $$...$$ secara aman tanpa innerHTML raw
  const tokens: Array<{ kind: 'text' | 'math-inline' | 'math-block'; value: string }> = [];
  const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(text || '');

  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'text', value: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('$$') && raw.endsWith('$$')) {
      tokens.push({ kind: 'math-block', value: raw.slice(2, -2).trim() });
    } else {
      tokens.push({ kind: 'math-inline', value: raw.slice(1, -1).trim() });
    }
    lastIndex = regex.lastIndex;
    match = regex.exec(text || '');
  }
  if (lastIndex < (text || '').length) {
    tokens.push({ kind: 'text', value: text.slice(lastIndex) });
  }

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="whitespace-pre-wrap break-words leading-relaxed">
        {tokens.map((tok, idx) => {
          if (tok.kind === 'math-block') {
            return <KatexFormula key={idx} formula={tok.value} displayMode />;
          }
          if (tok.kind === 'math-inline') {
            return <KatexFormula key={idx} formula={tok.value} displayMode={false} />;
          }
          const isArabic = hasArabicChars(tok.value);
          return (
            <span
              key={idx}
              dir={isArabic ? 'rtl' : 'auto'}
              className={isArabic ? 'font-arabic text-xl inline-block' : ''}
            >
              {tok.value}
            </span>
          );
        })}
      </div>

      {mathFormula && mathFormula.trim() && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 overflow-x-auto">
          <KatexFormula formula={mathFormula.trim()} displayMode />
        </div>
      )}

      {arabicText && arabicText.trim() && (
        <div
          dir="rtl"
          className="font-arabic text-2xl sm:text-3xl text-slate-900 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 text-right"
        >
          {arabicText.trim()}
        </div>
      )}
    </div>
  );
}
