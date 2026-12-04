import React from 'react';
import { PlatformAccountProvider } from './PlatformAccountContext';

export function PlatformAuthShell({ children }: { readonly children: React.ReactNode }) {
  return <PlatformAccountProvider>{children}</PlatformAccountProvider>;
}
