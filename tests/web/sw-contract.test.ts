import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Static-shell Service Worker contract (public/sw.js)', () => {
  const swSource = fs.readFileSync(path.resolve('public/sw.js'), 'utf8');

  it('never intercepts or caches /api, /api/*, /diag, or /healthz', () => {
    expect(swSource).toContain("url.pathname === '/api'");
    expect(swSource).toContain("url.pathname.startsWith('/api/')");
    expect(swSource).toContain("url.pathname === '/diag'");
    expect(swSource).toContain("url.pathname === '/healthz'");
  });

  it('restricts caching to same-origin GET requests and provides offline 503 fallback', () => {
    expect(swSource).toContain("if (request.method !== 'GET') return;");
    expect(swSource).toContain('if (url.origin !== self.location.origin) return;');
    expect(swSource).toContain("request.mode === 'navigate'");
    expect(swSource).toContain('status: 503');
    expect(swSource).toContain("url.pathname.startsWith('/assets/')");
    expect(swSource).toContain("url.pathname.startsWith('/icons/')");
    expect(swSource).toContain("url.pathname === '/manifest.webmanifest'");
  });
});
