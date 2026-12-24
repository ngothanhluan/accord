// The folder of the registry answer. A relative cache folder would put the release cache inside whatever repository the session
// stands in, so an empty or relative variable counts as unset. setup.ts mocks cachePath for every other test; this one takes the real function.
import { homedir, platform as hostPlatform } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const { cachePath } = await vi.importActual<typeof import('../src/commands/registry.js')>('../src/commands/registry.js');

const host = hostPlatform();
const onPlatform = (platform: NodeJS.Platform): void => {
  Object.defineProperty(process, 'platform', { value: platform });
};
afterEach(() => {
  onPlatform(host);
  vi.unstubAllEnvs();
});

const READINGS = [
  { platform: 'linux', name: 'XDG_CACHE_HOME', ignored: ['cache', './cache', '../x', '', undefined], fallback: ['.cache'] },
  { platform: 'win32', name: 'LOCALAPPDATA', ignored: ['cache', './cache', '../x', '', undefined], fallback: ['AppData', 'Local'] },
] as const;

it('risk:security an empty or relative cache variable gives the folder under the home folder', () => {
  for (const { platform, name, ignored, fallback } of READINGS) {
    onPlatform(platform);
    for (const value of ignored) {
      vi.stubEnv(name, value);
      expect(cachePath(), `${platform} ${name}=${JSON.stringify(value)}`).toBe(join(homedir(), ...fallback, 'accord', 'registry.json'));
    }
  }
});

it('risk:regression an absolute cache variable is used as given', () => {
  const base = join(homedir(), 'elsewhere');
  for (const { platform, name } of READINGS) {
    onPlatform(platform);
    vi.stubEnv(name, base);
    expect(cachePath(), `${platform} ${name}`).toBe(join(base, 'accord', 'registry.json'));
  }
});
