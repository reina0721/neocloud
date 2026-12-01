'use client';

import { useId, useRef, useState } from 'react';
import { fileSearchWordTooLong } from './search-length';

export function useFileSearchValidation(scope: string, value: string, limit: number) {
  const inputRef = useRef<HTMLInputElement>(null);
  const messageId = useId();
  const [invalidScope, setInvalidScope] = useState<string>();
  const invalid = invalidScope === scope && fileSearchWordTooLong(value, limit);
  if (invalidScope !== undefined && !invalid) setInvalidScope(undefined);

  const validate = ({ focus = true }: Readonly<{ focus?: boolean }> = {}) => {
    if (!fileSearchWordTooLong(value, limit)) return true;
    setInvalidScope(scope);
    if (focus) inputRef.current?.focus({ preventScroll: true });
    return false;
  };

  return {
    validate,
    reset: () => setInvalidScope(undefined),
    inputRef,
    inputProps: { inputRef, ...(invalid ? { invalid: true, describedBy: messageId } : {}) },
    invalid,
    messageId,
  };
}
