const {
  extractSpecifiers,
  violationForSpecifier,
  checkManifest,
  scanRepository,
  ROOT,
} = require('../scripts/check-boundaries.js');
import * as path from 'path';

describe('check-boundaries script', () => {
  describe('extractSpecifiers', () => {
    it('extracts import, export-from, require and dynamic import specifiers', () => {
      const source = `
        import 'reflect-metadata';
        import { a } from './a';
        import type { B } from '../b';
        export * from './c';
        const d = require('./d');
        async function f() { return import('./e'); }
      `;
      expect(extractSpecifiers(source)).toEqual([
        'reflect-metadata',
        './a',
        '../b',
        './c',
        './d',
        './e',
      ]);
    });
  });

  describe('violationForSpecifier', () => {
    const dir = path.join(ROOT, 'src', 'acl');

    it('allows package imports and in-repo relative imports', () => {
      expect(violationForSpecifier('@nestjs/common', dir)).toBeNull();
      expect(violationForSpecifier('../contracts/ocr-v1', dir)).toBeNull();
    });

    it('rejects imports escaping the repository root', () => {
      const spec = '../../ocr-service/src/ocr/ocr.types';
      const violation = violationForSpecifier(spec, dir);
      expect(violation).toContain('references "ocr-service"');
    });

    it('rejects relative imports that resolve outside the root even without banned names', () => {
      const violation = violationForSpecifier('../../../some-lib/index', dir);
      expect(violation).toContain('resolves outside this repository');
    });

    it('rejects PoC and sibling repo names anywhere in the specifier', () => {
      for (const spec of [
        '@capstone/pocs',
        '../../acl-poc/acl-service/src',
        'paperless-legacy/src',
      ]) {
        expect(violationForSpecifier(spec, dir)).not.toBeNull();
      }
    });

    it('rejects absolute import paths', () => {
      expect(
        violationForSpecifier('/opt/outside/lib/index', dir),
      ).toContain('absolute import');
    });
  });

  describe('checkManifest', () => {
    it('accepts registry version ranges', () => {
      expect(
        checkManifest({
          dependencies: { '@nestjs/common': '^11.1.0', rxjs: '~7.8.2' },
        }),
      ).toEqual([]);
    });

    it('rejects file:, link:, workspace:, path and git specifiers', () => {
      const violations = checkManifest({
        dependencies: {
          'ocr-types': 'file:../ocr-service',
          'shared': 'link:../shared',
          'w': 'workspace:*',
          'g': 'git+ssh://git@gitlab.com/x/y.git',
          'h': 'https://example.com/pkg.tgz',
          'p': '../relative/path',
        },
      });
      expect(violations).toHaveLength(6);
    });
  });

  describe('scanRepository', () => {
    it('passes on this repository itself', () => {
      expect(scanRepository(ROOT)).toEqual([]);
    });
  });
});
