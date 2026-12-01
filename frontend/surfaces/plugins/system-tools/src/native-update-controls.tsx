'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useFrontendTranslation } from '@neocloud/i18n';
import { Section } from '@neocloud/surface-foundation/layout';
import { Action } from '@neocloud/ui-adapter/action';
import { TextField } from '@neocloud/ui-adapter/form-field';
import { ConfirmDialog } from '@neocloud/ui-adapter/overlays';
import { StatusPill } from '@neocloud/ui-adapter/status-pill';
import {
  RuntimeReadError,
  nativeReleaseTagPattern,
  type NativeUpdateStatus,
  type RuntimePort,
} from '../../../src/administration/runtime-model';
import { GitHubReleaseSection } from './github-release-section';
import { NativeReleasePreview } from './native-release-preview';

type Intent = 'apply' | 'rollback' | 'cancel';
type UpdateSubmission = Readonly<{
  action: Intent;
  previousJobId: string | undefined;
  target: string | undefined;
}>;
type SubmissionReadback =
  { kind: 'matchingJob' | 'otherJob' | 'originalJob'; jobId: string } | { kind: 'unchanged' };

export function NativeUpdateControls({
  initial,
  runtime,
  accessNotice,
}: Readonly<{ initial: NativeUpdateStatus; runtime: RuntimePort; accessNotice?: ReactNode }>) {
  const { t } = useFrontendTranslation();
  const [status, setStatus] = useState(initial);
  const [intent, setIntent] = useState<Intent>();
  const [target, setTarget] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [waitingForStatus, setWaitingForStatus] = useState(false);
  const [statusStale, setStatusStale] = useState(false);
  const [accessLost, setAccessLost] = useState(false);
  const [submissionRevision, setSubmissionRevision] = useState(0);
  const [submissionReadback, setSubmissionReadback] = useState<SubmissionReadback>();
  const unresolvedSubmission = useRef<UpdateSubmission | null>(null);
  const statusReader = useRef<AbortController | null>(null);
  const running = status.job !== undefined && !status.job.done;
  const refresh = !accessLost && !submitting && (waitingForStatus || running);

  useEffect(() => {
    if (!refresh) return;
    const controller = new AbortController();
    statusReader.current = controller;
    let timer: ReturnType<typeof setTimeout>;
    function retry() {
      // The old or new worker may be inside the host's bounded handoff gate.
      setStatusStale(true);
      timer = setTimeout(() => void poll(), 2000);
    }
    async function poll() {
      try {
        const value = await runtime.nativeUpdate(controller.signal);
        if (controller.signal.aborted) return;
        if (value.kind === 'owner-required') {
          setAccessLost(true);
          return;
        }
        if (value.kind !== 'available') {
          retry();
          return;
        }
        const submission = unresolvedSubmission.current;
        if (submission) {
          unresolvedSubmission.current = null;
          const job = value.status.job;
          if (job && job.id !== submission.previousJobId) {
            const matches =
              job.action === submission.action &&
              (submission.target === undefined || job.target === submission.target);
            setSubmissionReadback({ kind: matches ? 'matchingJob' : 'otherJob', jobId: job.id });
            setIntent(undefined);
          } else if (submission.action === 'cancel' && job && !value.status.canCancel) {
            setSubmissionReadback({ kind: 'originalJob', jobId: job.id });
            setIntent(undefined);
          } else {
            setSubmissionReadback({ kind: 'unchanged' });
          }
        }
        setStatus(value.status);
        setStatusStale(false);
        setWaitingForStatus(false);
        if (value.status.job && !value.status.job.done) {
          timer = setTimeout(() => void poll(), 1200);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (
          error instanceof RuntimeReadError &&
          (error.code === 'unauthenticated' || error.code === 'forbidden')
        ) {
          setAccessLost(true);
          return;
        }
        retry();
      }
    }
    timer = setTimeout(() => void poll(), 700);
    return () => {
      clearTimeout(timer);
      controller.abort();
      statusReader.current = null;
    };
  }, [refresh, runtime, submissionRevision]);

  const labels = {
    apply: t('systemUpdate.upgrade'),
    rollback: t('systemUpdate.rollback'),
    cancel: t('systemUpdate.native.cancel'),
  };
  const checkingAccess = accessNotice != null;
  const blocked = checkingAccess || submitting || waitingForStatus || statusStale;
  const allowed = {
    apply: !blocked && !running && status.canApply,
    rollback: !blocked && !running && status.canRollback,
    cancel: !blocked && running && status.canCancel,
  };
  const targetTag = target.trim();
  const invalidTarget =
    intent === 'apply' && !!targetTag && !nativeReleaseTagPattern.test(targetTag);

  async function confirm() {
    if (!intent || !allowed[intent] || invalidTarget) return;
    const submission: UpdateSubmission = {
      action: intent,
      previousJobId: status.job?.id,
      target: intent === 'apply' && targetTag ? targetTag : undefined,
    };
    // Read back after the write rather than using a read already in progress.
    statusReader.current?.abort();
    setSubmissionReadback(undefined);
    setSubmitting(true);
    try {
      if (intent === 'cancel') {
        await runtime.cancelNativeUpdate();
      } else {
        const job = await runtime.startNativeUpdate(intent, submission.target);
        setStatus((current) => ({ ...current, job }));
      }
      setIntent(undefined);
    } catch (error) {
      unresolvedSubmission.current = submission;
      setStatusStale(true);
      throw error;
    } finally {
      setWaitingForStatus(true);
      setSubmissionRevision((revision) => revision + 1);
      setSubmitting(false);
    }
  }

  if (accessLost) return <p role="status">{t('systemUpdate.status.owner-required')}</p>;

  const job = status.job;
  const observedTask =
    submissionReadback && 'jobId' in submissionReadback && submissionReadback.jobId === job?.id
      ? submissionReadback.kind
      : undefined;
  const committedEnded = job?.phase === 'committed' && job.done;
  const failedDuring =
    job?.phase === 'failed' && job.done
      ? (job.failureStage ?? (job.action === 'apply' && !job.target ? 'preparing' : undefined))
      : undefined;
  const versions = t('systemUpdate.native.versions', {
    go: status.current,
    web: status.webVersion,
  });
  return (
    <>
      <Section title={t('systemUpdate.version')} density="compact" contentInset>
        <p className="break-all text-sm font-medium tabular-nums">{versions}</p>
      </Section>
      <GitHubReleaseSection load={runtime.latestRelease} />
      <Section title={t('systemUpdate.operations')} density="compact" contentInset>
        <div className="space-y-2 text-sm">
          {!intent ? accessNotice : null}
          {statusStale ? (
            <p role="status" className="text-ink-muted">
              {t('systemUpdate.native.statusStale')}
            </p>
          ) : null}
          {observedTask ? (
            <p role="status" className="text-ink-muted">
              {t(`systemUpdate.native.submissionReadback.${observedTask}`)}
            </p>
          ) : null}
          {job ? (
            <p role="status" className="flex flex-wrap items-baseline gap-2">
              <StatusPill tone={job.phase === 'failed' ? 'danger' : 'neutral'}>
                {t(
                  failedDuring
                    ? `systemUpdate.native.failureStages.${failedDuring}`
                    : committedEnded
                      ? 'systemUpdate.native.committedEnded'
                      : job.phase === 'succeeded' && !job.target
                        ? 'systemUpdate.native.noUpdate'
                        : `systemUpdate.native.phases.${job.phase}`,
                )}
              </StatusPill>
              {job.target ? <span className="tabular-nums">{job.target}</span> : null}
              {committedEnded ? (
                <span className="basis-full text-ink-muted">
                  {t('systemUpdate.native.checkCurrentVersion')}
                </span>
              ) : null}
              {failedDuring ? (
                <span className="basis-full text-ink-muted">
                  {t('systemUpdate.native.checkLocalStatus')}
                </span>
              ) : null}
            </p>
          ) : null}
          {!statusStale && !status.canRollback && !running ? (
            <p className="text-ink-muted">{t('systemUpdate.native.noRollback')}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Action
              size="sm"
              variant="secondary"
              disabled={!allowed.apply}
              onPress={() => {
                setTarget('');
                setIntent('apply');
              }}
            >
              {labels.apply}
            </Action>
            <Action
              size="sm"
              variant="secondary"
              disabled={!allowed.rollback}
              onPress={() => setIntent('rollback')}
            >
              {labels.rollback}
            </Action>
            {running ? (
              <Action
                size="sm"
                variant="quiet"
                disabled={!allowed.cancel}
                onPress={() => setIntent('cancel')}
              >
                {labels.cancel}
              </Action>
            ) : null}
          </div>
          {intent ? (
            <ConfirmDialog
              isOpen
              title={labels[intent]}
              triggerLabel={labels[intent]}
              description={t(`systemUpdate.native.confirm.${intent}`)}
              impact={
                <div className="space-y-2">
                  <p>{versions}</p>
                  {accessNotice}
                  {statusStale ? <p role="status">{t('systemUpdate.native.statusStale')}</p> : null}
                  {intent === 'apply' ? (
                    <div className="space-y-2">
                      <TextField
                        label={t('systemUpdate.native.targetTag')}
                        hint={t('systemUpdate.native.targetHint')}
                        {...(invalidTarget
                          ? { error: t('systemUpdate.native.targetInvalid') }
                          : {})}
                        value={target}
                        maxLength={30}
                        autoComplete="off"
                        disabled={submitting || checkingAccess}
                        onChange={(event) => setTarget(event.target.value)}
                      />
                      <a
                        className="inline-block font-medium text-brand underline"
                        href="https://github.com/reina0721/neocloud/releases"
                        target="_blank"
                        rel="noreferrer"
                      >
                        {t('systemUpdate.native.openReleases')}
                      </a>
                      {targetTag && !invalidTarget ? (
                        <NativeReleasePreview
                          key={targetTag}
                          tag={targetTag}
                          lookup={runtime.nativeReleasePreview}
                          disabled={!allowed.apply}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              }
              cancelLabel={t('systemUpdate.native.dismiss')}
              confirmLabel={labels[intent]}
              confirmDisabled={!allowed[intent] || invalidTarget}
              failureMessage={t(
                submissionReadback?.kind === 'unchanged'
                  ? 'systemUpdate.native.submissionReadback.unchanged'
                  : 'systemUpdate.native.submitFailed',
              )}
              onOpenChange={(open) => {
                if (!open) setIntent(undefined);
              }}
              onConfirm={confirm}
            />
          ) : null}
        </div>
      </Section>
    </>
  );
}
