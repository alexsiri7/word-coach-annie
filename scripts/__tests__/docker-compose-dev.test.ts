import { readFileSync } from 'fs';
import { join } from 'path';
import { parse } from 'yaml';

interface ComposeService {
  image?: string;
}

function services(file: string): Record<string, ComposeService> {
  return (parse(readFileSync(join(__dirname, '../..', file), 'utf-8')) as {
    services: Record<string, ComposeService>;
  }).services;
}

describe('dev compose images', () => {
  it('pins phoenix to a digest or an explicit version', () => {
    expect(services('docker-compose.dev.yml').phoenix.image).toMatch(/@sha256:[0-9a-f]{64}$|:\d+(\.\d+)+$/);
  });
});
