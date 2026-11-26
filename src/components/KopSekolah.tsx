import type { SchoolSettings } from '../types/cbt';
import { GraduationCap } from 'lucide-react';

interface KopSekolahProps {
  settings: SchoolSettings;
  variant?: 'home' | 'exam' | 'report';
}

export function KopSekolah({ settings, variant = 'home' }: KopSekolahProps) {
  const isCompact = variant === 'exam';
  const isReport = variant === 'report';

  return (
    <div
      className={`${
        isReport
          ? 'bg-white text-slate-950 border-b-2 border-slate-900'
          : 'bg-white dark:bg-[#0D2142] border-b-2 border-[#0C1F3F] dark:border-blue-800'
      } ${isCompact ? 'px-4 py-2.5' : 'px-4 sm:px-8 py-4 sm:py-5'}`}
    >
      {settings.kopImageUrl ? (
        <div className="max-w-5xl mx-auto">
          <img
            src={settings.kopImageUrl}
            alt={`Kop ${settings.schoolName}`}
            referrerPolicy="no-referrer"
            className={`w-full object-contain mx-auto ${isCompact ? 'max-h-16' : 'max-h-28'}`}
          />
        </div>
      ) : (
        <div className="max-w-5xl mx-auto flex items-center gap-3 sm:gap-5">
          {/* Logo Sekolah selalu di sebelah kiri Kop */}
          <div
            className={`${
              isCompact ? 'w-11 h-11 sm:w-12 sm:h-12' : 'w-14 h-14 sm:w-20 sm:h-20'
            } shrink-0 rounded-xl ${
              isReport
                ? 'bg-slate-50 border border-slate-200'
                : 'bg-blue-50/60 dark:bg-white/95 border border-blue-100 dark:border-blue-800'
            } flex items-center justify-center overflow-hidden`}
          >
            {settings.logoUrl ? (
              <img
                src={settings.logoUrl}
                alt={`Logo ${settings.schoolName}`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain p-1"
              />
            ) : (
              <GraduationCap className="w-8 h-8 text-[#0057FF]" />
            )}
          </div>
          <div className="flex-1 text-center min-w-0">
            <p
              className={`${
                isCompact ? 'text-[10px] sm:text-xs' : 'text-xs sm:text-sm'
              } font-semibold tracking-wide ${
                isReport ? 'text-slate-700' : 'text-slate-700 dark:text-blue-200'
              } uppercase truncate`}
            >
              {settings.kopHeaderLine1}
            </p>
            <p
              className={`${
                isCompact ? 'text-[11px] sm:text-xs' : 'text-xs sm:text-base'
              } font-bold tracking-wide ${
                isReport ? 'text-slate-800' : 'text-[#0C1F3F] dark:text-white'
              } uppercase truncate`}
            >
              {settings.kopHeaderLine2}
            </p>
            <h2
              className={`${
                isCompact ? 'text-sm sm:text-base' : 'text-base sm:text-2xl'
              } font-extrabold tracking-tight ${
                isReport ? 'text-slate-950' : 'text-[#0057FF] dark:text-orange-400'
              } uppercase`}
            >
              {settings.kopHeaderLine3 || settings.schoolName}
            </h2>
            {!isCompact && (
              <>
                <p
                  className={`text-[11px] sm:text-xs mt-0.5 truncate ${
                    isReport ? 'text-slate-600' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {settings.address}
                </p>
                <p
                  className={`text-[10px] sm:text-xs truncate ${
                    isReport ? 'text-slate-500' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {settings.kopSubtext}
                </p>
              </>
            )}
          </div>
          <div
            className={`hidden sm:flex flex-col items-end justify-center shrink-0 text-right ${
              isCompact ? 'text-[11px]' : 'text-xs'
            } ${isReport ? 'text-slate-700' : 'text-slate-600 dark:text-blue-200'}`}
          >
            <span
              className={`font-semibold ${
                isReport ? 'text-slate-900' : 'text-[#0C1F3F] dark:text-white'
              }`}
            >
              {settings.activityType}
            </span>
            <span className="text-[#F97316] font-semibold">
              TP {settings.academicYear} · {settings.semester}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
