import { DownloadIcon, UploadIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAuth } from '@/auth';
import { InfoNotice, SectionCard } from '@/components/common';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  useCreateImport,
  useDemoSample,
  useStageImportRows,
  useValidateImport,
} from '@/data/hooks';
import { errorMessageKey } from '@/data/errors';
import type { ID, RegistryRowInput } from '@/domain';
import { REGISTRY_ROW_LIMITS } from '@/domain/schemas';

import { downloadTextFile } from '../lib/download';
import { checkRegistryFile, type RegistryFileCheck } from '../lib/registryFile';
import { buildTemplateCsv, TEMPLATE_FILENAME } from '../lib/template';

import { ColumnsHelp } from './ColumnsHelp';

const MAX_SHOWN_PROBLEMS = 20;

export interface ImportUploaderProps {
  canManage: boolean;
  /** Tells the page while rows are being sent, so the uploader stays on screen until it ends. */
  onBusyChange?: (busy: boolean) => void;
  /** Called when the import is validated (or when it stopped in the middle, with `planHash: null`). */
  onValidated: (importId: ID, planHash: string) => void;
}

type Phase = 'idle' | 'checking' | 'staging' | 'validating';

/**
 * Chooses the file, checks it in the browser BEFORE anything is sent, then creates the import,
 * stages the rows in batches of 500 and validates. The parsed rows live in a ref only: they are
 * dropped as soon as staging ends or the user cancels. Nothing is stored, cached or logged.
 */
export function ImportUploader({ canManage, onBusyChange, onValidated }: ImportUploaderProps) {
  const { t } = useTranslation();
  const { isDemoMode } = useAuth();
  const inputId = useId();
  const rowsRef = useRef<RegistryRowInput[]>([]);
  const [inputKey, setInputKey] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [check, setCheck] = useState<Omit<RegistryFileCheck, 'rows'> & { rowCount: number }>();
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [errorKey, setErrorKey] = useState<{ key: string; params: Record<string, unknown> } | null>(
    null,
  );

  const sending = phase === 'staging' || phase === 'validating';
  useEffect(() => {
    onBusyChange?.(sending);
  }, [sending, onBusyChange]);

  const createImport = useCreateImport();
  const stageRows = useStageImportRows();
  const validateImport = useValidateImport();
  const demoSample = useDemoSample();

  const reset = () => {
    rowsRef.current = [];
    setCheck(undefined);
    setProgress({ done: 0, total: 0 });
    setPhase('idle');
    setInputKey((k) => k + 1);
  };

  const onFile = async (file: File | undefined) => {
    setErrorKey(null);
    if (!file) {
      reset();
      return;
    }
    setPhase('checking');
    const result = await checkRegistryFile(file);
    const { rows, ...summary } = result;
    rowsRef.current = result.problems.length === 0 ? rows : [];
    setCheck({ ...summary, rowCount: rows.length });
    setPhase('idle');
  };

  const upload = async () => {
    if (!check || check.problems.length > 0 || rowsRef.current.length === 0) return;
    const rows = rowsRef.current;
    setErrorKey(null);
    setPhase('staging');
    setProgress({ done: 0, total: rows.length });
    try {
      const importId = await createImport.mutateAsync({
        filename: check.filename,
        sha256: check.sha256,
        rowCount: rows.length,
      });
      for (let at = 0; at < rows.length; at += REGISTRY_ROW_LIMITS.batch) {
        const batch = rows.slice(at, at + REGISTRY_ROW_LIMITS.batch);
        await stageRows.mutateAsync({ importId, rows: batch });
        setProgress({ done: Math.min(at + batch.length, rows.length), total: rows.length });
      }
      setPhase('validating');
      const validated = await validateImport.mutateAsync(importId);
      reset();
      onValidated(importId, validated.planHash);
    } catch (error) {
      setErrorKey(errorMessageKey(error));
      rowsRef.current = [];
      setCheck(undefined);
      setInputKey((k) => k + 1);
      setPhase('idle');
    }
  };

  const downloadSample = async () => {
    setErrorKey(null);
    try {
      const sample = await demoSample.mutateAsync();
      downloadTextFile(sample.filename, sample.csv);
    } catch (error) {
      setErrorKey(errorMessageKey(error));
    }
  };

  const busy = phase !== 'idle';
  const percent = progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100);
  const shown = check?.problems.slice(0, MAX_SHOWN_PROBLEMS) ?? [];
  const hiddenCount = (check?.problems.length ?? 0) - shown.length;

  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        title={t('registryImport.upload.title')}
        description={t('registryImport.upload.description')}
        headingLevel={2}
      >
        {!canManage ? (
          <InfoNotice>{t('registryImport.upload.readOnly')}</InfoNotice>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={inputId}>{t('registryImport.upload.fileLabel')}</Label>
              <Input
                key={inputKey}
                id={inputId}
                type="file"
                accept=".csv,text/csv"
                disabled={busy}
                onChange={(event) => void onFile(event.target.files?.[0])}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-auto max-w-full py-1.5 text-left whitespace-normal"
                onClick={() => downloadTextFile(TEMPLATE_FILENAME, buildTemplateCsv())}
              >
                <DownloadIcon aria-hidden="true" />
                {t('registryImport.upload.template')}
              </Button>
              {isDemoMode ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-auto max-w-full py-1.5 text-left whitespace-normal"
                  disabled={demoSample.isPending}
                  onClick={() => void downloadSample()}
                >
                  <DownloadIcon aria-hidden="true" />
                  {t('registryImport.upload.sample')}
                </Button>
              ) : null}
            </div>

            {errorKey ? (
              <Alert variant="destructive">
                <AlertDescription>{t(errorKey.key, errorKey.params)}</AlertDescription>
              </Alert>
            ) : null}

            {check ? (
              <div
                className="flex flex-col gap-3"
                data-testid="registry-file-summary"
                role={check.problems.length > 0 ? 'alert' : 'status'}
              >
                <dl className="grid gap-3 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground">{t('registryImport.upload.file')}</dt>
                    <dd className="font-medium break-all">{check.filename}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t('registryImport.upload.rows')}</dt>
                    <dd className="font-medium">{check.rowCount}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">{t('registryImport.upload.hash')}</dt>
                    <dd className="font-mono text-xs font-medium">{check.sha256.slice(0, 12)}</dd>
                  </div>
                </dl>
                {check.chapterCounts.length > 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('registryImport.upload.perChapter', {
                      chapters: check.chapterCounts.map((c) => `${c.code}: ${c.count}`).join(', '),
                    })}
                  </p>
                ) : null}
                {check.ignoredColumns.length > 0 ? (
                  <InfoNotice tone="neutral">
                    {t('registryImport.upload.ignoredColumns', {
                      columns: check.ignoredColumns.join(', '),
                    })}
                  </InfoNotice>
                ) : null}
                {check.contactColumns.length > 0 ? (
                  <Alert variant="destructive">
                    <AlertDescription>
                      {t('registryImport.upload.contactRefused', {
                        columns: check.contactColumns.join(', '),
                      })}
                    </AlertDescription>
                  </Alert>
                ) : null}
                {check.problems.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    <p id="registry-problems-heading" className="text-sm font-medium">
                      {t('registryImport.problems.heading')}
                    </p>
                    <ul
                      aria-labelledby="registry-problems-heading"
                      className="flex list-disc flex-col gap-1 pl-5 text-sm"
                    >
                      {shown.map((problem, index) => {
                        const reason = t(`registryImport.problems.codes.${problem.code}`);
                        return (
                          <li key={`${problem.line ?? 'file'}-${problem.column ?? ''}-${index}`}>
                            {problem.line === null
                              ? reason
                              : t('registryImport.problems.item', {
                                  line: problem.line,
                                  column: problem.column ?? '',
                                  reason,
                                })}
                          </li>
                        );
                      })}
                    </ul>
                    {hiddenCount > 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {t('registryImport.problems.more', { count: hiddenCount })}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {busy && phase !== 'checking' ? (
              <div className="flex flex-col gap-2" role="status">
                <p className="text-sm">
                  {phase === 'staging'
                    ? t('registryImport.upload.staging', {
                        done: progress.done,
                        total: progress.total,
                      })
                    : t('registryImport.upload.validating')}
                </p>
                <Progress
                  value={phase === 'validating' ? 100 : percent}
                  aria-label={t('registryImport.upload.progress')}
                />
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={busy || !check || check.problems.length > 0 || check.rowCount === 0}
                onClick={() => void upload()}
              >
                <UploadIcon aria-hidden="true" />
                {t('registryImport.upload.submit')}
              </Button>
              {check && !busy ? (
                <Button type="button" variant="ghost" onClick={reset}>
                  {t('registryImport.upload.chooseAnother')}
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </SectionCard>
      <ColumnsHelp />
    </div>
  );
}
