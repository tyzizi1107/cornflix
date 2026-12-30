export function isDevToolsShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): boolean;
export function hasDockedToolsSignal(metrics: { outerWidth: number; outerHeight: number; innerWidth: number; innerHeight: number; desktop: boolean; fullscreen: boolean; scale?: number }): boolean;
export const WARNING_PATH: string;
export const RETURN_STORAGE_KEY: string;
export function safeReturnPath(value: string | null, origin: string): string;
export function detectDockedTools(win?: Window, doc?: Document): boolean;
