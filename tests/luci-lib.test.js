'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const libraryPath = process.env.LIB_PATH || path.resolve(
  __dirname,
  '../luci/htdocs/luci-static/resources/meownetvpn/lib.js'
);

const URLTEST_OUTPUT = [
  '#ts=1796630400|state=done|done=2|total=2',
  'srv1|Reserve|285|active',
  'srv2|Home|—|no answer'
].join('\n');

const UI_LOAD_OUTPUT = [
  '@@pingcache', 'srv1|Reserve|entry|123',
  '@@urltest', URLTEST_OUTPUT,
  '@@history', '100,10,20',
  '@@pinghist', '100,33',
  '@@status', 'version: 3.4.0', 'service: running', 'xray:    up', 'tun2socks: up', ''
].join('\n');

const UI_LOAD = { output: UI_LOAD_OUTPUT };
const calls = [];
let settings = {};

function element(tag, attributes, children) {
  const node = {
    tag,
    attributes: attributes || {},
    children: [],
    style: {},
    textContent: '',
    innerHTML: '',
    className: '',
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
  };
  const values = Array.isArray(children) ? children : [children];
  values.forEach((child) => {
    if (child !== undefined && child !== null) node.children.push(child);
  });
  return node;
}

function loadLibrary() {
  const sandbox = {
    console,
    Promise,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    RegExp,
    parseInt,
    parseFloat,
    isNaN,
    setTimeout: (callback) => {
      callback();
      return 0;
    },
    clearTimeout: () => {},
    location: { reload: () => {} },
    navigator: {},
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {}
    },
    window: { L: { env: {} } },
    document: {
      addEventListener: () => {},
      querySelectorAll: () => [],
      createTextNode: (text) => String(text)
    },
    _: (text) => text,
    E: element,
    poll: { add: () => {}, start: () => {}, stop: () => {} },
    ui: { createHandlerFn: (self, callback) => callback },
    uci: { load: async () => ({}), get: (config, section, key) => settings[key] },
    fs: {
      exec: async (executable, args) => {
        assert.equal(executable, '/usr/bin/meownetvpn');
        calls.push(args.join(' '));
        if (args[0] === 'ui-load') return { code: 0, stdout: UI_LOAD.output };
        throw new Error(`Unexpected command: ${args.join(' ')}`);
      }
    },
    view: { extend: (definition) => definition }
  };
  sandbox.baseclass = {
    extend(definition) {
      class Base {}
      Object.assign(Base.prototype, definition);
      return Base;
    }
  };

  const source = fs.readFileSync(libraryPath, 'utf8');
  const Base = vm.runInNewContext(`(function(){\n${source}\n})()`, sandbox, {
    filename: libraryPath
  });
  return new Base();
}

test('loadBase initializes URL-test maps used by overview and servers pages', async () => {
  const page = loadLibrary();
  await page.loadBase();

  assert.equal(page.pingMap.srv1, '123');
  assert.equal(page.utMap.srv1, '285');
  assert.equal(page.utMap.srv2, '—');
  assert.equal(page.utMeta.state, 'done');
  assert.equal(page.utMeta.done, '2');
  assert.equal(page.utNote.srv2, 'no answer');
});

test('one exec brings everything the first paint needs', async () => {
  const page = loadLibrary();
  calls.length = 0;
  await page.loadBase();
  page._badge = element('span');
  page._ver = element('span');
  const status = await page.refreshStatus();

  assert.deepEqual(calls, ['ui-load']);
  assert.equal(page._hist, '100,10,20');
  assert.equal(page._pingHist, '100,33');
  assert.equal(status.service, 'running');
  assert.equal(page._ver.textContent, 'v3.4.0');
});

test('server mode falls back to the two switches it replaced', () => {
  const page = loadLibrary();
  const mode = (values) => { settings = values; return page.serverMode(); };

  assert.equal(mode({}), 'stable');
  assert.equal(mode({ failover: '1', auto_best: '0' }), 'stable');
  assert.equal(mode({ failover: '0' }), 'fixed');
  assert.equal(mode({ failover: '0', auto_best: '1' }), 'fast');
  assert.equal(mode({ server_mode: 'fixed', auto_best: '1' }), 'fixed');
  settings = {};
});

test('URL-test helpers report measurements and failed servers', () => {
  const page = loadLibrary();
  page.parseUrltest(URLTEST_OUTPUT);

  assert.equal(page.utCell('srv1'), '285');
  assert.equal(page.utCell('srv2'), 'нет ответа');
  assert.equal(page.utFailed('srv1'), false);
  assert.equal(page.utFailed('srv2'), true);
  assert.match(page.utText(), /Проверено/);
});

test('server labels prefer real tunnel latency over entry ping', () => {
  const page = loadLibrary();
  page.parseUrltest(URLTEST_OUTPUT);
  page.pingMap = { srv1: '123' };

  assert.equal(page.srvLabel('srv1', 'Reserve'), 'Reserve · 285 мс');
});

test('latency pills render measured and failed states', () => {
  const page = loadLibrary();

  const measured = page.latPill('285', 'rt', 'через сервер ');
  const failed = page.latPill('—', 'rt', 'через сервер ', true);

  assert.equal(measured.attributes.class, 'mk-pill ok');
  assert.deepEqual(Array.from(measured.children), ['через сервер 285 мс']);
  assert.equal(failed.attributes.class, 'mk-pill bad');
  assert.deepEqual(Array.from(failed.children), ['через сервер нет ответа']);
});

test('panel helper renders a titled LuCI section', () => {
  const page = loadLibrary();
  const content = element('span', {}, ['content']);
  const panel = page.panel('State', 'Hint', [content]);

  assert.equal(panel.attributes.class, 'cbi-section mk-panel');
  assert.equal(panel.children[0].tag, 'h3');
  assert.equal(panel.children.at(-1), content);
});

test('paintHero updates live status and traffic', () => {
  const page = loadLibrary();
  page._hero = {
    state: element('div'),
    stateTxt: element('span'),
    server: element('b'),
    subnets: element('b'),
    rx: element('b'),
    tx: element('b')
  };

  page.paintHero({ server: 'Reserve', subnets: '136', rx_rate: '2048', tx_rate: '1024' }, true, true, true);

  assert.equal(page._hero.state.className, 'mk-state mk-up');
  assert.equal(page._hero.stateTxt.textContent, 'Подключено');
  assert.equal(page._hero.server.textContent, 'Reserve');
  assert.equal(page._hero.subnets.textContent, '136');
  assert.equal(page._hero.rx.textContent, '2 КБ/с');
  assert.equal(page._hero.tx.textContent, '1 КБ/с');
});

test('routing and tunnel labels required by other pages are available', () => {
  const page = loadLibrary();

  assert.equal(page.listName('telegram'), 'Telegram — мессенджер и звонки');
  assert.equal(page.listName('unknown_list'), 'unknown_list');
  assert.equal(page.tunName('default'), 'Основной туннель');
});

test('pollUrltest finishes and repaints completed measurements', async () => {
  const page = loadLibrary();
  const state = element('div');
  page.run = async () => ({ code: 0, out: URLTEST_OUTPUT });

  await page.pollUrltest(state);

  assert.equal(page.utMeta.state, 'done');
  assert.match(state.textContent, /Проверено/);
});

// subscription panels put traffic and expiry into the label, separated by the same
// character the CLI uses between its fields
const PIPED = '🇫🇮 Финляндия-812138169|📊4.81TB|⏳10289D';

test('labels containing the field separator do not shift the measurements', async () => {
  const page = loadLibrary();
  page.parseUrltest(`#ts=1796630400|state=done|done=1|total=1\nsrvf5|${PIPED}|240|`);

  assert.equal(page.utMap.srvf5, '240');
  assert.equal(page.utFailed('srvf5'), false);
  assert.equal(page.shortName(PIPED), '🇫🇮 Финляндия-812138169');
  assert.equal(page.srvLabel('srvf5', PIPED), '🇫🇮 Финляндия-812138169 · 240 мс');
});

test('ping cache lines with a piped label keep the ping, not a piece of the label', async () => {
  const saved = UI_LOAD.output;
  UI_LOAD.output = saved.replace('srv1|Reserve|entry|123', `srv1|${PIPED}|msk3.meownet.app|41|0`);
  try {
    const page = loadLibrary();
    await page.loadBase();
    assert.equal(page.pingMap.srv1, '41');
  } finally { UI_LOAD.output = saved; }
});
