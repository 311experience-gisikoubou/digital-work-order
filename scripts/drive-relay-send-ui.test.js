const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app/drive-relay-send-ui.js'), 'utf8');
const ordersSource = fs.readFileSync(path.join(root, 'orders.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const ref = 'dwo:123e4567-e89b-42d3-a456-426614174000';
const jobId = 'job_' + 'a'.repeat(64);

function load() {
  const listeners = new Map();
  const toasts = [];
  const state = { renders: 0 };
  const sandbox = {
    confirm: () => true,
    document: {
      createElement(tag) {
        assert.equal(tag, 'button');
        const handlers = new Map();
        return {
          disabled: false,
          addEventListener(type, handler) { handlers.set(type, handler); },
          async click() { return handlers.get('click')(); }
        };
      }
    },
    addEventListener(type, handler) { listeners.set(type, handler); },
    renderOrders() { state.renders += 1; },
    showToast(message, type) { toasts.push({ message, type }); }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'drive-relay-send-ui.js' });
  return { sandbox, listeners, state, toasts };
}

test('explicit send UI stays absent until an exact frozen controller is installed', () => {
  const { sandbox } = load();
  assert.equal(sandbox.DriveRelaySendUi.createButton(ref), null);
  assert.throws(
    () => sandbox.DriveRelaySendUi.install({ dispatch() {} }),
    /DRIVE_RELAY_SEND_CONTROLLER_INVALID/
  );
});

test('one explicit activation composes the stored session authority into the UI without exposing it', async () => {
  const { sandbox, state } = load();
  const controller = Object.freeze({
    async dispatch() { return { status: 'KEEP_PENDING', jobId }; }
  });
  let receivedUrl = null;
  sandbox.DriveRelaySessionStore = Object.freeze({
    async activateDeployment(url) {
      receivedUrl = url;
      return controller;
    }
  });
  sandbox.DwoFinalIssue = { setIssuedDriveSessionProviderTrial() {} };

  const result = await sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/example/exec');
  assert.equal(result.available, true);
  assert.deepEqual(Object.keys(result), ['available']);
  assert.equal(receivedUrl, 'https://script.google.com/macros/s/example/exec');
  assert.equal(state.renders, 1);
  assert.ok(sandbox.DriveRelaySendUi.createButton(ref));
});

test('activation authority replacement or UI install failure clears the final-issue provider', async () => {
  const first = load();
  const firstClears = [];
  const firstController = Object.freeze({ dispatch() {} });
  first.sandbox.DwoFinalIssue = {
    setIssuedDriveSessionProviderTrial(value) { firstClears.push(value); }
  };
  first.sandbox.DriveRelaySessionStore = Object.freeze({
    async activateDeployment() {
      first.sandbox.DriveRelaySessionStore = Object.freeze({ activateDeployment() {} });
      return firstController;
    }
  });
  await assert.rejects(
    first.sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/example/exec'),
    /DRIVE_RELAY_SEND_AUTHORITY_CHANGED/
  );
  assert.deepEqual(firstClears, [null]);
  assert.equal(first.sandbox.DriveRelaySendUi.createButton(ref), null);

  const replacedFinalIssue = load();
  const replacedClears = [];
  replacedFinalIssue.sandbox.DwoFinalIssue = {
    setIssuedDriveSessionProviderTrial(value) { replacedClears.push(value); }
  };
  replacedFinalIssue.sandbox.DriveRelaySessionStore = Object.freeze({
    async activateDeployment() {
      replacedFinalIssue.sandbox.DwoFinalIssue = { setIssuedDriveSessionProviderTrial() {} };
      return firstController;
    }
  });
  await assert.rejects(
    replacedFinalIssue.sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/example/exec'),
    /DRIVE_RELAY_SEND_AUTHORITY_CHANGED/
  );
  assert.deepEqual(replacedClears, [null]);
  assert.equal(replacedFinalIssue.sandbox.DriveRelaySendUi.createButton(ref), null);

  const second = load();
  const secondClears = [];
  second.sandbox.DwoFinalIssue = {
    setIssuedDriveSessionProviderTrial(value) { secondClears.push(value); }
  };
  second.sandbox.DriveRelaySessionStore = Object.freeze({
    async activateDeployment() { return Object.freeze({ dispatch() {} }); }
  });
  second.sandbox.renderOrders = () => { throw new Error('RENDER_FAILED'); };
  await assert.rejects(
    second.sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/example/exec'),
    /RENDER_FAILED/
  );
  assert.deepEqual(secondClears, [null]);
  assert.equal(second.sandbox.DriveRelaySendUi.createButton(ref), null);
});

test('concurrent activation is rejected without replacing or clearing the pending authority', async () => {
  const { sandbox, state } = load();
  let resolveActivation;
  let activations = 0;
  const clears = [];
  const controller = Object.freeze({ dispatch() {} });
  sandbox.DwoFinalIssue = {
    setIssuedDriveSessionProviderTrial(value) { clears.push(value); }
  };
  sandbox.DriveRelaySessionStore = Object.freeze({
    activateDeployment() {
      activations += 1;
      return new Promise((resolve) => { resolveActivation = resolve; });
    }
  });

  const first = sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/first/exec');
  await assert.rejects(
    sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/second/exec'),
    /DRIVE_RELAY_SEND_ACTIVATION_IN_PROGRESS/
  );
  assert.equal(activations, 1);
  assert.deepEqual(clears, []);
  resolveActivation(controller);
  assert.equal((await first).available, true);
  assert.equal(state.renders, 1);
  assert.ok(sandbox.DriveRelaySendUi.createButton(ref));
});

test('pagehide invalidates a pending activation and clears only its late provider', async () => {
  const { sandbox, listeners, state } = load();
  let resolveActivation;
  const clears = [];
  const controller = Object.freeze({ dispatch() {} });
  sandbox.DwoFinalIssue = {
    setIssuedDriveSessionProviderTrial(value) { clears.push(value); }
  };
  sandbox.DriveRelaySessionStore = Object.freeze({
    activateDeployment() {
      return new Promise((resolve) => { resolveActivation = resolve; });
    }
  });

  const pending = sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/example/exec');
  listeners.get('pagehide')();
  assert.equal(state.renders, 1);
  assert.equal(sandbox.DriveRelaySendUi.createButton(ref), null);
  resolveActivation(controller);
  await assert.rejects(pending, /DRIVE_RELAY_SEND_ACTIVATION_INVALIDATED/);
  assert.deepEqual(clears, [null]);
  assert.equal(sandbox.DriveRelaySendUi.createButton(ref), null);
});

// Enough DOM for the unsent section; the base double only knows buttons.
function loadWithDom() {
  const loaded = load();
  const makeNode = tag => {
    const handlers = new Map();
    const node = { tag, children: [], parentNode: null, className: '', textContent: '', id: '', disabled: false,
      addEventListener(type, handler) { handlers.set(type, handler); },
      click: () => handlers.get('click')(),
      appendChild(child) { child.parentNode = node; node.children.push(child); return child; },
      insertBefore(child, before) { child.parentNode = node; node.children.splice(node.children.indexOf(before), 0, child); },
      remove() { node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1); node.parentNode = null; }
    };
    return node;
  };
  const view = makeNode('div'), list = makeNode('div');
  list.id = 'order-list';
  view.appendChild(list);
  loaded.sandbox.document = { createElement: makeNode, getElementById: id => view.children.find(node => node.id === id) || null };
  const all = node => [node, ...node.children.flatMap(all)];
  return { ...loaded, view,
    section: () => view.children.find(node => node.id === 'drive-relay-unsent'),
    buttons: node => all(node).filter(item => item.tag === 'button'),
    text: node => all(node).map(item => item.textContent).join('\n') };
}
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise(resolve => setImmediate(resolve)); };

test('returning to the same page after a PDF proves the pairing again and restores the button', async () => {
  const { sandbox, listeners, toasts } = load();
  const urls = [];
  let failure = null;
  sandbox.DwoFinalIssue = { setIssuedDriveSessionProviderTrial() {} };
  sandbox.DriveRelaySessionStore = Object.freeze({
    async activateDeployment(url) {
      urls.push(url);
      if (failure) throw failure;
      return Object.freeze({ dispatch() {} });
    }
  });
  const url = 'https://script.google.com/macros/s/example/exec';
  const button = () => sandbox.DriveRelaySendUi.createButton(ref);

  listeners.get('pageshow')();
  await settle();
  assert.deepEqual(urls, [], 'opening the page must never switch sending on by itself');
  await sandbox.DriveRelaySendUi.activateDeployment(url);
  listeners.get('pagehide')();
  assert.equal(button(), null, 'nothing can be sent while the page is away');
  listeners.get('pageshow')();
  await settle();
  assert.deepEqual(urls, [url, url]);
  assert.ok(button());

  // Left again before the renewed proof finished, then returned.
  listeners.get('pagehide')();
  listeners.get('pageshow')();
  listeners.get('pagehide')();
  await settle();
  assert.equal(button(), null);
  listeners.get('pageshow')();
  await settle();
  assert.ok(button());
  assert.deepEqual(toasts, []);

  listeners.get('pagehide')();
  failure = new Error('DRIVE_SESSION_CREDENTIAL_MISSING');
  listeners.get('pageshow')();
  await settle();
  assert.equal(button(), null);
  assert.match(toasts.at(-1).message, /再開できませんでした/);
});

test('audit 5: a waiting resume is void once the page is left again', async () => {
  const { sandbox, listeners } = load();
  const waiting = [];
  let hold = false;
  sandbox.DwoFinalIssue = { setIssuedDriveSessionProviderTrial() {} };
  sandbox.DriveRelaySessionStore = Object.freeze({
    activateDeployment() {
      const controller = Object.freeze({ dispatch() {} });
      return hold ? new Promise(resolve => waiting.push(() => resolve(controller))) : Promise.resolve(controller);
    }
  });
  const button = () => sandbox.DriveRelaySendUi.createButton(ref);
  const releaseAll = async () => {
    await settle();
    while (waiting.length) { waiting.shift()(); await settle(); }
  };
  await sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/example/exec');
  hold = true;
  for (const type of ['pagehide', 'pageshow', 'pagehide', 'pageshow', 'pagehide']) listeners.get(type)();
  await releaseAll();
  assert.equal(button(), null, 'the last action was leaving the page');
  for (const type of ['pageshow', 'pagehide', 'pageshow']) listeners.get(type)();
  await releaseAll();
  assert.ok(button(), 'the last action was returning to the page');
});

test('unsent orders from a closed tab are listed without patient data and leave the list once accepted', async () => {
  const { sandbox, listeners, section, buttons, text } = loadWithDom();
  let refs = [ref];
  const sent = [];
  sandbox.DwoFinalIssue = {
    setIssuedDriveSessionProviderTrial() {},
    async listIssuedDriveSessionUnsentTrial() { return { workOrderRefs: refs.slice(), unverifiedCount: 1, remainingCount: 0 }; }
  };
  sandbox.DriveRelaySessionStore = Object.freeze({
    async activateDeployment() {
      return Object.freeze({ async dispatch(value) { sent.push(value); refs = []; return { status: 'RELAY_REPORTED_ACCEPTED', jobId }; } });
    }
  });
  assert.equal(section(), undefined);
  await sandbox.DriveRelaySendUi.activateDeployment('https://script.google.com/macros/s/example/exec');
  await settle();
  assert.match(text(section()), /指示書ID 123e4567/);
  assert.match(text(section()), /送信できない記録が 1 件/);
  assert.equal(buttons(section()).length, 1);
  await buttons(section())[0].click();
  await settle();
  assert.deepEqual(sent, [ref]);
  assert.equal(buttons(section()).length, 0);
  listeners.get('pagehide')();
  await settle();
  assert.equal(section(), undefined);
});

test('explicit confirmation reports relay acceptance separately from lab ACK', async () => {
  const { sandbox, state, toasts } = load();
  const calls = [];
  const controller = Object.freeze({
    async dispatch(workOrderRef) {
      calls.push(workOrderRef);
      return { status: 'RELAY_REPORTED_ACCEPTED', jobId };
    }
  });
  assert.equal(sandbox.DriveRelaySendUi.install(controller).available, true);
  assert.equal(state.renders, 1);
  const button = sandbox.DriveRelaySendUi.createButton(ref);
  assert.equal(button.textContent, '技工所へ送信');
  assert.match(button.title, /受領確認とは別/);
  await button.click();
  assert.deepEqual(calls, [ref]);
  assert.deepEqual(toasts, [{
    message: '中継への保存を確認しました（技工所の受領確認待ち）',
    type: undefined
  }]);
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, '技工所へ送信');
});

test('cancel, uncertain response, controller replacement and pagehide fail closed', async () => {
  const { sandbox, listeners, state, toasts } = load();
  let dispatches = 0;
  const controller = Object.freeze({
    async dispatch(workOrderRef) {
      dispatches += 1;
      return { status: 'KEEP_PENDING', jobId };
    }
  });
  sandbox.DriveRelaySendUi.install(controller);
  const button = sandbox.DriveRelaySendUi.createButton(ref);
  sandbox.confirm = () => false;
  await button.click();
  assert.equal(dispatches, 0);

  sandbox.confirm = () => true;
  await button.click();
  assert.equal(dispatches, 1);
  assert.match(toasts.at(-1).message, /同じ指示書で再確認/);
  assert.throws(
    () => sandbox.DriveRelaySendUi.install(Object.freeze({ dispatch() {} })),
    /DRIVE_RELAY_SEND_CONTROLLER_REPLACEMENT_FORBIDDEN/
  );
  listeners.get('pagehide')();
  assert.equal(sandbox.DriveRelaySendUi.createButton(ref), null);
  assert.equal(state.renders, 2);
});

test('orders wire the gated button and the module loads before orders', () => {
  assert.match(ordersSource, /DriveRelaySendUi\.createButton\(order\.workOrderRef\)/);
  assert.match(ordersSource, /if \(sendBtn\) actions\.appendChild\(sendBtn\)/);
  const moduleIndex = html.indexOf('<script src="app/drive-relay-send-ui.js">');
  const ordersIndex = html.indexOf('<script src="orders.js">');
  assert.ok(moduleIndex >= 0 && moduleIndex < ordersIndex);
});
