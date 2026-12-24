import { useTranslation } from 'react-i18next';

import { COUNTRY_SHAPES, LAND_PATH, MAP_HEIGHT, MAP_WIDTH } from '../europeOutline';
import { JURISDICTIONS, groupPatternId, groupsInUse } from '../jurisdictions';
import { GroupSwatch } from './GroupPatterns';

/**
 * The bundled, hand-simplified outline of Europe (Decision 15): no tiles, no third-party request.
 * Each listed country is a link to its jurisdiction's site (new tab); the name sits on the map in
 * English, and the group is shown by colour, pattern and the legend below.
 */
export function EuropeMap({ patternPrefix }: { patternPrefix: string }) {
  const { t } = useTranslation();
  const legendId = `${patternPrefix}-legend`;
  const noteId = `${patternPrefix}-note`;

  return (
    <figure className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-lg border bg-info-soft/40">
        <svg
          role="group"
          aria-label={t('abroad.map.label')}
          aria-describedby={noteId}
          viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
          className="block h-auto w-full"
        >
          <path
            d={LAND_PATH}
            aria-hidden="true"
            className="fill-card stroke-border"
            strokeWidth="1"
          />
          {JURISDICTIONS.map((jurisdiction) => {
            const shape = COUNTRY_SHAPES[jurisdiction.code];
            return (
              <a
                key={jurisdiction.code}
                href={jurisdiction.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('abroad.map.countryLink', {
                  name: jurisdiction.name,
                  group: t(`abroad.groups.${jurisdiction.group}`),
                })}
                className="group/country outline-none"
              >
                <path
                  d={shape.path}
                  fill={`url(#${groupPatternId(patternPrefix, jurisdiction.group)})`}
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                  className="stroke-foreground transition-[stroke-width] group-hover/country:stroke-[3] group-focus-visible/country:stroke-ring group-focus-visible/country:stroke-[5]"
                />
                <text
                  x={shape.labelX}
                  y={shape.labelY}
                  lang="en"
                  textAnchor="middle"
                  dominantBaseline="middle"
                  aria-hidden="true"
                  className="pointer-events-none fill-foreground stroke-card text-[15px] font-semibold [paint-order:stroke] group-focus-visible/country:underline"
                  strokeWidth="4"
                >
                  {jurisdiction.name}
                </text>
              </a>
            );
          })}
        </svg>
      </div>
      <figcaption id={noteId} className="text-sm text-muted-foreground">
        {t('abroad.map.note')}
      </figcaption>
      <div>
        <h3 id={legendId} className="text-sm font-semibold">
          {t('abroad.map.legend')}
        </h3>
        <ul
          aria-labelledby={legendId}
          className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-x-5"
        >
          {groupsInUse().map((group) => (
            <li key={group} className="flex items-center gap-2 text-sm">
              <GroupSwatch prefix={patternPrefix} group={group} />
              <span>{t(`abroad.groups.${group}`)}</span>
            </li>
          ))}
        </ul>
      </div>
    </figure>
  );
}
