import { useEffect, useState, type ReactNode } from 'react';

export interface SectionLink {
  id: string;
  label: string;
  /** A count worth seeing before scrolling there, such as matches waiting for a person. */
  badge?: number;
  attention?: boolean;
}

/** One part of the case page. Every part is on the page at once; the links only scroll to it. */
export function Section({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={`section-${id}`}
      data-testid={`case-section-${id}`}
      aria-labelledby={`section-${id}-title`}
      className="scroll-mt-36"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={`section-${id}-title`} className="text-[15px] font-semibold tracking-tight text-ink-950">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Where a section counts as reached: just under the shell header and the sticky links. */
const READ_LINE_PX = 150;

/**
 * The section being read: the last one whose top has passed under the sticky links, or the last
 * section once the page can scroll no further.
 */
function useActiveSection(ids: string[]): string | undefined {
  const [active, setActive] = useState<string | undefined>(ids[0]);
  const key = ids.join(',');

  useEffect(() => {
    const order = key.split(',');
    let frame = 0;
    const update = () => {
      frame = 0;
      const atBottom =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4 &&
        window.scrollY > 0;
      let current = order[0];
      for (const id of order) {
        const top = document.getElementById(`section-${id}`)?.getBoundingClientRect().top;
        if (top !== undefined && top <= READ_LINE_PX) current = id;
      }
      setActive(atBottom ? order.at(-1) : current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [key]);

  return active;
}

export const scrollToSection = (id: string) =>
  document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export function SectionNav({ links }: { links: SectionLink[] }) {
  const active = useActiveSection(links.map((l) => l.id));
  const [nav, setNav] = useState<HTMLElement | null>(null);

  // On a narrow screen the links scroll sideways: keep the current one in view.
  useEffect(() => {
    const link = active ? nav?.querySelector<HTMLElement>(`[href="#section-${active}"]`) : null;
    if (!nav || !link) return;
    const left = link.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft || left + link.offsetWidth > nav.scrollLeft + nav.clientWidth) {
      nav.scrollTo({ left: Math.max(0, left - 24), behavior: 'smooth' });
    }
  }, [active, nav]);

  return (
    <nav
      ref={setNav}
      aria-label="Case sections"
      className="-mx-1 flex gap-1 overflow-x-auto px-1 [scrollbar-width:none]"
    >
      {links.map((link) => (
        <a
          key={link.id}
          href={`#section-${link.id}`}
          onClick={(e) => {
            e.preventDefault();
            scrollToSection(link.id);
          }}
          aria-current={active === link.id ? 'true' : undefined}
          data-testid={`case-section-link-${link.id}`}
          className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap transition-colors ${
            active === link.id ? 'bg-ink-950 text-white' : 'text-ink-600 hover:bg-ink-100/70'
          }`}
        >
          {link.label}
          {link.badge !== undefined && link.badge > 0 && (
            <span
              className={`rounded-full px-1.5 font-mono text-[10.5px] tabular ${
                active === link.id
                  ? 'bg-white/20 text-white'
                  : link.attention
                    ? 'bg-review-soft text-review'
                    : 'bg-ink-100 text-ink-600'
              }`}
            >
              {link.badge}
            </span>
          )}
        </a>
      ))}
    </nav>
  );
}
