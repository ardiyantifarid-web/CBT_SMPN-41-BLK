import {
  Atom,
  Award,
  BookOpen,
  Calculator,
  Compass,
  Globe,
  GraduationCap,
  PenTool,
} from 'lucide-react';

const FLOATING_ITEMS = [
  { Icon: BookOpen, pos: 'top-6 left-[4%]', anim: 'animate-float-a', color: 'text-[#0057FF]/20 dark:text-blue-400/20', size: 'w-8 h-8 sm:w-10 sm:h-10' },
  { Icon: GraduationCap, pos: 'top-10 right-[6%]', anim: 'animate-float-b', color: 'text-[#F97316]/25 dark:text-orange-400/25', size: 'w-9 h-9 sm:w-12 sm:h-12' },
  { Icon: Calculator, pos: 'bottom-10 left-[8%]', anim: 'animate-float-b', color: 'text-[#F97316]/20 dark:text-orange-400/20', size: 'w-7 h-7 sm:w-9 sm:h-9' },
  { Icon: Compass, pos: 'top-1/2 left-[46%] hidden md:block', anim: 'animate-float-a', color: 'text-[#0057FF]/15 dark:text-blue-300/15', size: 'w-8 h-8' },
  { Icon: Atom, pos: 'bottom-8 right-[10%]', anim: 'animate-float-a', color: 'text-[#0057FF]/20 dark:text-blue-400/20', size: 'w-8 h-8 sm:w-10 sm:h-10' },
  { Icon: PenTool, pos: 'top-24 left-[28%] hidden sm:block', anim: 'animate-float-b', color: 'text-[#F97316]/20 dark:text-orange-400/20', size: 'w-7 h-7' },
  { Icon: Globe, pos: 'bottom-16 left-[34%] hidden lg:block', anim: 'animate-float-a', color: 'text-[#0057FF]/15 dark:text-blue-400/15', size: 'w-9 h-9' },
  { Icon: Award, pos: 'top-1/3 right-[24%] hidden sm:block', anim: 'animate-float-b', color: 'text-[#F97316]/20 dark:text-orange-400/20', size: 'w-8 h-8' },
];

export function FloatingEduIcons() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden z-0 select-none">
      {FLOATING_ITEMS.map(({ Icon, pos, anim, color, size }, idx) => (
        <div
          key={idx}
          className={`absolute ${pos} ${anim} ${color}`}
          style={{ animationDelay: `${idx * 0.7}s` }}
        >
          <Icon className={size} strokeWidth={1.6} />
        </div>
      ))}
    </div>
  );
}
