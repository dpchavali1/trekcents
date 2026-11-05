/// <reference types="vite/client" />
declare module 'virtual:tokens.css';
// One language's strings (web/build/i18nChunks.ts).
declare module 'virtual:i18n/*' {
  const strings: { shared: Record<string, string>; web: Record<string, string> };
  export default strings;
}
