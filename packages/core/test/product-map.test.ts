// The stale-map check of `accord audit`: it speaks only once a map tool is set, and then names how many commits changed the repository outside accord/ since the map was last committed.
import { expect, it } from 'vitest';
import { MAP_FOLDER, MAP_TOOLS, mapEnabled, mapStale, underMapFolder } from '../src/index.js';

it('risk:regression with no tool set the check returns nothing whatever the history says (SM-05)', () => {
  expect(mapStale({ enabled: false, laterCommits: 40 })).toBeUndefined();
  expect(mapStale({ enabled: false, lastMapCommit: 'abc1234', laterCommits: 3 })).toBeUndefined();
  expect(mapStale({ enabled: false, laterCommits: 0 })).toBeUndefined();
});

it('risk:regression a tool with no commit under the folder says no map is committed there yet (SM-05)', () => {
  const draft = mapStale({ enabled: true, laterCommits: 0 });
  expect(draft?.text).toContain('no map is committed under accord/map/ yet');
  expect(draft?.fix).toContain('nothing is blocked');
});

it('risk:regression later commits outside accord/ are counted in the warning, and none means nothing to say (SM-05)', () => {
  const stale = mapStale({ enabled: true, lastMapCommit: 'abc1234', laterCommits: 3 });
  expect(stale?.text).toContain('3 commits');
  expect(stale?.text).toContain('abc1234');
  expect(mapStale({ enabled: true, lastMapCommit: 'abc1234', laterCommits: 1 })?.text).toContain('1 commit ');
  expect(mapStale({ enabled: true, lastMapCommit: 'abc1234', laterCommits: 0 })).toBeUndefined();
});

it('risk:parsing a tool is set only when the key holds a word other than none, and the folder test needs the slash (SM-03, SM-06)', () => {
  expect(mapEnabled(undefined)).toBe(false);
  expect(mapEnabled('none')).toBe(false);
  expect(mapEnabled('')).toBe(false);
  expect(mapEnabled('anything')).toBe(true);
  expect(MAP_TOOLS).toEqual(['none']);
  expect(underMapFolder(MAP_FOLDER + 'part-a.json')).toBe(true);
  for (const path of ['accord/map', 'accord/map.md', 'accord/mapx/a.md', 'src/accord/map/a.json', 'accord/tickets/accord/map/a']) expect(underMapFolder(path), path).toBe(false);
});
