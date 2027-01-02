import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Container hardening & icon asset contracts', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve('package.json'), 'utf8'),
  ) as { version: string };
  const dockerfile = fs.readFileSync(path.resolve('Dockerfile'), 'utf8');
  const compose = fs.readFileSync(path.resolve('compose.yaml'), 'utf8');
  const dockerignore = fs.readFileSync(path.resolve('.dockerignore'), 'utf8');
  const envExample = fs.readFileSync(path.resolve('.env.example'), 'utf8');

  it('hardens Dockerfile with multi-stage non-root runtime', () => {
    expect(dockerfile).toContain('FROM node:24-slim AS builder');
    expect(dockerfile).toContain('FROM node:24-slim AS runtime');
    expect(dockerfile).toContain('pnpm install --frozen-lockfile');
    expect(dockerfile).toContain('USER node');
    expect(dockerfile).toContain('VOLUME ["/data"]');
    expect(dockerfile).toContain('CMD ["node", "dist/server/server/index.js"]');
  });

  it('hardens compose.yaml and aligns image tag with package.json version', () => {
    expect(compose).toContain(`image: hivedocket:${pkg.version}`);
    expect(compose).toContain('127.0.0.1:3000:3000');
    expect(compose).toContain('read_only: true');
    expect(compose).toContain('cap_drop:');
    expect(compose).toContain('- ALL');
    expect(compose).toContain('no-new-privileges:true');
    expect(compose).toContain('tmpfs:');
    expect(compose).toContain('- /tmp');
    expect(compose).toContain('/healthz');
  });

  it('excludes secrets/dev dirs from build context and documents all 7 env vars', () => {
    expect(dockerignore).toContain('.env');
    expect(dockerignore).toContain('!.env.example');
    expect(dockerignore).toContain('.dev-data/');
    expect(dockerignore).toContain('.agents/');
    expect(dockerignore).toContain('.Development/');

    for (const key of [
      'APP_ORIGIN=',
      'COOKIE_SECURE=',
      'TRUST_PROXY=',
      'PORT=',
      'DB_PATH=',
      'LOG_LEVEL=',
      'INVITE_BOOTSTRAP_TOKEN=',
    ]) {
      expect(envExample).toContain(key);
    }
  });

  it('ships a valid PNG apple-touch-icon.png', () => {
    const bytes = fs.readFileSync(path.resolve('public/icons/apple-touch-icon.png'));
    expect(bytes.byteLength).toBeGreaterThan(100);
    expect([...bytes.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });
});
