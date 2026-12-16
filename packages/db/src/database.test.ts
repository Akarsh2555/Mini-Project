import { describe, expect, it } from 'vitest';
import { poolConfig } from './database';

describe('poolConfig', () => {
  it('enforces verified TLS on the Supabase session pooler and preserves the configured CA', () => {
    const url = 'postgresql://postgres.project:secret@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=require&sslrootcert=local-ca.crt';
    const config = poolConfig(url);
    const connection = new URL(config.connectionString ?? '');
    expect(connection.searchParams.get('sslmode')).toBe('verify-full');
    expect(connection.searchParams.get('sslrootcert')).toBe('local-ca.crt');
    expect(config.connectionTimeoutMillis).toBe(15_000);
  });

  it('enforces verified TLS on a direct Supabase connection', () => {
    const url = 'postgresql://postgres:secret@db.project.supabase.co:5432/postgres?sslmode=disable';
    expect(poolConfig(url).connectionString).toContain('sslmode=verify-full');
  });

  it('rejects transaction pooler addresses for the application and migrations', () => {
    expect(() => poolConfig('postgresql://postgres:secret@aws-0-region.pooler.supabase.com:6543/postgres'))
      .toThrow(/Session pooler or Direct/);
  });

  it('preserves native settings for an isolated PostgreSQL test database', () => {
    const url = 'postgresql://lab:lab@127.0.0.1:5432/microwave_lab?options=-c+search_path%3Dlab_test';
    expect(poolConfig(url).connectionString).toBe(url);
  });
});
