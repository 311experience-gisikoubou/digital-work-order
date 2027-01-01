const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const S = require('../media-storage.js');
const M = require('../media.js');

// 架空サンプルのみ
const SAMPLES = {
  photo: { name: 'photo-sample.jpg', type: 'image/jpeg', size: 123456, kind: 'image', source: 'camera-photo' },
  movie: { name: 'movie-sample.mov', type: 'video/quicktime', size: 2345678, kind: 'video', source: 'camera-video' },
  voice: { name: 'voice-sample.webm', type: 'audio/webm', size: 34567, kind: 'audio', source: 'recording' },
  note: { name: 'note-sample.pdf', type: 'application/pdf', size: 45678, kind: 'file', source: 'file-picker' }
};
const WORK_ORDER_REF = 'dwo:123e4567-e89b-42d3-a456-426614174000';
// フォームのdwo_form_draft_v1.draftRefに相当する唯一のowner。テストはこれを明示的に渡す。
const DRAFT_REF = 'draft:123e4567-e89b-42d3-a456-426614174050';

// 実サイズのBlobは作らず、size/typeだけ持つ架空Blobを使う（memory adapterは中身を読まない）。
function fakeBlob(sample) { return { size: sample.size, type: sample.type, name: sample.name }; }

function makeEnv(options) {
  const blobStore = S.createMemoryBlobStore(options && { failOn: options.blobFail });
  const metaStore = S.createMemoryMetaStore(options && { failOn: options.metaFail });
  const log = [];
  const origPut = blobStore.put;
  blobStore.put = async (name, blob) => { log.push('opfs:put'); return origPut(name, blob); };
  const origMeta = metaStore.putAttachment;
  metaStore.putAttachment = async meta => { log.push('meta:put'); return origMeta(meta); };
  const persistence = S.createPersistence({ blobStore, metaStore, crypto: webcrypto });
  return { blobStore, metaStore, persistence, log };
}

async function addSample(env, sample, draftRef) {
  return env.persistence.persistAttachment({
    blob: fakeBlob(sample), source: sample.source, kind: sample.kind, name: sample.name, draftRef: draftRef || DRAFT_REF
  });
}

// restoreOwnerは実Blobを包むため、restore系テストでは実Blobを保存する。
function realBlob(sample) {
  const blob = new Blob([new Uint8Array(16)], { type: sample.type });
  return blob;
}

test('status enum accepts the 6 defined values and rejects unknown values', () => {
  assert.deepEqual(S.STATUSES, ['unsent', 'sending', 'cloud_uploaded', 'lab_receipt_pending', 'lab_received', 'deletable']);
  S.STATUSES.forEach(status => assert.equal(S.isValidStatus(status), true, status));
  ['', 'UNSENT', 'sent', 'done', null, undefined, 1, {}].forEach(status => assert.equal(S.isValidStatus(status), false, String(status)));
  assert.equal(S.INITIAL_STATUS, 'unsent');
  assert.equal(S.STATUS_LABELS.unsent, '未送信');
  assert.equal(Object.isFrozen(S.STATUSES), true);
});

function validMeta(overrides) {
  const id = 'att-123e4567-e89b-42d3-a456-426614174001';
  return Object.assign({
    schemaVersion: 'dwo-media-meta-v1',
    attachmentId: id,
    ownerType: 'draft',
    ownerRef: 'draft:123e4567-e89b-42d3-a456-426614174002',
    status: 'unsent',
    source: 'file-picker',
    kind: 'file',
    name: 'note-sample.pdf',
    mime: 'application/pdf',
    size: 45678,
    createdAt: 1700000000000,
    opfsName: id
  }, overrides);
}

test('metadata strict schema accepts a valid record and every status', () => {
  assert.equal(S.metadataProblem(validMeta()), null);
  S.STATUSES.forEach(status => assert.equal(S.isValidMetadata(validMeta({ status })), true, status));
  assert.equal(S.isValidMetadata(validMeta({ mime: '' })), true);
  assert.equal(S.isValidMetadata(validMeta({ ownerType: 'work-order', ownerRef: WORK_ORDER_REF })), true);
});

test('metadata rejects unknown status, owner, kind, source and mismatched owner form', () => {
  assert.equal(S.isValidMetadata(validMeta({ status: 'shipped' })), false);
  assert.equal(S.isValidMetadata(validMeta({ ownerType: 'clinic' })), false);
  assert.equal(S.isValidMetadata(validMeta({ ownerType: 'work-order' })), false);
  assert.equal(S.isValidMetadata(validMeta({ ownerType: 'draft', ownerRef: WORK_ORDER_REF })), false);
  assert.equal(S.isValidMetadata(validMeta({ ownerRef: 'draft:not-a-uuid' })), false);
  assert.equal(S.isValidMetadata(validMeta({ kind: 'document' })), false);
  assert.equal(S.isValidMetadata(validMeta({ source: 'cloud' })), false);
  assert.equal(S.isValidMetadata(validMeta({ schemaVersion: 'dwo-media-meta-v2' })), false);
  assert.equal(S.isValidMetadata(validMeta({ opfsName: 'att-123e4567-e89b-42d3-a456-426614174999' })), false);
  assert.equal(S.isValidMetadata(validMeta({ size: -1 })), false);
  assert.equal(S.isValidMetadata(validMeta({ size: 1.5 })), false);
  assert.equal(S.isValidMetadata(validMeta({ name: 'a/b.jpg' })), false);
  assert.equal(S.isValidMetadata(validMeta({ name: '' })), false);
  assert.equal(S.isValidMetadata(null), false);
  assert.equal(S.isValidMetadata([]), false);
});

test('metadata rejects Blob / objectUrl / patient / clinic and any unknown property', () => {
  ['blob', 'file', 'objectUrl', 'url', 'data', 'patientName', 'clinicName', 'doctorName', 'workOrderRef', 'extra'].forEach(key => {
    assert.equal(S.isValidMetadata(validMeta({ [key]: 'x' })), false, key);
  });
  assert.equal(S.isValidMetadata(validMeta({ blob: new Blob(['x']) })), false);
  const missing = validMeta();
  delete missing.status;
  assert.equal(S.isValidMetadata(missing), false);
  S.META_KEYS.forEach(key => assert.doesNotMatch(key, /blob|file$|objectUrl|patient|clinic|doctor/i));
});

test('attachment / draft / workOrderRef IDs use safe random formats', () => {
  const ids = new Set();
  for (let i = 0; i < 100; i += 1) {
    const id = S.newAttachmentId(webcrypto);
    assert.match(id, /^att-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    ids.add(id);
  }
  assert.equal(ids.size, 100);
  assert.match(S.newDraftRef(webcrypto), /^draft:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(S.isValidAttachmentId('media-abc-1-deadbeef'), false);
  assert.equal(S.isValidDraftRef('draft:../../x'), false);
  assert.equal(S.isValidWorkOrderRef(WORK_ORDER_REF), true);
  assert.equal(S.isValidWorkOrderRef('dwo:1'), false);
  assert.equal(S.isValidWorkOrderRef('local_123'), false);
});

test('getRandomValues fallback yields UUID v4 and missing randomness is unavailable', () => {
  const fake = { getRandomValues(bytes) { bytes.forEach((_, i) => { bytes[i] = i + 1; }); return bytes; } };
  assert.match(S.newDraftRef(fake), /^draft:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.throws(() => S.newDraftRef({}), { code: 'MEDIA_STORAGE_UNAVAILABLE' });
  assert.throws(() => S.newDraftRef({ randomUUID: () => 'not-a-uuid' }), { code: 'MEDIA_STORAGE_UNAVAILABLE' });
  const src = fs.readFileSync(path.join(root, 'media-storage.js'), 'utf8');
  // IDにMath.randomは使わない。Date.nowはcreatedAtの既定値だけに使う。
  assert.doesNotMatch(src, /Math\.random/);
  assert.equal((src.match(/Date\.now/g) || []).length, 1);
});

test('OPFS path is fixed and never contains file name, patient, clinic or workOrderRef', async () => {
  const env = makeEnv();
  const meta = await addSample(env, SAMPLES.photo);
  const p = S.opfsPathFor(meta.attachmentId);
  assert.equal(p, 'dwo-media-v1/blobs/' + meta.attachmentId);
  assert.equal(meta.opfsName, meta.attachmentId);
  assert.doesNotMatch(p, /photo-sample|jpg|patient|clinic|dwo:|draft/);
  assert.deepEqual(Array.from(env.blobStore.files.keys()), [meta.attachmentId]);
  assert.throws(() => S.opfsPathFor('../photo-sample.jpg'), { code: 'MEDIA_STORAGE_INVALID' });
  assert.throws(() => S.opfsPathFor(WORK_ORDER_REF), { code: 'MEDIA_STORAGE_INVALID' });
});

test('persist requires an explicit draftRef and writes OPFS first, then metadata; metadata holds no Blob', async () => {
  const env = makeEnv();
  const meta = await addSample(env, SAMPLES.movie);
  assert.deepEqual(env.log, ['opfs:put', 'meta:put']);
  assert.equal(meta.status, 'unsent');
  assert.equal(meta.ownerType, 'draft');
  assert.equal(meta.ownerRef, DRAFT_REF);
  assert.equal(meta.kind, 'video');
  assert.equal(meta.mime, 'video/quicktime');
  assert.equal(meta.size, 2345678);
  assert.equal(S.isValidMetadata(meta), true);
  const stored = env.metaStore.records.get(meta.attachmentId);
  assert.deepEqual(Object.keys(stored).sort(), S.META_KEYS.slice().sort());
  assert.equal(JSON.stringify(stored).includes('blob:'), false);

  // draftRefを省略/不正にした場合は、自前でdraftを作らずfail closedする。
  for (const bad of [undefined, null, '', 'clinic-a', WORK_ORDER_REF]) {
    await assert.rejects(
      () => env.persistence.persistAttachment({ blob: fakeBlob(SAMPLES.photo), source: 'file-picker', kind: 'image', name: 'x.jpg', draftRef: bad }),
      { code: 'MEDIA_STORAGE_INVALID' },
      String(bad)
    );
  }
  assert.equal(env.metaStore.records.size, 1);
});

test('OPFS write failure creates no metadata', async () => {
  const env = makeEnv({ blobFail: { put: true } });
  await assert.rejects(() => addSample(env, SAMPLES.photo), { code: 'MEDIA_STORAGE_WRITE_FAILED' });
  assert.equal(env.metaStore.records.size, 0);
  assert.equal(env.blobStore.files.size, 0);
  assert.deepEqual(env.log, ['opfs:put']);
});

test('quota errors map to a safe Japanese message', async () => {
  const quota = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  const env = makeEnv({ blobFail: { put: quota } });
  await assert.rejects(() => addSample(env, SAMPLES.photo), error => {
    assert.equal(error.code, 'MEDIA_STORAGE_QUOTA');
    assert.match(error.userMessage, /空き容量/);
    return true;
  });
  assert.equal(env.metaStore.records.size, 0);
});

test('metadata failure rolls back the OPFS file', async () => {
  const env = makeEnv({ metaFail: { putAttachment: true } });
  await assert.rejects(() => addSample(env, SAMPLES.voice), { code: 'MEDIA_STORAGE_WRITE_FAILED' });
  assert.equal(env.blobStore.files.size, 0);
  assert.equal(env.metaStore.records.size, 0);
});

test('metadata failure with rollback failure still reports failure and creates no metadata', async () => {
  const env = makeEnv({ metaFail: { putAttachment: true }, blobFail: {} });
  const origDelete = env.blobStore.delete;
  env.blobStore.delete = async () => { throw new Error('delete-failed'); };
  await assert.rejects(() => addSample(env, SAMPLES.voice), { code: 'MEDIA_STORAGE_WRITE_FAILED' });
  assert.equal(env.metaStore.records.size, 0);
  env.blobStore.delete = origDelete;
});

test('restore returns only the requested draftRef metadata and rebuilds typed Blobs', async () => {
  const env = makeEnv();
  const a = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.photo), source: 'camera-photo', kind: 'image', name: SAMPLES.photo.name, draftRef: DRAFT_REF });
  const b = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.voice), source: 'recording', kind: 'audio', name: SAMPLES.voice.name, draftRef: DRAFT_REF });
  const restored = await env.persistence.restoreOwner(DRAFT_REF);
  assert.equal(restored.items.length, 2);
  assert.deepEqual(restored.items.map(i => i.meta.attachmentId).sort(), [a.attachmentId, b.attachmentId].sort());
  restored.items.forEach(item => {
    assert.equal(item.blob.type, item.meta.mime);
    assert.equal(item.meta.status, 'unsent');
  });
  // 別ownerは復元されない
  const other = await env.persistence.restoreOwner('draft:123e4567-e89b-42d3-a456-426614174099');
  assert.equal(other.items.length, 0);
  await assert.rejects(() => env.persistence.restoreOwner('clinic-a'), { code: 'MEDIA_STORAGE_INVALID' });
});

test('restore drops metadata whose OPFS file is missing and cleans it up', async () => {
  const env = makeEnv();
  const a = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.photo), source: 'camera-photo', kind: 'image', name: SAMPLES.photo.name, draftRef: DRAFT_REF });
  const b = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.note), source: 'file-picker', kind: 'file', name: SAMPLES.note.name, draftRef: DRAFT_REF });
  env.blobStore.files.delete(a.attachmentId);
  const restored = await env.persistence.restoreOwner(DRAFT_REF);
  assert.deepEqual(restored.items.map(i => i.meta.attachmentId), [b.attachmentId]);
  assert.equal(restored.missing, 1);
  assert.equal(restored.invalid, 0);
  assert.equal(restored.corrupt, 0);
  assert.equal(env.metaStore.records.has(a.attachmentId), false);
  assert.equal(env.metaStore.records.has(b.attachmentId), true);
});

test('restore cleans invalid metadata of the requested owner; valid sibling restores and bad row cannot be committed', async () => {
  const cases = {
    'unknown status': { status: 'archived' },
    'unknown property': { objectUrl: 'blob:sample/1' },
    'unknown owner type': { ownerType: 'clinic' }
  };
  const badId = 'att-123e4567-e89b-42d3-a456-426614174003';
  for (const [label, override] of Object.entries(cases)) {
    const env = makeEnv();
    const good = validMeta({ ownerRef: DRAFT_REF, size: 16 });
    const bad = validMeta(Object.assign({ ownerRef: DRAFT_REF, attachmentId: badId, opfsName: badId }, override));
    [good, bad].forEach(m => {
      env.metaStore.records.set(m.attachmentId, m);
      env.blobStore.files.set(m.opfsName, realBlob(SAMPLES.note));
    });
    const restored = await env.persistence.restoreOwner(DRAFT_REF);
    assert.deepEqual(restored.items.map(i => i.meta.attachmentId), [good.attachmentId], label);
    assert.equal(restored.invalid, 1, label);
    assert.equal(restored.missing, 0, label);
    assert.equal(restored.corrupt, 0, label);
    assert.equal(env.metaStore.records.has(badId), false, label);
    assert.equal(env.blobStore.files.has(badId), false, label);
    const receipt = await env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF);
    assert.equal(receipt.count, 1, label);
  }
});

test('restore cleans invalid metadata even when its attachmentId is not a safe id (no OPFS delete attempted)', async () => {
  const env = makeEnv();
  env.metaStore.records.set('../evil', { attachmentId: '../evil', ownerRef: DRAFT_REF, junk: true });
  const blobDeletes = [];
  const origDelete = env.blobStore.delete;
  env.blobStore.delete = async name => { blobDeletes.push(name); return origDelete(name); };
  const restored = await env.persistence.restoreOwner(DRAFT_REF);
  assert.equal(restored.invalid, 1);
  assert.equal(env.metaStore.records.size, 0);
  assert.deepEqual(blobDeletes, []);
});

test('restore cleans size-mismatch files (metadata first, then file) and they cannot block a later commit', async () => {
  const env = makeEnv();
  const a = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.photo), source: 'camera-photo', kind: 'image', name: SAMPLES.photo.name, draftRef: DRAFT_REF });
  const b = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.note), source: 'file-picker', kind: 'file', name: SAMPLES.note.name, draftRef: DRAFT_REF });
  env.blobStore.files.set(a.attachmentId, new Blob([new Uint8Array(3)]));
  const order = [];
  const origMetaDelete = env.metaStore.deleteAttachment;
  env.metaStore.deleteAttachment = async id => { order.push('meta'); return origMetaDelete(id); };
  const origBlobDelete = env.blobStore.delete;
  env.blobStore.delete = async name => { order.push('opfs'); return origBlobDelete(name); };
  const restored = await env.persistence.restoreOwner(DRAFT_REF);
  assert.deepEqual(restored.items.map(i => i.meta.attachmentId), [b.attachmentId]);
  assert.equal(restored.corrupt, 1);
  assert.deepEqual(order, ['meta', 'opfs']);
  assert.equal(env.metaStore.records.has(a.attachmentId), false);
  assert.equal(env.blobStore.files.has(a.attachmentId), false);
  const receipt = await env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF);
  assert.equal(receipt.count, 1);
});

test('restore fails closed when cleanup cannot delete metadata', async () => {
  const makeCase = async kind => {
    const env = makeEnv();
    const a = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.photo), source: 'camera-photo', kind: 'image', name: SAMPLES.photo.name, draftRef: DRAFT_REF });
    if (kind === 'missing') env.blobStore.files.delete(a.attachmentId);
    if (kind === 'corrupt') env.blobStore.files.set(a.attachmentId, new Blob([new Uint8Array(3)]));
    if (kind === 'invalid') env.metaStore.records.get(a.attachmentId).status = 'archived';
    env.metaStore.failOn.deleteAttachment = true;
    return { env, a };
  };
  for (const kind of ['missing', 'corrupt', 'invalid']) {
    const { env, a } = await makeCase(kind);
    await assert.rejects(() => env.persistence.restoreOwner(DRAFT_REF), { code: 'MEDIA_STORAGE_RESTORE_FAILED' }, kind);
    // metadataを消せなかった場合、OPFSファイルも消さない。
    if (kind !== 'missing') assert.equal(env.blobStore.files.has(a.attachmentId), true, kind);
  }
});

test('commit still rejects and does not rotate when an invalid row survives (strict)', async () => {
  const env = makeEnv();
  const bad = validMeta({ ownerRef: DRAFT_REF, status: 'archived' });
  env.metaStore.records.set(bad.attachmentId, bad);
  await assert.rejects(() => env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF), { code: 'MEDIA_STORAGE_INVALID' });
  assert.equal(env.metaStore.records.get(bad.attachmentId).ownerType, 'draft');
  assert.equal(env.metaStore.records.get(bad.attachmentId).ownerRef, DRAFT_REF);
});

test('restore never commits a missing record and reports the missing count', async () => {
  const env = makeEnv();
  const a = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.photo), source: 'camera-photo', kind: 'image', name: SAMPLES.photo.name, draftRef: DRAFT_REF });
  env.blobStore.files.delete(a.attachmentId);
  const restored = await env.persistence.restoreOwner(DRAFT_REF);
  assert.equal(restored.items.length, 0);
  assert.equal(restored.missing, 1);
  const receipt = await env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF);
  assert.equal(receipt.count, 0);
  assert.equal(env.metaStore.records.has(a.attachmentId), false);
});

test('OPFS orphan without metadata is never restored', async () => {
  const env = makeEnv();
  env.blobStore.files.set('att-123e4567-e89b-42d3-a456-426614174006', realBlob(SAMPLES.photo));
  const restored = await env.persistence.restoreOwner(DRAFT_REF);
  assert.equal(restored.items.length, 0);
  assert.equal(env.blobStore.files.size, 1);
});

test('delete removes metadata first, then the OPFS file best-effort', async () => {
  const env = makeEnv();
  const meta = await addSample(env, SAMPLES.photo);
  const order = [];
  const origMetaDelete = env.metaStore.deleteAttachment;
  env.metaStore.deleteAttachment = async id => { order.push('meta'); return origMetaDelete(id); };
  const origBlobDelete = env.blobStore.delete;
  env.blobStore.delete = async name => { order.push('opfs'); return origBlobDelete(name); };
  const result = await env.persistence.removeAttachment(meta.attachmentId);
  assert.deepEqual(order, ['meta', 'opfs']);
  assert.deepEqual(result, { metadataDeleted: true, fileDeleted: true });
  assert.equal(env.metaStore.records.size, 0);
  assert.equal(env.blobStore.files.size, 0);
});

test('OPFS delete failure leaves an orphan that is not restored', async () => {
  const env = makeEnv();
  const meta = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.photo), source: 'camera-photo', kind: 'image', name: SAMPLES.photo.name, draftRef: DRAFT_REF });
  env.blobStore.failOn.delete = true;
  const result = await env.persistence.removeAttachment(meta.attachmentId);
  assert.deepEqual(result, { metadataDeleted: true, fileDeleted: false });
  assert.equal(env.blobStore.files.size, 1);
  const restored = await env.persistence.restoreOwner(meta.ownerRef);
  assert.equal(restored.items.length, 0);
});

test('metadata delete failure keeps the OPFS file untouched', async () => {
  const env = makeEnv();
  const meta = await addSample(env, SAMPLES.photo);
  env.metaStore.failOn.deleteAttachment = true;
  await assert.rejects(() => env.persistence.removeAttachment(meta.attachmentId), { code: 'MEDIA_STORAGE_DELETE_FAILED' });
  assert.equal(env.blobStore.files.size, 1);
  assert.equal(env.metaStore.records.size, 1);
});

// ---------- removeOwner（明示的な下書き破棄専用） ----------

test('removeOwner deletes metadata first, then OPFS files best-effort, for every attachment of the owner', async () => {
  const env = makeEnv();
  const a = await addSample(env, SAMPLES.photo);
  const b = await addSample(env, SAMPLES.voice);
  const foreign = await addSample(env, SAMPLES.note, 'draft:123e4567-e89b-42d3-a456-426614174077');
  const order = [];
  const origMetaDelete = env.metaStore.deleteAttachment;
  env.metaStore.deleteAttachment = async id => { order.push('meta:' + id); return origMetaDelete(id); };
  const origBlobDelete = env.blobStore.delete;
  env.blobStore.delete = async name => { order.push('opfs:' + name); return origBlobDelete(name); };
  const result = await env.persistence.removeOwner(DRAFT_REF);
  assert.equal(result.removed, 2);
  assert.equal(env.metaStore.records.has(a.attachmentId), false);
  assert.equal(env.metaStore.records.has(b.attachmentId), false);
  assert.equal(env.blobStore.files.has(a.attachmentId), false);
  assert.equal(env.blobStore.files.has(b.attachmentId), false);
  // 別ownerは影響を受けない
  assert.equal(env.metaStore.records.has(foreign.attachmentId), true);
  assert.equal(env.blobStore.files.has(foreign.attachmentId), true);
  // 各attachmentでmetadataがOPFSより先
  assert.deepEqual(order.filter(x => x.includes(a.attachmentId)), ['meta:' + a.attachmentId, 'opfs:' + a.attachmentId]);
});

test('removeOwner fails closed and keeps data when metadata cannot be deleted', async () => {
  const env = makeEnv();
  const a = await addSample(env, SAMPLES.photo);
  env.metaStore.failOn.deleteAttachment = true;
  await assert.rejects(() => env.persistence.removeOwner(DRAFT_REF), { code: 'MEDIA_STORAGE_DELETE_FAILED' });
  assert.equal(env.metaStore.records.has(a.attachmentId), true);
  assert.equal(env.blobStore.files.has(a.attachmentId), true);
});

test('removeOwner tolerates OPFS delete failure (best-effort) but still reports removal', async () => {
  const env = makeEnv();
  const a = await addSample(env, SAMPLES.photo);
  env.blobStore.failOn.delete = true;
  const result = await env.persistence.removeOwner(DRAFT_REF);
  assert.equal(result.removed, 1);
  assert.equal(env.metaStore.records.has(a.attachmentId), false);
  assert.equal(env.blobStore.files.has(a.attachmentId), true);
});

test('removeOwner with zero attachments is a safe no-op', async () => {
  const env = makeEnv();
  const result = await env.persistence.removeOwner(DRAFT_REF);
  assert.deepEqual(result, { removed: 0 });
});

test('removeOwner rejects an invalid owner reference', async () => {
  const env = makeEnv();
  for (const ref of ['', 'clinic-a', null, undefined, 'local_123']) {
    await assert.rejects(() => env.persistence.removeOwner(ref), { code: 'MEDIA_STORAGE_INVALID' }, String(ref));
  }
});

// ---------- commitDraftToWorkOrder（明示的draftRef -> workOrderRef。ローテーションしない） ----------

test('commit rebinds all of the explicit draftRef metadata to workOrderRef without rotating any draft identity', async () => {
  const env = makeEnv();
  const a = await addSample(env, SAMPLES.photo);
  const b = await addSample(env, SAMPLES.voice);
  const filesBefore = Array.from(env.blobStore.files.keys()).sort();
  const receipt = await env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF);
  assert.equal(receipt.count, 2);
  assert.equal(receipt.draftRef, DRAFT_REF);
  assert.equal(receipt.workOrderRef, WORK_ORDER_REF);
  // media-storageは独立したactive draftを生成・保持しない。
  assert.equal(receipt.activeDraft, undefined);
  assert.equal(receipt.previousDraft, undefined);
  assert.equal(env.metaStore.settings.size, 0);
  [a, b].forEach(m => {
    const stored = env.metaStore.records.get(m.attachmentId);
    assert.equal(stored.ownerType, 'work-order');
    assert.equal(stored.ownerRef, WORK_ORDER_REF);
    assert.equal(stored.status, 'unsent');
    assert.equal(S.isValidMetadata(stored), true);
  });
  // OPFSは移動しない
  assert.deepEqual(Array.from(env.blobStore.files.keys()).sort(), filesBefore);
  // 元のdraftRefにはもう添付が無い（work-orderへ移動済み）
  const fresh = await env.persistence.restoreOwner(DRAFT_REF);
  assert.equal(fresh.items.length, 0);
});

test('commit with zero attachments still succeeds for the explicit draftRef and creates no active-draft record', async () => {
  const env = makeEnv();
  const receipt = await env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF);
  assert.equal(receipt.count, 0);
  assert.equal(receipt.draftRef, DRAFT_REF);
  assert.equal(env.metaStore.settings.size, 0);
});

test('commit failure changes neither metadata owner nor type', async () => {
  const env = makeEnv();
  const a = await addSample(env, SAMPLES.photo);
  env.metaStore.failOn.commit = true;
  await assert.rejects(() => env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF), { code: 'MEDIA_STORAGE_COMMIT_FAILED' });
  assert.equal(env.metaStore.records.get(a.attachmentId).ownerType, 'draft');
  assert.equal(env.metaStore.records.get(a.attachmentId).ownerRef, DRAFT_REF);
});

test('commit fails closed when an OPFS file is missing', async () => {
  const env = makeEnv();
  const a = await addSample(env, SAMPLES.photo);
  env.blobStore.files.delete(a.attachmentId);
  await assert.rejects(() => env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF), { code: 'MEDIA_STORAGE_FILE_MISSING' });
  assert.equal(env.metaStore.records.get(a.attachmentId).ownerType, 'draft');
});

async function commitFailClosed(setup, code) {
  const env = makeEnv();
  const sibling = await addSample(env, SAMPLES.photo);
  const target = await addSample(env, SAMPLES.note);
  setup(env, target);
  const filesBefore = Array.from(env.blobStore.files.keys()).sort();
  await assert.rejects(() => env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF), { code });
  assert.equal(env.metaStore.records.get(sibling.attachmentId).ownerType, 'draft');
  assert.equal(env.metaStore.records.get(sibling.attachmentId).ownerRef, DRAFT_REF);
  assert.deepEqual(Array.from(env.blobStore.files.keys()).sort(), filesBefore);
}

test('commit rejects unknown status in the target draft; valid sibling stays draft', async () => {
  await commitFailClosed((env, t) => { env.metaStore.records.get(t.attachmentId).status = 'archived'; }, 'MEDIA_STORAGE_INVALID');
});

test('commit rejects unknown property in the target draft; valid sibling stays draft', async () => {
  await commitFailClosed((env, t) => { env.metaStore.records.get(t.attachmentId).objectUrl = 'blob:sample/1'; }, 'MEDIA_STORAGE_INVALID');
});

test('commit rejects a malformed target-draft row; valid sibling stays draft', async () => {
  await commitFailClosed((env, t) => { env.metaStore.records.set(t.attachmentId, { attachmentId: t.attachmentId, ownerRef: env.metaStore.records.get(t.attachmentId).ownerRef }); }, 'MEDIA_STORAGE_INVALID');
});

test('commit rejects a row whose ownerRef does not match the target draftRef', async () => {
  await commitFailClosed((env, t) => {
    const other = 'draft:123e4567-e89b-42d3-a456-426614174099';
    const listByOwner = env.metaStore.listByOwner;
    env.metaStore.listByOwner = async ref => (await listByOwner(ref)).map(r => (r.attachmentId === t.attachmentId ? Object.assign({}, r, { ownerRef: other }) : r));
  }, 'MEDIA_STORAGE_INVALID');
});

test('commit rejects OPFS size mismatch before binding', async () => {
  await commitFailClosed((env, t) => { env.blobStore.files.set(t.attachmentId, { size: t.size + 1, type: t.mime }); }, 'MEDIA_STORAGE_INVALID');
});

test('commit rejects a missing OPFS file before binding; valid sibling stays draft', async () => {
  await commitFailClosed((env, t) => { env.blobStore.files.delete(t.attachmentId); }, 'MEDIA_STORAGE_FILE_MISSING');
});

test('commit rejects an invalid draftRef or workOrderRef', async () => {
  const env = makeEnv();
  await addSample(env, SAMPLES.photo);
  for (const ref of ['', 'local_123', 'dwo:1', 'draft:123e4567-e89b-42d3-a456-426614174000', null, undefined, 'dwo:123e4567-e89b-12d3-a456-426614174000']) {
    await assert.rejects(() => env.persistence.commitDraftToWorkOrder(DRAFT_REF, ref), { code: 'MEDIA_STORAGE_INVALID' }, 'workOrderRef=' + String(ref));
  }
  for (const ref of ['', 'clinic-a', null, undefined, WORK_ORDER_REF]) {
    await assert.rejects(() => env.persistence.commitDraftToWorkOrder(ref, WORK_ORDER_REF), { code: 'MEDIA_STORAGE_INVALID' }, 'draftRef=' + String(ref));
  }
  assert.equal(S.rebindMetadata(validMeta(), WORK_ORDER_REF).ownerRef, WORK_ORDER_REF);
  assert.throws(() => S.rebindMetadata(validMeta(), 'bad'), { code: 'MEDIA_STORAGE_INVALID' });
});

test('rebind skips invalid or already work-order metadata (fail closed)', () => {
  assert.equal(S.rebindMetadata(validMeta({ status: 'archived' }), WORK_ORDER_REF), null);
  assert.equal(S.rebindMetadata(validMeta({ objectUrl: 'blob:x' }), WORK_ORDER_REF), null);
  assert.equal(S.rebindMetadata(validMeta({ ownerType: 'work-order', ownerRef: WORK_ORDER_REF }), WORK_ORDER_REF), null);
});

test('commit does not pull in metadata owned by other drafts or work orders', async () => {
  const env = makeEnv();
  await addSample(env, SAMPLES.photo);
  const foreign = validMeta({ attachmentId: 'att-123e4567-e89b-42d3-a456-426614174010', opfsName: 'att-123e4567-e89b-42d3-a456-426614174010' });
  env.metaStore.records.set(foreign.attachmentId, foreign);
  env.blobStore.files.set(foreign.opfsName, realBlob(SAMPLES.note));
  const receipt = await env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF);
  assert.equal(receipt.count, 1);
  assert.equal(env.metaStore.records.get(foreign.attachmentId).ownerType, 'draft');
});

// ---------- media-storageは独立したdraft authorityを持たない ----------

test('media-storage no longer generates or rotates an independent active draft', async () => {
  const env = makeEnv();
  assert.equal(typeof env.persistence.getOrCreateActiveDraft, 'undefined');
  const src = fs.readFileSync(path.join(root, 'media-storage.js'), 'utf8');
  assert.doesNotMatch(src, /getOrCreateActiveDraft/);
  // persist/restore/remove/commitの全操作を通じてsettingsストアへ一切書き込まれない。
  const meta = await env.persistence.persistAttachment({ blob: realBlob(SAMPLES.photo), source: 'camera-photo', kind: 'image', name: SAMPLES.photo.name, draftRef: DRAFT_REF });
  await env.persistence.restoreOwner(DRAFT_REF);
  await env.persistence.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF);
  assert.equal(env.metaStore.settings.size, 0);
  assert.equal(meta.ownerRef, DRAFT_REF);
});

test('repeated persistence with the same explicit draftRef reuses that owner without creating a new one', async () => {
  const env = makeEnv();
  const a = await addSample(env, SAMPLES.photo);
  const b = await addSample(env, SAMPLES.note);
  assert.equal(a.ownerRef, DRAFT_REF);
  assert.equal(b.ownerRef, DRAFT_REF);
  // 複数回の永続化を経ても、media-storageは独立したdraft recordを一切作らない。
  assert.equal(env.metaStore.settings.size, 0);
});

test('unavailable randomness makes id generation unavailable (safe side) when attachmentId is not supplied', async () => {
  const blobStore = S.createMemoryBlobStore();
  const metaStore = S.createMemoryMetaStore();
  const persistence = S.createPersistence({ blobStore, metaStore, crypto: {} });
  await assert.rejects(
    () => persistence.persistAttachment({ blob: fakeBlob(SAMPLES.photo), source: 'file-picker', kind: 'image', name: 'photo-sample.jpg', draftRef: DRAFT_REF }),
    { code: 'MEDIA_STORAGE_UNAVAILABLE' }
  );
  assert.equal(blobStore.files.size, 0);
});

test('unsupported environments yield an unavailable persistence with a Japanese message', async () => {
  assert.equal(S.supportsOpfs({}), false);
  assert.equal(S.supportsOpfs({ navigator: { storage: { getDirectory() {} } } }), false);
  const noIdb = S.createBrowserPersistence({ navigator: {} });
  assert.equal(noIdb.available, false);
  const noOpfs = S.createBrowserPersistence({ indexedDB: {}, navigator: {} });
  assert.equal(noOpfs.available, false);
  assert.equal(noOpfs.reason, 'opfs-unsupported');
  await assert.rejects(() => noOpfs.commitDraftToWorkOrder(DRAFT_REF, WORK_ORDER_REF), error => {
    assert.equal(error.code, 'MEDIA_STORAGE_UNAVAILABLE');
    assert.equal(error.userMessage, 'このブラウザでは添付を安全に保存できないため受注へ反映できません');
    return true;
  });
  await assert.rejects(() => noOpfs.persistAttachment({}), { code: 'MEDIA_STORAGE_UNAVAILABLE' });
  await assert.rejects(() => noOpfs.removeOwner(DRAFT_REF), { code: 'MEDIA_STORAGE_UNAVAILABLE' });
  assert.equal(S.createBrowserPersistence({ indexedDB: {}, navigator: { storage: { getDirectory() {} } }, FileSystemFileHandle: { prototype: { createWritable() {} } } }).available, true);
});

test('modules load without DOM, expose globals, and media-storage stays local-only', () => {
  assert.equal(typeof document, 'undefined');
  assert.equal(globalThis.ReferenceMediaStorage, S);
  assert.equal(globalThis.ReferenceMediaManager, M);
  const src = fs.readFileSync(path.join(root, 'media-storage.js'), 'utf8');
  assert.doesNotMatch(src, /localStorage|sessionStorage|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|createObjectURL|collectFormData|getOrCreateActiveDraft/);
  // Outbox integrity uses local SHA-256 only; other WebCrypto operations remain forbidden here.
  assert.doesNotMatch(src, /\bsubtle\.(?!digest\b)/);
  assert.match(src, /scope\.crypto\.subtle\.digest\(\s*'SHA-256'/);
  const ui = fs.readFileSync(path.join(root, 'media.js'), 'utf8');
  assert.doesNotMatch(ui, /indexedDB|getDirectory|FileSystemFileHandle/);
});

test('media store keeps provided id / createdAt for restored items and defaults otherwise', () => {
  const urlApi = { createObjectURL: () => 'blob:sample/1', revokeObjectURL() {} };
  const store = M.createAttachmentStore(urlApi);
  const item = store.add(fakeBlob(SAMPLES.photo), { id: 'att-123e4567-e89b-42d3-a456-426614174020', createdAt: 1700000000000 });
  assert.equal(item.id, 'att-123e4567-e89b-42d3-a456-426614174020');
  assert.equal(item.createdAt, 1700000000000);
  const plain = store.add(fakeBlob(SAMPLES.note));
  assert.match(plain.id, /^media-/);
  assert.equal(typeof M.hasAttachments, 'function');
  assert.deepEqual(Object.keys(item).filter(k => /url/i.test(k)), ['objectUrl']);
});

test('without DOM, the manager commit and discard are no-ops for zero attachments', async () => {
  assert.equal(M.hasAttachments(), false);
  assert.deepEqual(await M.commitCurrentDraft(WORK_ORDER_REF), { committed: 0 });
  assert.deepEqual(await M.discardCurrentDraft(DRAFT_REF), { removed: 0 });
});

test('index.html loads app/draft-persistence.js, then media-storage.js exactly once, then media.js', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const draftAt = html.indexOf('<script src="app/draft-persistence.js"></script>');
  const storageAt = html.indexOf('<script src="media-storage.js"></script>');
  const mediaAt = html.indexOf('<script src="media.js"></script>');
  assert.ok(draftAt > 0 && storageAt > draftAt && mediaAt > storageAt);
  assert.equal(html.split('<script src="media-storage.js"></script>').length, 2);
});

test('app.js current list-reflection submit does not bind media to workOrderRef or call commitCurrentDraft', () => {
  const src = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const submitStart = src.indexOf("document.getElementById('submit-btn').addEventListener");
  const submitFnStart = src.indexOf('function submitOrder()');
  const resetAt = src.indexOf('function resetForm()');
  const submitBlock = src.slice(submitFnStart, resetAt);
  assert.ok(submitStart > 0 && submitFnStart > submitStart && resetAt > submitFnStart);
  assert.doesNotMatch(submitBlock, /ReferenceMediaManager/);
  assert.doesNotMatch(submitBlock, /commitCurrentDraft/);
  assert.doesNotMatch(src, /submitInFlight/);
  assert.match(submitBlock, /state\.orders\.unshift\(data\);[\s\S]*resetForm\(\);/);
});

test('media.js commit fails closed for unpersisted attachments and clears UI only after commit', () => {
  const src = fs.readFileSync(path.join(root, 'media.js'), 'utf8');
  const commitAt = src.indexOf('helpers.commitCurrentDraft = workOrderRef =>');
  const body = src.slice(commitAt, src.indexOf('render();\n    if (persistenceReady)', commitAt));
  assert.match(body, /decideCommit\(/);
  assert.match(body, /requireFormDraftRef\(\)/);
  assert.ok(body.indexOf('commitDraftToWorkOrder') < body.indexOf('store.clear()'));
  // pagehideはURL/録音のみ解放し、永続データは消さない
  const releaseAt = src.indexOf('function releaseAll()');
  const release = src.slice(releaseAt, src.indexOf("global.addEventListener('pagehide'", releaseAt));
  assert.doesNotMatch(release, /removeAttachment|commitDraftToWorkOrder|deleteAttachment|removeOwner/);
});

test('media.js obtains the canonical draftRef from FormDraftManager before persisting or restoring', () => {
  const src = fs.readFileSync(path.join(root, 'media.js'), 'utf8');
  assert.match(src, /global\.FormDraftManager/);
  assert.match(src, /function requireFormDraftRef\(\)/);
  const addAt = src.indexOf('function addAttachment(');
  const add = src.slice(addAt, src.indexOf('function bindFileInput', addAt));
  assert.match(add, /const draftRef = requireFormDraftRef\(\);/);
  assert.match(add, /persistAttachment\(\{[\s\S]*draftRef[\s\S]*\}\)/);
  const restoreAt = src.indexOf('if (persistenceReady) {', src.indexOf('render();\n    if (persistenceReady)'));
  const restoreBlock = src.slice(restoreAt, src.indexOf('.catch(error => {', restoreAt));
  assert.match(restoreBlock, /const draftRef = requireFormDraftRef\(\);/);
  assert.match(restoreBlock, /restoreOwner\(draftRef\)/);
});

test('media.js discardCurrentDraft uses removeOwner and is bound to the explicit draftRef', () => {
  const src = fs.readFileSync(path.join(root, 'media.js'), 'utf8');
  const discardAt = src.indexOf('helpers.discardCurrentDraft = draftRef =>');
  assert.ok(discardAt > 0);
  const body = src.slice(discardAt, src.indexOf('render();\n    if (persistenceReady)', discardAt));
  assert.match(body, /removeOwner\(draftRef\)/);
});

test('decideCommit: unpersisted item fails; no persistence + zero items skips; persistence + zero items commits', () => {
  const ids = new Set(['a']);
  assert.equal(M.decideCommit({ items: [{ id: 'a' }], persistedIds: ids, persistenceReady: true }), 'commit');
  assert.equal(M.decideCommit({ items: [{ id: 'a' }, { id: 'b' }], persistedIds: ids, persistenceReady: true }), 'fail');
  assert.equal(M.decideCommit({ items: [], persistedIds: new Set(), persistenceReady: true }), 'commit');
  assert.equal(M.decideCommit({ items: [], persistedIds: new Set(), persistenceReady: false }), 'skip');
  assert.equal(M.decideCommit({ items: [{ id: 'a' }], persistedIds: ids, persistenceReady: false }), 'fail');
});

test('media.js keeps a failed-persist attachment in memory without marking it persisted', () => {
  const src = fs.readFileSync(path.join(root, 'media.js'), 'utf8');
  const start = src.indexOf('function addAttachment');
  const body = src.slice(start, src.indexOf('function bindFileInput', start));
  const catchBody = body.slice(body.indexOf('} catch (error) {'), body.indexOf('} finally {'));
  assert.match(catchBody, /store\.add\(blob/);
  assert.doesNotMatch(catchBody, /persistedIds\.add/);
  assert.match(src, /commitDraftToWorkOrder/);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(html.includes('この端末内に一時保存されます。外部には送信されません。'));
  assert.ok(!html.includes('画面を閉じると消えます'));
});

test('decideCommit: hidden attachment block fails even with zero visible items', () => {
  [true, false].forEach(ready => {
    assert.equal(M.decideCommit({ items: [], persistedIds: new Set(), persistenceReady: ready, hiddenAttachmentBlock: true }), 'fail');
  });
  assert.equal(M.decideCommit({ items: [{ id: 'a' }], persistedIds: new Set(['a']), persistenceReady: true, hiddenAttachmentBlock: true }), 'fail');
  assert.equal(M.decideCommit({ items: [], persistedIds: new Set(), persistenceReady: true, hiddenAttachmentBlock: false }), 'commit');
});

test('media.js: store.add failure activates the block, keeps persisted data, and never removes it', () => {
  const src = fs.readFileSync(path.join(root, 'media.js'), 'utf8');
  const addAt = src.indexOf('function addAttachment(');
  const add = src.slice(addAt, src.indexOf('function bindFileInput', addAt));
  const noItem = add.slice(add.indexOf('if (!item) {'), add.indexOf('persistedIds.add(item.id)'));
  assert.match(noItem, /materializationFailureCount \+= 1/);
  assert.doesNotMatch(noItem, /removeAttachment/);
  assert.match(add, /if \(!store\.add\([^\n]*\)\) materializationFailureCount \+= 1/);
  const restoreAt = src.indexOf('restored.items.forEach');
  const restore = src.slice(restoreAt, src.indexOf('render();', restoreAt));
  assert.match(restore, /else materializationFailureCount \+= 1/);
  assert.doesNotMatch(restore, /removeAttachment|deleteAttachment/);
  assert.match(src, /hiddenAttachmentBlock: materializationFailureCount > 0/);
});

function makeOutboxTrialDb({ failAdd = false, strictUnavailable = false } = {}) {
  const records = new Map();
  let tail = Promise.resolve();
  const db = { transaction(names, mode, options) {
    assert.deepEqual(names, ['settings']);
    const wait = tail;
    let release;
    tail = new Promise(resolve => { release = resolve; });
    const tx = { durability: strictUnavailable ? 'default' : (options?.durability || 'default'),
      error: null, oncomplete: null, onerror: null, onabort: null };
    let pending = 0, done = false;
    const staged = new Map();
    const abort = error => {
      if (done) return;
      done = true; tx.error = error; tx.onabort?.(); release();
    };
    const request = op => {
      const req = { result: undefined, onsuccess: null };
      pending++;
      wait.then(() => queueMicrotask(() => {
        if (done) return;
        try {
          req.result = op();
          req.onsuccess?.();
          pending--;
          if (pending === 0) queueMicrotask(() => {
            if (done || pending) return;
            for (const [k,v] of staged) records.set(k, structuredClone(v));
            done = true; tx.oncomplete?.(); release();
          });
        } catch (e) { abort(e); }
      }));
      return req;
    };
    tx.abort = () => abort(new Error('AbortError'));
    tx.objectStore = name => {
      assert.equal(name, 'settings');
      return {
        get(key) { return request(() => structuredClone(records.get(key))); },
        getAllKeys(range, count) {
          assert.equal(mode, 'readonly');
          return request(() => [...records.keys()].filter(k => typeof k === 'string' &&
            k >= range.lower && k <= range.upper).sort().slice(0, count));
        },
        add(record) {
          assert.equal(mode, 'readwrite');
          return request(() => {
            if (failAdd) throw Object.assign(new Error('quota'), {name:'QuotaExceededError'});
            if (records.has(record.key) || staged.has(record.key)) throw Error('ConstraintError');
            staged.set(record.key,structuredClone(record)); return record.key;
          });
        },
        put(record) {
          assert.equal(mode, 'readwrite');
          return request(() => { staged.set(record.key,structuredClone(record)); return record.key; });
        }
      };
    };
    return tx;
  }};
  return { records, indexedDB:{open() {
    const req={result:db}; queueMicrotask(()=>req.onsuccess?.()); return req;
  }}};
}
async function outboxTrialFixture() {
  const T=require('../media-transfer-package.js'), C=require('../media-transfer-crypto.js'),
    R=require('../media-relay.js'), B=require('../media-receiver-bootstrap.js');
  const opts={crypto:webcrypto,transferApi:T};
  const sender=await C.generateSenderIdentity(opts);
  const recipient=await C.generateRecipientIdentity('synthetic-outbox-trial-passphrase',opts);
  const pkg=await T.buildPackage(WORK_ORDER_REF,{workOrderRef:WORK_ORDER_REF,patientName:'SYNTHETIC-OUTBOX'},[],
    {...opts,issuedB5Pdf:new Blob(['%PDF-1.7\nsynthetic'],{type:'application/pdf'})});
  const envelope=await C.encryptPackage(pkg,sender,recipient,opts);
  const body=await R.buildDriveRelayBody(envelope,sender,recipient,{...opts,bootstrapApi:B});
  return {R,C,sender,recipient,body,binding:'b'.repeat(64)};
}
test('Drive-outbox-trial exact ciphertext survives new adapter, concurrent claims conflict, no plaintext or credentials', async()=>{
  const f=await outboxTrialFixture(), db=makeOutboxTrialDb();
  const env={indexedDB:db.indexedDB,crypto:webcrypto,MediaRelayTransport:f.R};
  const a=S.createDriveOutboxTrial(env), b=S.createDriveOutboxTrial(env);
  const args=[WORK_ORDER_REF,f.binding,f.recipient.recipientKeyId,f.body];
  const results=await Promise.allSettled([a.claim(...args),b.claim(...args)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.find(x=>x.status==='rejected').reason.code,'DRIVE_OUTBOX_EXISTS');
  assert.equal(db.records.size,1);
  assert.deepEqual(await S.createDriveOutboxTrial(env).resume(...args.slice(0,3)),f.body);
  const [key,record]=[...db.records][0];
  assert.ok(key.startsWith('dwo-drive-outbox-trial-v1:dwo:'));
  assert.deepEqual(Object.keys(record).sort(),['bindingSha256','key','planSha256','recordSha256','version','wire','wireSha256']);
  assert.equal(JSON.stringify(record).includes('SYNTHETIC-OUTBOX'),false);
  assert.equal(Object.hasOwn(JSON.parse(record.wire),'bearer'),false);
  await assert.rejects(()=>a.resume(WORK_ORDER_REF,'c'.repeat(64),f.recipient.recipientKeyId),{code:'DRIVE_OUTBOX_BINDING_CONFLICT'});
});
test('Drive-outbox-trial malformed records and altered ciphertext reject without overwriting',async()=>{
  const f=await outboxTrialFixture(), db=makeOutboxTrialDb();
  const out=S.createDriveOutboxTrial({indexedDB:db.indexedDB,crypto:webcrypto,MediaRelayTransport:f.R});
  const args=[WORK_ORDER_REF,f.binding,f.recipient.recipientKeyId,f.body];
  await assert.rejects(()=>out.claim(...args.slice(0,3),{...f.body,bearer:'synthetic-secret'}),{code:'RELAY_DRIVE_BODY_INVALID'});
  const broken=structuredClone(f.body);
  broken.objects[0].bytes=(broken.objects[0].bytes[0]==='A'?'B':'A')+broken.objects[0].bytes.slice(1);
  await assert.rejects(()=>out.claim(...args.slice(0,3),broken),{code:'RELAY_DRIVE_BODY_INVALID'});
  assert.equal(db.records.size,0);
  await out.claim(...args);
  const [key,record]=[...db.records][0];
  db.records.set(key,{...record,wireSha256:'0'.repeat(64)});
  const before=structuredClone(db.records.get(key));
  await assert.rejects(()=>out.resume(...args.slice(0,3)),{code:'DRIVE_OUTBOX_CORRUPT'});
  await assert.rejects(()=>out.claim(...args),{code:'DRIVE_OUTBOX_CORRUPT'});
  assert.deepEqual(db.records.get(key),before);
});
test('Drive-outbox-trial abort, unavailable strict hint and missing resume never create a record',async()=>{
  const f=await outboxTrialFixture(), args=[WORK_ORDER_REF,f.binding,f.recipient.recipientKeyId,f.body];
  for(const config of [{failAdd:true},{strictUnavailable:true},{}]){
    const db=makeOutboxTrialDb(config),out=S.createDriveOutboxTrial({indexedDB:db.indexedDB,crypto:webcrypto,MediaRelayTransport:f.R});
    await assert.rejects(()=>out.resume(...args.slice(0,3)),{code:'DRIVE_OUTBOX_MISSING'});
    if(config.failAdd) await assert.rejects(()=>out.claim(...args),{name:'QuotaExceededError'});
    if(config.strictUnavailable) await assert.rejects(()=>out.claim(...args),{code:'DRIVE_OUTBOX_STRICT_UNAVAILABLE'});
    assert.equal(db.records.size,0);
  }
});

test('Signed recovery trial atomic claim and fresh adapter use current independent pairing, return opaque only',async()=>{
  const f=await outboxTrialFixture(), db=makeOutboxTrialDb();
  const env={indexedDB:db.indexedDB,crypto:webcrypto,MediaRelayTransport:f.R,MediaTransferCrypto:f.C};
  const pairing={sender:{clinicDeviceId:f.sender.clinicDeviceId,signingKeyId:f.sender.signingKeyId,publicJwk:f.sender.publicJwk},
    recipient:{recipientKeyId:f.recipient.recipientKeyId,publicJwk:f.recipient.publicJwk}};
  const a=S.createDriveOutboxTrial(env), b=S.createDriveOutboxTrial(env);
  const args=[WORK_ORDER_REF,f.binding,f.sender,f.recipient,f.body];
  const claims=await Promise.allSettled([a.claimSignedRecovery(...args),b.claimSignedRecovery(...args)]);
  assert.equal(claims.filter(v=>v.status==='fulfilled').length,1);
  assert.equal(claims.find(v=>v.status==='rejected').reason.code,'DRIVE_OUTBOX_EXISTS');
  assert.equal(db.records.size,1);
  const expected=claims.find(v=>v.status==='fulfilled').value;
  assert.deepEqual(Object.keys(expected).sort(),['jobId','status','wireSha256']);
  assert.equal(expected.status,'RECOVERY_PENDING_ONLY');assert.equal(expected.jobId,f.body.jobId);
  const fresh=S.createDriveOutboxTrial(env);
  assert.deepEqual(await fresh.inspectSignedRecovery(WORK_ORDER_REF,pairing),expected);
  const [key,record]=[...db.records][0];
  assert.equal(JSON.stringify(record).includes('SYNTHETIC-OUTBOX'),false);
  assert.equal(Object.hasOwn(record,'publicJwk'),false);
  await assert.rejects(()=>fresh.resume(WORK_ORDER_REF,f.binding,f.recipient.recipientKeyId),{code:'DRIVE_OUTBOX_CORRUPT'});
  for(const field of ['bindingSha256','wireSha256','signature','wire']){
    const value=record[field],changed=(value[0]==='A'?'B':'A')+value.slice(1);
    db.records.set(key,{...record,[field]:changed});
    await assert.rejects(()=>fresh.inspectSignedRecovery(WORK_ORDER_REF,pairing),{code:'DRIVE_OUTBOX_SIGNED_RECOVERY_INVALID'});
    assert.deepEqual(db.records.get(key),{...record,[field]:changed});
  }
  db.records.set(key,record);
  const alternate=await f.C.generateSenderIdentity({crypto:webcrypto});
  await assert.rejects(()=>fresh.inspectSignedRecovery(WORK_ORDER_REF,{...pairing,sender:alternate}),{code:'DRIVE_OUTBOX_SIGNED_RECOVERY_INVALID'});
  const otherRecipient=await f.C.generateRecipientIdentity('synthetic-rotation',{crypto:webcrypto});
  await assert.rejects(()=>fresh.inspectSignedRecovery(WORK_ORDER_REF,{...pairing,recipient:otherRecipient}),{code:'DRIVE_OUTBOX_SIGNED_RECOVERY_INVALID'});
  assert.deepEqual(db.records.get(key),record);
});

test('Signed recovery trial rejects missing and unsigned records, abort does not save either part',async()=>{
  const f=await outboxTrialFixture();
  const pairing={sender:{clinicDeviceId:f.sender.clinicDeviceId,signingKeyId:f.sender.signingKeyId,publicJwk:f.sender.publicJwk},
    recipient:{recipientKeyId:f.recipient.recipientKeyId,publicJwk:f.recipient.publicJwk}};
  for(const config of [{failAdd:true},{strictUnavailable:true},{}]){
    const db=makeOutboxTrialDb(config), out=S.createDriveOutboxTrial({indexedDB:db.indexedDB,crypto:webcrypto,MediaRelayTransport:f.R,MediaTransferCrypto:f.C});
    await assert.rejects(()=>out.inspectSignedRecovery(WORK_ORDER_REF,pairing),{code:'DRIVE_OUTBOX_MISSING'});
    const args=[WORK_ORDER_REF,f.binding,f.sender,f.recipient,f.body];
    if(config.failAdd) await assert.rejects(()=>out.claimSignedRecovery(...args),{name:'QuotaExceededError'});
    else if(config.strictUnavailable) await assert.rejects(()=>out.claimSignedRecovery(...args),{code:'DRIVE_OUTBOX_STRICT_UNAVAILABLE'});
    else {
      await out.claim(WORK_ORDER_REF,f.binding,f.recipient.recipientKeyId,f.body);
      const [key,record]=[...db.records][0];
      await assert.rejects(()=>out.inspectSignedRecovery(WORK_ORDER_REF,pairing),{code:'DRIVE_OUTBOX_SIGNED_RECOVERY_INVALID'});
      await assert.rejects(()=>out.claimSignedRecovery(...args),{code:'DRIVE_OUTBOX_EXISTS'});
      assert.deepEqual(db.records.get(key),record);
      assert.deepEqual(await out.resume(WORK_ORDER_REF,f.binding,f.recipient.recipientKeyId),f.body);
      continue;
    }
    assert.equal(db.records.size,0);
  }
});

test('Pending discovery trial enumerates only bounded verified signed entries without a remembered ref or mutation',async()=>{
  const f=await outboxTrialFixture(), db=makeOutboxTrialDb();
  const env={indexedDB:db.indexedDB,IDBKeyRange:{bound:(lower,upper)=>({lower,upper})},
    crypto:webcrypto,MediaRelayTransport:f.R,MediaTransferCrypto:f.C};
  const pairing={sender:{clinicDeviceId:f.sender.clinicDeviceId,signingKeyId:f.sender.signingKeyId,publicJwk:f.sender.publicJwk},
    recipient:{recipientKeyId:f.recipient.recipientKeyId,publicJwk:f.recipient.publicJwk}};
  const prefix='dwo-drive-outbox-trial-v1:';
  const out=S.createDriveOutboxTrial(env);
  db.records.set('unrelated-settings',{private:'SYNTHETIC-UNRELATED'});
  assert.deepEqual(await out.listSignedRecovery(pairing),{status:'RECOVERY_PENDING_LIST',entries:[],unverifiedCount:0});
  const proof=await out.claimSignedRecovery(WORK_ORDER_REF,f.binding,f.sender,f.recipient,f.body);
  const fresh=S.createDriveOutboxTrial(env);
  const expected={workOrderRef:WORK_ORDER_REF,...proof};
  const snapshot=structuredClone(db.records);
  assert.deepEqual(await fresh.listSignedRecovery(pairing),{status:'RECOVERY_PENDING_LIST',entries:[expected],unverifiedCount:0});
  assert.deepEqual(db.records,snapshot);
  assert.deepEqual(Object.keys(expected).sort(),['jobId','status','wireSha256','workOrderRef']);
  const badRef='dwo:223e4567-e89b-42d3-a456-426614174099';
  db.records.set(prefix+badRef,{key:prefix+badRef,version:'dwo-drive-outbox-trial-v1'});
  db.records.set(prefix+'invalid-key',{key:prefix+'invalid-key'});
  const mixed=structuredClone(db.records);
  assert.deepEqual(await fresh.listSignedRecovery(pairing),{status:'RECOVERY_LIST_INCOMPLETE',entries:[expected],unverifiedCount:2});
  const alternate=await f.C.generateSenderIdentity({crypto:webcrypto});
  assert.deepEqual(await fresh.listSignedRecovery({...pairing,sender:alternate}),
    {status:'RECOVERY_LIST_INCOMPLETE',entries:[],unverifiedCount:3});
  assert.deepEqual(db.records,mixed);
  for(let i=0;i<32;i++)db.records.set(prefix+'overflow-'+String(i).padStart(2,'0'),{});
  const overflow=structuredClone(db.records);
  await assert.rejects(()=>fresh.listSignedRecovery(pairing),{code:'DRIVE_OUTBOX_LIST_LIMIT'});
  assert.deepEqual(db.records,overflow);
  await assert.rejects(()=>S.createDriveOutboxTrial({...env,IDBKeyRange:undefined}).listSignedRecovery(pairing),
    {code:'DRIVE_OUTBOX_LIST_UNAVAILABLE'});
});

test('Unsent signed inventory returns exact ciphertext, honours the open order binding and drops accepted refs',async()=>{
  const f=await outboxTrialFixture(), db=makeOutboxTrialDb();
  const env={indexedDB:db.indexedDB,IDBKeyRange:{bound:(lower,upper)=>({lower,upper})},
    crypto:webcrypto,MediaRelayTransport:f.R,MediaTransferCrypto:f.C};
  const pairing={sender:{clinicDeviceId:f.sender.clinicDeviceId,signingKeyId:f.sender.signingKeyId,publicJwk:f.sender.publicJwk},
    recipient:{recipientKeyId:f.recipient.recipientKeyId,publicJwk:f.recipient.publicJwk}};
  const out=S.createDriveOutboxTrial(env), prefix='dwo-drive-outbox-trial-v1:';
  await assert.rejects(()=>out.resumeSignedRecovery(WORK_ORDER_REF,pairing,null),{code:'DRIVE_OUTBOX_MISSING'});
  const proof=await out.claimSignedRecovery(WORK_ORDER_REF,f.binding,f.sender,f.recipient,f.body);
  const record=structuredClone(db.records.get(prefix+WORK_ORDER_REF));
  assert.deepEqual(await out.resumeSignedRecovery(WORK_ORDER_REF,pairing,null),f.body);
  assert.deepEqual(await out.resumeSignedRecovery(WORK_ORDER_REF,pairing,f.binding),f.body);
  await assert.rejects(()=>out.resumeSignedRecovery(WORK_ORDER_REF,pairing,'c'.repeat(64)),{code:'DRIVE_OUTBOX_BINDING_CONFLICT'});
  await assert.rejects(()=>out.resumeSignedRecovery(WORK_ORDER_REF,pairing,undefined),{code:'DRIVE_OUTBOX_BINDING_INVALID'});
  const alternate=await f.C.generateSenderIdentity({crypto:webcrypto});
  await assert.rejects(()=>out.resumeSignedRecovery(WORK_ORDER_REF,{...pairing,sender:alternate},null),{code:'DRIVE_OUTBOX_SIGNED_RECOVERY_INVALID'});

  const listed={entries:[{workOrderRef:WORK_ORDER_REF,jobId:proof.jobId}],unverifiedCount:0,remainingCount:0};
  assert.deepEqual(await out.listUnsentSigned(pairing),listed);
  // More sent orders than one read may verify must not hide the unsent one.
  const refAt=i=>'dwo:00000000-0000-4000-8000-'+String(i).padStart(12,'0');
  for(let i=0;i<40;i++){
    db.records.set(prefix+refAt(i),{key:prefix+refAt(i),wire:JSON.stringify({jobId:'job_'+'a'.repeat(64)})});
    await out.markRelayAccepted(refAt(i),'job_'+'a'.repeat(64));
  }
  assert.deepEqual(await out.listUnsentSigned(pairing),listed);
  await out.markRelayAccepted(WORK_ORDER_REF,proof.jobId);
  await out.markRelayAccepted(WORK_ORDER_REF,proof.jobId);
  await assert.rejects(()=>out.markRelayAccepted(WORK_ORDER_REF,'job_'+'0'.repeat(64)),{code:'DRIVE_OUTBOX_CORRUPT'});
  assert.deepEqual(await out.listUnsentSigned(pairing),{entries:[],unverifiedCount:0,remainingCount:0});
  assert.deepEqual(db.records.get(prefix+WORK_ORDER_REF),record,'an accepted ciphertext is kept unchanged');
  for(let i=100;i<140;i++)db.records.set(prefix+refAt(i),{key:prefix+refAt(i)});
  assert.deepEqual(await out.listUnsentSigned(pairing),{entries:[],unverifiedCount:40,remainingCount:0});
});

test('audit 3: an accepted note hides an order only when it names the stored ciphertext job',async()=>{
  const f=await outboxTrialFixture(), db=makeOutboxTrialDb();
  const env={indexedDB:db.indexedDB,IDBKeyRange:{bound:(lower,upper)=>({lower,upper})},
    crypto:webcrypto,MediaRelayTransport:f.R,MediaTransferCrypto:f.C};
  const pairing={sender:{clinicDeviceId:f.sender.clinicDeviceId,signingKeyId:f.sender.signingKeyId,publicJwk:f.sender.publicJwk},
    recipient:{recipientKeyId:f.recipient.recipientKeyId,publicJwk:f.recipient.publicJwk}};
  const out=S.createDriveOutboxTrial(env), note='dwo-drive-relay-accepted-v1:'+WORK_ORDER_REF;
  const proof=await out.claimSignedRecovery(WORK_ORDER_REF,f.binding,f.sender,f.recipient,f.body);
  const listed={entries:[{workOrderRef:WORK_ORDER_REF,jobId:proof.jobId}],unverifiedCount:0,remainingCount:0};
  for(const bad of [{jobId:'job_'+'0'.repeat(64)},{jobId:undefined},{version:'other'}]){
    db.records.set(note,{key:note,version:'dwo-drive-relay-accepted-v1',jobId:proof.jobId,...bad});
    assert.deepEqual(await out.listUnsentSigned(pairing),listed);
  }
  db.records.delete(note);
  await out.markRelayAccepted(WORK_ORDER_REF,proof.jobId);
  assert.deepEqual(await out.listUnsentSigned(pairing),{entries:[],unverifiedCount:0,remainingCount:0});
  // A damaged ciphertext can no longer be matched, so it is reported and not hidden.
  const key='dwo-drive-outbox-trial-v1:'+WORK_ORDER_REF;
  db.records.set(key,{...db.records.get(key),wire:'{'});
  assert.deepEqual(await out.listUnsentSigned(pairing),{entries:[],unverifiedCount:1,remainingCount:0});
});

test('audit 4: the list shows 32 sendable orders and counts the rest, wherever unreadable records sort',async()=>{
  const f=await outboxTrialFixture(), db=makeOutboxTrialDb(), T=require('../media-transfer-package.js'), B=require('../media-receiver-bootstrap.js');
  const opts={crypto:webcrypto,transferApi:T};
  const out=S.createDriveOutboxTrial({indexedDB:db.indexedDB,IDBKeyRange:{bound:(lower,upper)=>({lower,upper})},
    crypto:webcrypto,MediaRelayTransport:f.R,MediaTransferCrypto:f.C});
  const pairing={sender:{clinicDeviceId:f.sender.clinicDeviceId,signingKeyId:f.sender.signingKeyId,publicJwk:f.sender.publicJwk},
    recipient:{recipientKeyId:f.recipient.recipientKeyId,publicJwk:f.recipient.publicJwk}};
  const refAt=(group,i)=>'dwo:0000000'+group+'-0000-4000-8000-'+String(i).padStart(12,'0');
  for(let i=0;i<34;i++){
    const ref=refAt(1,i);
    const pkg=await T.buildPackage(ref,{workOrderRef:ref},[],{...opts,issuedB5Pdf:new Blob(['%PDF-1.7\nsynthetic'],{type:'application/pdf'})});
    const body=await f.R.buildDriveRelayBody(await f.C.encryptPackage(pkg,f.sender,f.recipient,opts),f.sender,f.recipient,{...opts,bootstrapApi:B});
    await out.claimSignedRecovery(ref,f.binding,f.sender,f.recipient,body);
  }
  for(let i=0;i<40;i++){const key='dwo-drive-outbox-trial-v1:'+refAt(0,i);db.records.set(key,{key});}
  const list=await out.listUnsentSigned(pairing);
  assert.deepEqual(list.entries.map(entry=>entry.workOrderRef),Array.from({length:32},(_,i)=>refAt(1,i)));
  assert.equal(list.unverifiedCount,40);
  assert.equal(list.remainingCount,2);
});

test('audit 7: a wrong accepted note is replaced only by the job of the stored ciphertext',async()=>{
  const f=await outboxTrialFixture(), db=makeOutboxTrialDb();
  const env={indexedDB:db.indexedDB,IDBKeyRange:{bound:(lower,upper)=>({lower,upper})},
    crypto:webcrypto,MediaRelayTransport:f.R,MediaTransferCrypto:f.C};
  const pairing={sender:{clinicDeviceId:f.sender.clinicDeviceId,signingKeyId:f.sender.signingKeyId,publicJwk:f.sender.publicJwk},
    recipient:{recipientKeyId:f.recipient.recipientKeyId,publicJwk:f.recipient.publicJwk}};
  const out=S.createDriveOutboxTrial(env), version='dwo-drive-relay-accepted-v1', note=version+':'+WORK_ORDER_REF;
  const outboxKey='dwo-drive-outbox-trial-v1:'+WORK_ORDER_REF, other='job_'+'0'.repeat(64);
  const proof=await out.claimSignedRecovery(WORK_ORDER_REF,f.binding,f.sender,f.recipient,f.body);
  const ciphertext=structuredClone(db.records.get(outboxKey)), good={key:note,version,jobId:proof.jobId};
  for(const bad of [{jobId:other},{jobId:undefined},{version:'other'}]){
    db.records.set(note,{...good,...bad});
    await out.markRelayAccepted(WORK_ORDER_REF,proof.jobId);
    assert.deepEqual(db.records.get(note),good);
    assert.deepEqual(await out.listUnsentSigned(pairing),{entries:[],unverifiedCount:0,remainingCount:0});
  }
  // A job that is not the stored one can never replace a note, right or wrong.
  await assert.rejects(()=>out.markRelayAccepted(WORK_ORDER_REF,other),{code:'DRIVE_OUTBOX_CORRUPT'});
  assert.deepEqual(db.records.get(note),good);
  const third={...good,jobId:'job_'+'1'.repeat(64)};
  db.records.set(note,third);
  await assert.rejects(()=>out.markRelayAccepted(WORK_ORDER_REF,other),{code:'DRIVE_OUTBOX_CORRUPT'});
  assert.deepEqual(db.records.get(note),third);
  assert.deepEqual(db.records.get(outboxKey),ciphertext,'the ciphertext is never touched');
  // Without a readable ciphertext nothing vouches for the job, so the note stays.
  for(const damaged of [undefined,{...ciphertext,wire:'{'}]){
    if(damaged) db.records.set(outboxKey,damaged); else db.records.delete(outboxKey);
    await assert.rejects(()=>out.markRelayAccepted(WORK_ORDER_REF,proof.jobId),{code:'DRIVE_OUTBOX_CORRUPT'});
    assert.deepEqual(db.records.get(note),third);
  }
});
