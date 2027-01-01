(function(global) {
  'use strict';

  const WORK_ORDER_REF_PATTERN =
    /^dwo:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const JOB_ID_PATTERN = /^job_[0-9a-f]{64}$/;
  const CONTROLLER_KEYS = 'dispatch';
  const RESULT_KEYS = 'jobId|status';
  const UNSENT_SECTION_ID = 'drive-relay-unsent';
  let activeController = null;
  let activeFinalIssue = null;
  let pendingActivation = null;
  let activationSequence = 0;
  // Memory only: lets the same page, restored by the browser after a PDF was
  // shown, prove its stored pairing again instead of losing the send button.
  let activeDeploymentUrl = null;
  let suspendedDeploymentUrl = null;
  let unsentRenderSequence = 0;
  let pageExits = 0;

  function isExactController(controller) {
    return controller !== null && typeof controller === 'object' &&
      !Array.isArray(controller) && Object.isFrozen(controller) &&
      Object.keys(controller).sort().join('|') === CONTROLLER_KEYS &&
      typeof controller.dispatch === 'function';
  }

  function install(controller) {
    if (!isExactController(controller)) throw new Error('DRIVE_RELAY_SEND_CONTROLLER_INVALID');
    if (activeController && activeController !== controller) {
      throw new Error('DRIVE_RELAY_SEND_CONTROLLER_REPLACEMENT_FORBIDDEN');
    }
    const previousController = activeController;
    activeController = controller;
    try {
      if (typeof global.renderOrders === 'function') global.renderOrders();
    } catch (error) {
      activeController = previousController;
      throw error;
    }
    return Object.freeze({ available: true });
  }

  function clearFinalIssueProvider(finalIssue) {
    if (!finalIssue || typeof finalIssue.setIssuedDriveSessionProviderTrial !== 'function') return;
    try { finalIssue.setIssuedDriveSessionProviderTrial(null); } catch (_) {}
  }

  async function activateDeployment(deploymentUrl) {
    if (activeController) throw new Error('DRIVE_RELAY_SEND_ALREADY_ACTIVE');
    if (pendingActivation) throw new Error('DRIVE_RELAY_SEND_ACTIVATION_IN_PROGRESS');
    const sessionStore = global.DriveRelaySessionStore;
    const finalIssue = global.DwoFinalIssue;
    if (!sessionStore || !Object.isFrozen(sessionStore) ||
        typeof sessionStore.activateDeployment !== 'function') {
      throw new Error('DRIVE_RELAY_SEND_SESSION_AUTHORITY_UNAVAILABLE');
    }
    if (!finalIssue || typeof finalIssue.setIssuedDriveSessionProviderTrial !== 'function') {
      throw new Error('DRIVE_RELAY_SEND_FINAL_ISSUE_AUTHORITY_UNAVAILABLE');
    }

    const activation = { id: ++activationSequence, cancelled: false };
    activation.settled = new Promise(resolve => { activation.settle = resolve; });
    pendingActivation = activation;
    try {
      const controller = await sessionStore.activateDeployment(deploymentUrl);
      if (activation.cancelled || pendingActivation !== activation) {
        clearFinalIssueProvider(finalIssue);
        throw new Error('DRIVE_RELAY_SEND_ACTIVATION_INVALIDATED');
      }
      if (global.DriveRelaySessionStore !== sessionStore || global.DwoFinalIssue !== finalIssue) {
        clearFinalIssueProvider(finalIssue);
        throw new Error('DRIVE_RELAY_SEND_AUTHORITY_CHANGED');
      }
      try {
        const result = install(controller);
        activeFinalIssue = finalIssue;
        activeDeploymentUrl = deploymentUrl;
        suspendedDeploymentUrl = null;
        renderUnsentOrders();
        return result;
      } catch (error) {
        clearFinalIssueProvider(finalIssue);
        throw error;
      }
    } finally {
      if (pendingActivation === activation) pendingActivation = null;
      activation.settle();
    }
  }

  function isExactResult(result) {
    return result !== null && typeof result === 'object' && !Array.isArray(result) &&
      Object.keys(result).sort().join('|') === RESULT_KEYS &&
      JOB_ID_PATTERN.test(result.jobId || '') &&
      (result.status === 'RELAY_REPORTED_ACCEPTED' || result.status === 'KEEP_PENDING');
  }

  function notify(message, type) {
    if (typeof global.showToast === 'function') global.showToast(message, type);
  }

  function clearControllerAndRender() {
    pageExits += 1;
    if (pendingActivation) pendingActivation.cancelled = true;
    const finalIssue = activeFinalIssue;
    if (activeDeploymentUrl !== null) suspendedDeploymentUrl = activeDeploymentUrl;
    activeController = null;
    activeFinalIssue = null;
    activeDeploymentUrl = null;
    clearFinalIssueProvider(finalIssue);
    if (typeof global.renderOrders === 'function') global.renderOrders();
    renderUnsentOrders();
  }

  // Only a page that was already sending resumes. A newly loaded page has no
  // suspended URL and stays off until it is explicitly activated.
  async function resumeSuspendedActivation() {
    const exits = pageExits;
    while (suspendedDeploymentUrl !== null && pendingActivation) {
      await pendingActivation.settled;
      // Left again while waiting: only the next return may resume.
      if (exits !== pageExits) return;
    }
    if (suspendedDeploymentUrl === null || activeController) return;
    try {
      await activateDeployment(suspendedDeploymentUrl);
    } catch (error) {
      // Leaving the page again keeps the URL for the next return.
      if (error && error.message === 'DRIVE_RELAY_SEND_ACTIVATION_INVALIDATED') return;
      suspendedDeploymentUrl = null;
      notify('送信機能を再開できませんでした。画面を開き直してください', 'error');
    }
  }

  function element(tag, className, text) {
    const node = global.document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  // Unsent orders whose own tab is gone. The device keeps no readable patient or
  // clinic data for them, so only the opaque order ID can be shown.
  async function renderUnsentOrders() {
    const sequence = ++unsentRenderSequence;
    const doc = global.document;
    if (!doc || typeof doc.getElementById !== 'function') return;
    const finalIssue = activeFinalIssue;
    let unsent = null;
    if (activeController && finalIssue && typeof finalIssue.listIssuedDriveSessionUnsentTrial === 'function') {
      try {
        unsent = await finalIssue.listIssuedDriveSessionUnsentTrial();
      } catch (_) {
        if (sequence === unsentRenderSequence) notify('未送信の一覧を確認できませんでした', 'error');
      }
    }
    if (sequence !== unsentRenderSequence) return;
    const previous = doc.getElementById(UNSENT_SECTION_ID);
    if (previous) previous.remove();
    const orderList = doc.getElementById('order-list');
    if (!orderList || !unsent ||
        !(unsent.workOrderRefs.length || unsent.unverifiedCount || unsent.remainingCount)) return;

    const section = element('div', 'order-group');
    section.id = UNSENT_SECTION_ID;
    section.appendChild(element('div', 'order-group-date', '📤 送信を確認できていない指示書'));
    unsent.workOrderRefs.forEach(ref => {
      const item = element('div', 'order-item');
      const info = element('div', 'order-info');
      info.appendChild(element('div', 'order-patient', '指示書ID ' + ref.slice(4, 12)));
      info.appendChild(element('div', 'order-meta', '患者名は暗号化されているため表示できません'));
      item.appendChild(info);
      const actions = element('div', 'order-actions');
      actions.appendChild(createButton(ref));
      item.appendChild(actions);
      section.appendChild(item);
    });
    if (unsent.remainingCount) {
      section.appendChild(element('div', 'order-meta', 'ほかに ' + unsent.remainingCount + ' 件あります。送信すると続きを表示します'));
    }
    if (unsent.unverifiedCount) {
      section.appendChild(element('div', 'order-meta', '確認できないため送信できない記録が ' + unsent.unverifiedCount + ' 件あります'));
    }
    orderList.parentNode.insertBefore(section, orderList);
  }

  function createButton(workOrderRef) {
    const controller = activeController;
    if (!controller) return null;
    if (!WORK_ORDER_REF_PATTERN.test(workOrderRef || '')) {
      throw new Error('DRIVE_RELAY_SEND_WORK_ORDER_REF_INVALID');
    }

    const button = global.document.createElement('button');
    button.className = 'act-btn detail';
    button.textContent = '技工所へ送信';
    button.title = '暗号化指示書を中継へ送信（技工所の受領確認とは別）';
    button.addEventListener('click', async function() {
      if (activeController !== controller) {
        notify('送信設定が変わったため処理を中止しました', 'error');
        return;
      }
      if (typeof global.confirm !== 'function' || !global.confirm(
        '暗号化した指示書を中継へ送信します。技工所の受領完了ではありません。送信しますか？'
      )) return;

      button.disabled = true;
      button.textContent = '送信確認中…';
      try {
        const result = await controller.dispatch(workOrderRef);
        if (!isExactResult(result)) {
          throw new Error('DRIVE_RELAY_SEND_RESULT_INVALID');
        }
        if (result.status === 'RELAY_REPORTED_ACCEPTED') {
          notify('中継への保存を確認しました（技工所の受領確認待ち）');
          renderUnsentOrders();
        } else {
          notify('送信状態を確認できません。同じ指示書で再確認できます', 'error');
        }
      } catch (_) {
        notify('送信を確認できませんでした。同じ指示書で再確認できます', 'error');
      } finally {
        if (activeController === controller) {
          button.disabled = false;
          button.textContent = '技工所へ送信';
        }
      }
    });
    return button;
  }

  if (typeof global.addEventListener === 'function') {
    global.addEventListener('pagehide', clearControllerAndRender);
    global.addEventListener('pageshow', resumeSuspendedActivation);
  }

  global.DriveRelaySendUi = Object.freeze({ activateDeployment, install, createButton });
})(typeof window !== 'undefined' ? window : globalThis);
