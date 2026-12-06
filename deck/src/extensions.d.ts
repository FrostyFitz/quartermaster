declare module 'virtual:deck-extensions' {
  import type { LucideIcon } from 'lucide-react';
  import type { ComponentType } from 'react';
  const views: { label: string; path: string; icon: LucideIcon; Component: ComponentType }[];
  export default views;
}
declare module '*/server/extensions.mjs' {
  export function extensionDirs(home: string): string[];
}
