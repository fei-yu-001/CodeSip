declare const __CODESIP_EDITION__: 'store' | 'oss';

// Unit tests and non-Vite consumers use the open-source edition.
export const storeEdition =
  typeof __CODESIP_EDITION__ !== 'undefined' && __CODESIP_EDITION__ === 'store';
