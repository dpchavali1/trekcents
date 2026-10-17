import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
afterEach(() => { cleanup(); if (typeof sessionStorage !== 'undefined') sessionStorage.clear(); }); // group filters persist per session, so tests must not inherit them
