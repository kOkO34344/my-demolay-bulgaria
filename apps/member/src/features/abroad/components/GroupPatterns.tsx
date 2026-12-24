import { groupPatternId, type JurisdictionGroup } from '../jurisdictions';

/**
 * One SVG pattern per group, so a group is told apart by its pattern as well as its colour
 * (solid, diagonal lines, cross-hatch, dots, horizontal lines). Rendered once per page; the map
 * and the legend swatches refer to the same ids.
 */
export function GroupPatterns({ prefix }: { prefix: string }) {
  return (
    <svg aria-hidden="true" focusable="false" width="0" height="0" className="absolute">
      <defs>
        <pattern
          id={groupPatternId(prefix, 'bulgaria')}
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
        >
          <rect width="8" height="8" className="fill-brand-oxford dark:fill-brand-gold" />
        </pattern>
        <pattern
          id={groupPatternId(prefix, 'regionX')}
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="8" height="8" className="fill-brand-sapphire-tint" />
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="8"
            strokeWidth="4"
            className="stroke-brand-sapphire-shade"
          />
        </pattern>
        <pattern
          id={groupPatternId(prefix, 'czechia')}
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
        >
          <rect width="8" height="8" className="fill-brand-beacon-tint" />
          <path d="M0 0 L8 8 M8 0 L0 8" strokeWidth="1.5" className="stroke-foreground" />
        </pattern>
        <pattern
          id={groupPatternId(prefix, 'regionIX')}
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
        >
          <rect width="8" height="8" className="fill-brand-ruby-tint" />
          <circle cx="4" cy="4" r="2" className="fill-brand-ruby-shade" />
        </pattern>
        <pattern
          id={groupPatternId(prefix, 'other')}
          width="8"
          height="8"
          patternUnits="userSpaceOnUse"
        >
          <rect width="8" height="8" className="fill-muted" />
          <line x1="0" y1="4" x2="8" y2="4" strokeWidth="2" className="stroke-muted-foreground" />
        </pattern>
      </defs>
    </svg>
  );
}

/** A small square filled with the group's pattern (legend and list). */
export function GroupSwatch({ prefix, group }: { prefix: string; group: JurisdictionGroup }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 16 16" className="size-5 shrink-0">
      <rect
        x="0.5"
        y="0.5"
        width="15"
        height="15"
        rx="2"
        fill={`url(#${groupPatternId(prefix, group)})`}
        className="stroke-foreground"
      />
    </svg>
  );
}
