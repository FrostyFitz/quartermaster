// In-app navigation (src/lib/navigate.ts) asks before leaving a page that holds unsaved work, driven with a fake browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const events = new EventTarget();
let answer = true;
const asked = [];
globalThis.location = { pathname: '/spec/demo', search: '' };
const go = (_s, _t, to) => Object.assign(location, { pathname: to, search: '' });
globalThis.history = { pushState: go, replaceState: go };
globalThis.confirm = (text) => (asked.push(text), answer);
globalThis.addEventListener = events.addEventListener.bind(events);
const { guardLeaving, navigate, listeners } = await import('../src/lib/navigate.ts');
let seen = 0;
listeners.add(() => seen++);
events.addEventListener('popstate', () => seen++);
const back = (to) => {
  location.pathname = to;
  events.dispatchEvent(new Event('popstate'));
};

test('an unsaved draft keeps the captain on the page unless they choose to discard it', () => {
  let why = 'Your edit to spec is not saved. Leave and discard it?';
  const unguard = guardLeaving(() => why);

  answer = false;
  navigate('/spec');
  assert.equal(location.pathname, '/spec/demo');
  assert.deepEqual(asked, [why]);
  back('/spec');
  assert.equal(location.pathname, '/spec/demo', 'a refused back is undone');
  assert.equal(seen, 0, 'the page never saw a refused navigation');

  answer = true;
  navigate('/spec');
  assert.equal(location.pathname, '/spec');
  assert.equal(seen, 1);

  navigate('/spec/demo');
  why = null;
  asked.length = 0;
  answer = false;
  back('/spec');
  assert.equal(location.pathname, '/spec');
  assert.deepEqual(asked, [], 'nothing unsaved: no question');
  unguard();
});
