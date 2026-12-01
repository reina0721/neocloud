'use client';
import MuiTextField from '@mui/material/TextField';
import InputAdornment from '@mui/material/InputAdornment';
import IconButton from '@mui/material/IconButton';
import { useForkRef } from '@mui/material/utils';
import { useRef, type Ref } from 'react';
import { zhCN, enUS } from '@mui/material/locale';
import { useControlLocale } from './control-locale-context';
export type SearchBoxProps = Readonly<{
  label: string;
  placeholder: string;
  /** 在消费方的搜索表单内显示原生提交动作。 */
  submitLabel?: string;
  presentation?: 'field' | 'bar';
  value?: string;
  maxLength?: number;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onValueChange?: (value: string) => void;
}>;

function SearchGlyph({ bar }: Readonly<{ bar: boolean }>) {
  return (
    <svg
      aria-hidden="true"
      className={bar ? 'size-icon' : 'size-icon-sm'}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <circle cx="10" cy="10" r="6" />
      <path d="m15 15 5 5" />
    </svg>
  );
}

export function SearchBox({
  label,
  placeholder,
  submitLabel,
  presentation = 'field',
  value,
  maxLength,
  disabled = false,
  inputRef,
  onValueChange,
}: SearchBoxProps) {
  const input = useRef<HTMLInputElement>(null);
  const mergedInputRef = useForkRef(input, inputRef);
  const { locale } = useControlLocale();
  const clearLabel =
    (locale.startsWith('zh') ? zhCN : enUS).components?.MuiAutocomplete?.defaultProps?.clearText ??
    'Clear';
  const bar = presentation === 'bar';
  const hasTrailingActions = Boolean(value || submitLabel);
  return (
    <MuiTextField
      type="search"
      variant="filled"
      hiddenLabel
      size="small"
      className={`ui-search-field min-w-0 w-full${bar ? ' ui-search-bar' : ''}`}
      fullWidth
      placeholder={placeholder}
      value={value}
      disabled={disabled}
      inputRef={mergedInputRef}
      onChange={(event) => onValueChange?.(event.target.value)}
      slotProps={{
        htmlInput: {
          'aria-label': label,
          'data-search-clear': value ? '' : undefined,
          enterKeyHint: submitLabel ? 'search' : undefined,
          maxLength,
        },
        input: {
          disableUnderline: true,
          startAdornment: submitLabel ? undefined : (
            <InputAdornment position="start" className="text-ink-muted" sx={{ mt: 0 }}>
              <SearchGlyph bar={bar} />
            </InputAdornment>
          ),
          endAdornment: hasTrailingActions ? (
            <InputAdornment position="end" className={bar ? 'contents' : undefined}>
              {value ? (
                <IconButton
                  type="button"
                  aria-label={clearLabel}
                  size="small"
                  className={
                    bar || submitLabel
                      ? 'ui-action size-control-sm shrink-0 rounded-action'
                      : undefined
                  }
                  disabled={disabled}
                  onClick={() => {
                    onValueChange?.('');
                    input.current?.focus();
                  }}
                >
                  <span aria-hidden="true">×</span>
                </IconButton>
              ) : null}
              {submitLabel ? (
                <IconButton
                  type="submit"
                  aria-label={submitLabel}
                  className={`ui-action size-control shrink-0 rounded-action${bar ? ' order-first text-ink-muted' : ''}`}
                  disabled={disabled}
                >
                  <SearchGlyph bar={bar} />
                </IconButton>
              ) : null}
            </InputAdornment>
          ) : null,
        },
      }}
    />
  );
}
