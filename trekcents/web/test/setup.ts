import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { loadLanguage } from '../src/i18n';
// The app fetches a language's strings on first use; tests switch languages synchronously, so both are loaded upfront.
await Promise.all([loadLanguage('hi'), loadLanguage('te')]);
afterEach(() => { cleanup(); if (typeof sessionStorage !== 'undefined') sessionStorage.clear(); }); // group filters persist per session, so tests must not inherit them
