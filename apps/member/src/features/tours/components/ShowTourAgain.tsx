import { CompassIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';

import { useTourReplay } from '../tourContext';

/** "Show the tour again" (Profile and More). Hidden outside the signed-in shell. */
export function ShowTourAgain({
  className,
  listItem = false,
}: {
  className?: string;
  listItem?: boolean;
}) {
  const { t } = useTranslation();
  const replay = useTourReplay();
  if (!replay) return null;
  const button = (
    <Button type="button" variant="outline" className={className} onClick={replay}>
      <CompassIcon aria-hidden="true" />
      {t('tours.replay')}
    </Button>
  );
  return listItem ? <li>{button}</li> : button;
}
