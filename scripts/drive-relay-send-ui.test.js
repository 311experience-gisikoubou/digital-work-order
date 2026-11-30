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
