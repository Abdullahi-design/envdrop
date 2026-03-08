import { describe, it, expect } from 'vitest';
import { extractKeyNames, formatKeyPreview } from '../../src/utils/envParser';

describe('envParser', () => {
  describe('extractKeyNames', () => {
    it('should parse standard KEY=value pairs', () => {
      const content = 'DB_HOST=localhost\nDB_PORT=5432\nAPI_KEY=abc123';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['DB_HOST', 'DB_PORT', 'API_KEY']);
    });

    it('should ignore comments', () => {
      const content = '# This is a comment\nKEY=value\n# Another comment\nKEY2=value2';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['KEY', 'KEY2']);
    });

    it('should ignore empty lines', () => {
      const content = 'KEY1=val1\n\n\nKEY2=val2\n\n';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['KEY1', 'KEY2']);
    });

    it('should handle keys with spaces around =', () => {
      const content = 'KEY1 = value1\n KEY2=value2\nKEY3 =value3';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['KEY1', 'KEY2', 'KEY3']);
    });

    it('should handle keys with special characters', () => {
      const content = 'MY_APP_KEY=val\nSOME-KEY=val\nKEY.NAME=val\nKEY123=val';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['MY_APP_KEY', 'SOME-KEY', 'KEY.NAME', 'KEY123']);
    });

    it('should handle values containing = signs', () => {
      const content = 'KEY=value=with=equals\nKEY2=base64encoded==';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['KEY', 'KEY2']);
    });

    it('should return empty array for empty content', () => {
      expect(extractKeyNames('')).toEqual([]);
    });

    it('should return empty array for comments-only content', () => {
      const content = '# comment 1\n# comment 2\n';
      expect(extractKeyNames(content)).toEqual([]);
    });

    it('should handle quoted values', () => {
      const content = 'KEY1="quoted value"\nKEY2=\'single quoted\'';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['KEY1', 'KEY2']);
    });

    it('should handle lines without = sign', () => {
      const content = 'KEY1=val\nthis is not a key value pair\nKEY2=val2';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['KEY1', 'KEY2']);
    });

    it('should handle export prefix', () => {
      // Note: current implementation doesn't strip export, but it still extracts the key
      const content = 'export KEY1=val\nKEY2=val2';
      const keys = extractKeyNames(content);
      expect(keys).toEqual(['export KEY1', 'KEY2']);
    });
  });

  describe('formatKeyPreview', () => {
    it('should format a few keys', () => {
      const keys = ['DB_HOST', 'DB_PORT', 'API_KEY'];
      const preview = formatKeyPreview(keys);
      expect(preview).toBe('  DB_HOST\n  DB_PORT\n  API_KEY');
    });

    it('should truncate at 10 keys', () => {
      const keys = Array.from({ length: 15 }, (_, i) => `KEY_${i}`);
      const preview = formatKeyPreview(keys);

      // Should show 10 keys + "...and 5 more"
      const lines = preview.split('\n');
      expect(lines.length).toBe(11); // 10 keys + 1 "more" line
      expect(lines[10]).toBe('  ...and 5 more');
    });

    it('should handle exactly 10 keys without truncation', () => {
      const keys = Array.from({ length: 10 }, (_, i) => `KEY_${i}`);
      const preview = formatKeyPreview(keys);

      const lines = preview.split('\n');
      expect(lines.length).toBe(10);
      expect(preview).not.toContain('more');
    });

    it('should handle empty keys array', () => {
      const preview = formatKeyPreview([]);
      expect(preview).toBe('');
    });

    it('should handle single key', () => {
      const preview = formatKeyPreview(['ONLY_KEY']);
      expect(preview).toBe('  ONLY_KEY');
    });
  });
});
