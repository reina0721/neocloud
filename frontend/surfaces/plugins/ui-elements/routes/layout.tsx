'use client';

import type { ReactNode } from 'react';
import { FrontendMessages, useFrontendTranslation } from '@neocloud/i18n';
import { PageLoadingSurface } from '@neocloud/surface-foundation/states-operations';
import { uiElementsPageMessages } from '../page-messages';

export default function UiElementsLayout({ children }: Readonly<{ children: ReactNode }>) {
  const { t } = useFrontendTranslation();
  return (
    <FrontendMessages
      resources={uiElementsPageMessages}
      fallback={<PageLoadingSurface kind="catalog" label={t('common.appLoading')} />}
    >
      {children}
    </FrontendMessages>
  );
}
