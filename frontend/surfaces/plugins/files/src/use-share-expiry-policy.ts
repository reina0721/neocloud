'use client';

import { useEffect, useState } from 'react';
import type { FilesPort } from '../../../src/files/model';
import { useFiles } from '../../../src/files/runtime';

type PolicyRead = { port: FilesPort; attempt: number } & (
  { state: 'ready'; maxAgeSeconds: number } | { state: 'failed'; error: unknown }
);

export function useShareExpiryPolicy() {
  const port = useFiles();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<PolicyRead>();
  useEffect(() => {
    const controller = new AbortController();
    void port.readShareExpiryPolicy(controller.signal).then(
      ({ maxAgeSeconds }) => {
        if (!controller.signal.aborted) setResult({ port, attempt, state: 'ready', maxAgeSeconds });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ port, attempt, state: 'failed', error });
      },
    );
    return () => controller.abort();
  }, [port, attempt]);
  const current = result?.port === port && result.attempt === attempt ? result : undefined;
  return {
    current,
    maxAgeSeconds: current?.state === 'ready' ? current.maxAgeSeconds : undefined,
    retry: () => setAttempt((value) => value + 1),
  };
}
