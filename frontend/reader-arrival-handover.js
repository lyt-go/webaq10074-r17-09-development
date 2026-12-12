import { downloadJSON } from './json-download.js';
import { publicAlias } from './route-commitment.js';
import { siteNotice } from './site-notice-store.js';
import { measureReaderFirstScreen, FIRST_SCREEN_BUDGET_BYTES } from './reader-first-screen.js';
import { checkedInvitation } from './reader-arrival-store.js';

const INVITATION_PREFIX = 'release-verify-desk:reader-arrival:';
const ORDERS = 'release-verify-desk:reader-arrival-transfer-orders';
const ACCEPTANCES = 'release-verify-desk:reader-arrival-acceptances';
const RELEASES = 'release-verify-desk:reader-arrival-releases';
const COMPLETIONS = 'release-verify-desk:reader-arrival-completions';

const RECEIPT_TYPE = 'site-reader-arrival-receipt';
const ORDER_TYPE = 'site-reader-arrival-transfer-order';
const ACCEPTANCE_TYPE = 'site-reader-arrival-acceptance';
const RELEASE_TYPE = 'site-reader-arrival-release';
const COMPLETION_TYPE = 'site-reader-arrival-completion';

const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const BUILD = /^[a-f0-9]{64}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\da-z.-]+)?$/i;

function readStore(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function writeStore(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function stationName(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 80 && value.trim() === value;
}

function isoTime(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function withLock(invitationId, action) {
  const key = INVITATION_PREFIX + invitationId;
  return navigator.locks ? navigator.locks.request(key, action) : action();
}

function sameReleaseIdentity(first, second) {
  return Boolean(first && second && first.version === second.version &&
    first.buildId === second.buildId && first.publishedAt === second.publishedAt);
}

export function invitationRecord(invitationId) {
  if (!ID.test(invitationId ?? '')) return undefined;
  const record = readStore(INVITATION_PREFIX + invitationId);
  return record.id === invitationId ? record : undefined;
}

export function transferOrderFor(invitationId) {
  const record = readStore(ORDERS)[invitationId];
  return record?.invitationId === invitationId ? record : undefined;
}

export function acceptanceFor(invitationId) {
  const record = readStore(ACCEPTANCES)[invitationId];
  return record?.invitationId === invitationId ? record : undefined;
}

export function releaseFor(invitationId) {
  const record = readStore(RELEASES)[invitationId];
  return record?.invitationId === invitationId ? record : undefined;
}

export function completionFor(invitationId) {
  const record = readStore(COMPLETIONS)[invitationId];
  return record?.invitationId === invitationId ? record : undefined;
}

function checkedOrder(value) {
  if (value?.type !== ORDER_TYPE || value.formatVersion !== 1 || !ID.test(value.id ?? '') ||
      !ID.test(value.invitationId ?? '') || !ID.test(value.requestId ?? '') ||
      !stationName(value.source) || !stationName(value.destination) || value.source === value.destination ||
      !publicAlias(value.path) || (value.originalPath !== undefined && !publicAlias(value.originalPath)) ||
      !VERSION.test(value.version ?? '') || !BUILD.test(value.buildId ?? '') ||
      !isoTime(value.publishedAt) || !isoTime(value.issuedAt)) {
    throw new Error('到访改派单缺少原邀请号、承办站或核验地址。');
  }
  return { ...value, originalPath: value.originalPath ?? value.path,
    directions: typeof value.directions === 'string' ? value.directions : '' };
}

// 新办邀请前实测本站实际读者地址的整次首屏脚本正文；超过 10000 字节不出邀请。
export async function createInvitation(site, directions = '') {
  const shift = siteNotice(site);
  if (!shift?.readerRoute) throw new Error('请先按站点申请领取并启用正式读者指引。');
  if (!publicAlias(shift.readerRoute.path)) throw new Error('本站没有正式的读者地址。');
  const firstScreen = await measureReaderFirstScreen(shift.readerRoute.path, shift.version);
  if (firstScreen.bytes > FIRST_SCREEN_BUDGET_BYTES) {
    throw new Error(`本站读者地址首屏脚本正文合计 ${firstScreen.bytes} 字节，` +
      `超过 ${FIRST_SCREEN_BUDGET_BYTES} 字节，不能登记新邀请。`);
  }
  const invitation = checkedInvitation({ ...shift, ...shift.readerRoute, id: crypto.randomUUID() });
  const record = { ...invitation, directions, issuedAt: new Date().toISOString(),
    activatedAt: shift.activatedAt, firstScreen };
  writeStore(INVITATION_PREFIX + invitation.id, record);
  const url = new URL(invitation.path, location.origin);
  url.searchParams.set('version', invitation.version);
  url.hash = new URLSearchParams({ ...invitation, directions }).toString();
  return { record, url };
}

// 原站柜台按原邀请号发起改派，只登记承办意向；核销资格仍留在原站，直到正式让出。
export function createArrivalTransfer(site, invitationId, destination) {
  const id = invitationId.trim().toLowerCase();
  if (!stationName(destination)) throw new Error('请输入接手站点。');
  if (destination === site) throw new Error('接手站点应与本站不同。');
  return withLock(id, () => {
    const original = invitationRecord(id);
    if (!original || original.site !== site) throw new Error('本站没有这份邀请。');
    if (original.redeemedAt || completionFor(id)) throw new Error('这张邀请已经办结，不能改派。');
    const release = releaseFor(id);
    if (release) throw new Error(`这张邀请已经正式让给${release.destination}。`);
    const previous = transferOrderFor(id);
    if (previous) {
      if (previous.destination === destination) return previous;
      throw new Error(`这张邀请已经准备改派给${previous.destination}。`);
    }
    const order = {
      type: ORDER_TYPE, formatVersion: 1, id: crypto.randomUUID(),
      invitationId: original.id, requestId: original.requestId,
      source: site, destination, path: original.path, originalPath: original.path,
      version: original.version, buildId: original.buildId, publishedAt: original.publishedAt,
      directions: original.directions ?? '', issuedAt: new Date().toISOString(),
    };
    writeStore(ORDERS, { ...readStore(ORDERS), [id]: order });
    return order;
  });
}

export function readArrivalTransfer(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('请选择原站柜台发出的到访改派单。');
  }
  return checkedOrder(value);
}

export function downloadArrivalTransferOrder(order) {
  downloadJSON(order, `arrival-transfer-${order.invitationId}.json`);
}

// 接手站按原邀请号查明原承办站，核验自己实际使用的读者地址与整次首屏流量。
export async function acceptArrivalTransfer(site, order) {
  if (!order) throw new Error('请先读取原站柜台发出的到访改派单。');
  if (order.destination !== site) throw new Error('这份改派单指定的接手站不是本站。');
  const shift = siteNotice(site);
  const verifiedPath = shift?.readerRoute?.path;
  if (!verifiedPath) throw new Error('请先在本站按申请领取并启用正式读者指引。');
  if (!sameReleaseIdentity(shift, order)) throw new Error('本站现行指引与原邀请不是同一次正式发布。');
  if (!publicAlias(verifiedPath)) throw new Error('本站没有可核验的正式读者地址。');
  const measurement = await measureReaderFirstScreen(verifiedPath, order.version);
  if (measurement.bytes > FIRST_SCREEN_BUDGET_BYTES) {
    throw new Error(`本站读者地址首屏脚本正文合计 ${measurement.bytes} 字节，` +
      `超过 ${FIRST_SCREEN_BUDGET_BYTES} 字节，不能接手这张邀请。`);
  }
  return withLock(order.invitationId, () => {
    const completion = completionFor(order.invitationId);
    if (completion) throw new Error(`这张邀请已由${completion.site}实际核销，不能再接手。`);
    const previous = acceptanceFor(order.invitationId);
    if (previous) {
      if (previous.transferId === order.id && previous.site === site) return previous;
      throw new Error('这张邀请已有其他接手记录。');
    }
    const existing = transferOrderFor(order.invitationId);
    if (existing && existing.id !== order.id) throw new Error('这份改派单不是本站已受理的原单。');
    const release = releaseFor(order.invitationId);
    if (release && release.transferId !== order.id) throw new Error('原站让出凭据与这份改派单不符。');
    const record = {
      type: ACCEPTANCE_TYPE, formatVersion: 1,
      invitationId: order.invitationId, requestId: order.requestId,
      transferId: order.id, source: order.source, site,
      path: verifiedPath, originalPath: order.originalPath ?? order.path,
      version: order.version, buildId: order.buildId, publishedAt: order.publishedAt,
      directions: order.directions ?? '', firstScreen: measurement,
      acceptedAt: new Date().toISOString(),
    };
    writeStore(ACCEPTANCES, { ...readStore(ACCEPTANCES), [order.invitationId]: record });
    // 接手站保留同一份改派单，旅客再来或换窗口时仍按原邀请号办理。
    writeStore(ORDERS, { ...readStore(ORDERS), [order.invitationId]: checkedOrder(order) });
    return record;
  });
}

export function readArrivalAcceptance(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('请选择接手站实际下载的接手结果。');
  }
  if (value?.type !== ACCEPTANCE_TYPE || value.formatVersion !== 1 ||
      !ID.test(value.invitationId ?? '') || !ID.test(value.requestId ?? '') ||
      !ID.test(value.transferId ?? '') || !stationName(value.source) || !stationName(value.site) ||
      value.source === value.site || !publicAlias(value.path) ||
      (value.originalPath !== undefined && !publicAlias(value.originalPath)) ||
      !VERSION.test(value.version ?? '') || !BUILD.test(value.buildId ?? '') ||
      !isoTime(value.publishedAt) || !isoTime(value.acceptedAt) ||
      !Number.isSafeInteger(value.firstScreen?.bytes) || value.firstScreen.bytes < 1) {
    throw new Error('接手结果缺少原邀请号、原承办站或已核验地址。');
  }
  return { ...value, originalPath: value.originalPath ?? value.path };
}

export function downloadArrivalAcceptance(acceptance) {
  downloadJSON(acceptance, `arrival-acceptance-${acceptance.invitationId}.json`);
}

// 原站登记接手结果；此时原站仍是实际承办站，不能凭此拒绝原凭据。
export function importArrivalAcceptance(site, acceptance) {
  const id = acceptance.invitationId;
  return withLock(id, () => {
    if (acceptance.source !== site) throw new Error('这份接手结果不是本站发出的改派。');
    const original = invitationRecord(id);
    if (!original || original.site !== site) throw new Error('本站没有这份原邀请。');
    const order = transferOrderFor(id);
    if (!order || order.id !== acceptance.transferId) throw new Error('本站没有对应的改派单。');
    if (order.destination !== acceptance.site) throw new Error('接手结果与实际接手站不符。');
    if (acceptance.originalPath !== original.path || original.requestId !== acceptance.requestId ||
        original.version !== acceptance.version || original.buildId !== acceptance.buildId ||
        original.publishedAt !== acceptance.publishedAt) {
      throw new Error('接手结果与本站原邀请不符。');
    }
    const previous = acceptanceFor(id);
    if (previous) {
      if (previous.transferId !== acceptance.transferId) throw new Error('本站已登记其他接手结果。');
      return previous;
    }
    writeStore(ACCEPTANCES, { ...readStore(ACCEPTANCES), [id]: acceptance });
    return acceptance;
  });
}

// 原站正式让出。让出后本站不能再核销，接手站方可完成实际兑现。
export function releaseArrivalTransfer(site, invitationId) {
  const id = invitationId.trim().toLowerCase();
  return withLock(id, () => {
    const original = invitationRecord(id);
    if (!original || original.site !== site) throw new Error('本站没有这份邀请。');
    if (original.redeemedAt || completionFor(id)) throw new Error('这张邀请已经办结，不能再让出。');
    const order = transferOrderFor(id);
    if (!order) throw new Error('请先发起改派并留存改派单。');
    const previous = releaseFor(id);
    if (previous) {
      if (previous.transferId === order.id) return previous;
      throw new Error('本站已让出过另一份改派单。');
    }
    const acceptance = acceptanceFor(id);
    if (acceptance && (acceptance.transferId !== order.id || acceptance.site !== order.destination)) {
      throw new Error('接手结果与本站改派单不符。');
    }
    const release = {
      type: RELEASE_TYPE, formatVersion: 1,
      invitationId: order.invitationId, requestId: order.requestId,
      transferId: order.id, source: site, destination: order.destination,
      path: original.path, originalPath: original.path,
      verifiedPath: acceptance?.path,
      version: original.version, buildId: original.buildId, publishedAt: original.publishedAt,
      directions: order.directions ?? '', releasedAt: new Date().toISOString(),
    };
    writeStore(RELEASES, { ...readStore(RELEASES), [id]: release });
    return release;
  });
}

export function readArrivalRelease(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('请选择原站柜台正式下载的让出凭据。');
  }
  if (value?.type !== RELEASE_TYPE || value.formatVersion !== 1 ||
      !ID.test(value.invitationId ?? '') || !ID.test(value.requestId ?? '') ||
      !ID.test(value.transferId ?? '') || !stationName(value.source) || !stationName(value.destination) ||
      value.source === value.destination || !publicAlias(value.path) ||
      (value.verifiedPath !== undefined && !publicAlias(value.verifiedPath)) ||
      !VERSION.test(value.version ?? '') || !BUILD.test(value.buildId ?? '') ||
      !isoTime(value.publishedAt) || !isoTime(value.releasedAt)) {
    throw new Error('让出凭据缺少原邀请号、原承办站或接手站。');
  }
  return { ...value, originalPath: value.originalPath ?? value.path };
}

export function downloadArrivalRelease(release) {
  downloadJSON(release, `arrival-release-${release.invitationId}.json`);
}

// 接手站登记原站正式让出。此时本站完成实际接手，可按原邀请号兑现。
export function importArrivalRelease(site, release) {
  const id = release.invitationId;
  return withLock(id, () => {
    if (release.destination !== site) throw new Error('这份让出凭据的接手站不是本站。');
    const completion = completionFor(id);
    if (completion && completion.site !== site) throw new Error('这张邀请已由原承办站实际办结。');
    const previous = releaseFor(id);
    if (previous) {
      if (previous.transferId !== release.transferId) throw new Error('本站已登记其他接手。');
      return previous;
    }
    const order = transferOrderFor(id);
    if (!order || order.id !== release.transferId) throw new Error('请先读取对应的到访改派单。');
    const acceptance = acceptanceFor(id);
    if (acceptance && (acceptance.transferId !== release.transferId || acceptance.site !== site)) {
      throw new Error('本站接手记录与让出凭据不符。');
    }
    writeStore(RELEASES, { ...readStore(RELEASES), [id]: release });
    return release;
  });
}

// 接手站为同一原邀请号生成的旅客地址：使用本站实际核验的读者地址。
export function reassignedInvitationAddress(site, invitationId) {
  const acceptance = acceptanceFor(invitationId);
  const release = releaseFor(invitationId);
  if (!acceptance || !release) throw new Error('原站尚未正式让出，不能生成接手站邀请地址。');
  if (acceptance.site !== site || release.destination !== site) throw new Error('本站不是这份改派的接手站。');
  const url = new URL(acceptance.path, location.origin);
  url.searchParams.set('version', release.version);
  url.hash = new URLSearchParams({
    id: invitationId, requestId: release.requestId, site: release.source,
    path: acceptance.path, version: release.version, buildId: release.buildId,
    publishedAt: release.publishedAt, directions: release.directions ?? '',
  }).toString();
  return { url, acceptance, release };
}

function receiptFor(completion) {
  return {
    type: RECEIPT_TYPE, formatVersion: 1, id: completion.invitationId,
    requestId: completion.requestId, site: completion.site, path: completion.path,
    version: completion.version, buildId: completion.buildId, publishedAt: completion.publishedAt,
    issuedAt: completion.issuedAt, activatedAt: completion.activatedAt,
    confirmedAt: completion.confirmedAt, redeemedAt: completion.redeemedAt,
  };
}

function sameVoucherFacts(voucher, holder) {
  const id = holder.invitationId ?? holder.id;
  return voucher.id === id && voucher.requestId === holder.requestId &&
    voucher.version === holder.version && voucher.buildId === holder.buildId &&
    voucher.publishedAt === holder.publishedAt;
}

function completeAtSource(site, original, voucher) {
  const redeemedAt = new Date().toISOString();
  const record = { ...original, confirmedAt: voucher.confirmedAt, redeemedAt };
  localStorage.setItem(INVITATION_PREFIX + original.id, JSON.stringify(record));
  const completed = {
    type: COMPLETION_TYPE, formatVersion: 1,
    invitationId: original.id, requestId: original.requestId,
    site, source: original.site,
    path: original.path, originalPath: original.path,
    version: original.version, buildId: original.buildId, publishedAt: original.publishedAt,
    issuedAt: original.issuedAt, activatedAt: original.activatedAt,
    firstScreen: original.firstScreen,
    confirmedAt: voucher.confirmedAt, redeemedAt,
  };
  writeStore(COMPLETIONS, { ...readStore(COMPLETIONS), [original.id]: completed });
  return receiptFor(completed);
}

// 柜台核销。返回 {record, completion, alreadyCompleted, message}；重复提交沿用首次核销时间。
export function redeemSiteArrival(site, text) {
  let voucher;
  try {
    voucher = JSON.parse(text);
  } catch {
    throw new Error('请选择读者确认并下载的到访凭据。');
  }
  if (voucher?.type !== 'public-reader-arrival' || voucher.formatVersion !== 1 ||
      !ID.test(voucher.id ?? '') || !ID.test(voucher.requestId ?? '') ||
      !publicAlias(voucher.path) || !VERSION.test(voucher.version ?? '') ||
      !BUILD.test(voucher.buildId ?? '') || !isoTime(voucher.publishedAt) ||
      !isoTime(voucher.confirmedAt)) {
    throw new Error('请选择读者确认并下载的到访凭据。');
  }
  return withLock(voucher.id, () => {
    const completion = completionFor(voucher.id);
    if (completion) {
      return { record: receiptFor(completion), completion, alreadyCompleted: true,
        message: completion.site === site
          ? `本站到访 ${voucher.id} 已于 ${completion.redeemedAt} 核销，沿用首次核销时间。`
          : `这张邀请已由${completion.site}实际核销于 ${completion.redeemedAt}，本站不再重复办结。` };
    }
    const original = invitationRecord(voucher.id);
    if (original?.redeemedAt) {
      return { record: { ...original, type: RECEIPT_TYPE, formatVersion: 1 },
        completion: completionFor(original.id), alreadyCompleted: true,
        message: `这张邀请已于 ${original.redeemedAt} 在${original.site}核销，沿用首次核销时间。` };
    }
    const release = releaseFor(voucher.id);
    const acceptance = acceptanceFor(voucher.id);

    if (original && original.site === site) {
      if (release) {
        throw new Error(`这张邀请已经正式让给${release.destination}，本站不能再核销；` +
          `实际承办站 ${release.destination}，已核验地址 ${release.verifiedPath ?? acceptance?.path ?? '以接手结果为准'}。`);
      }
      if (voucher.site !== original.site || voucher.path !== original.path ||
          !sameVoucherFacts(voucher, original)) {
        throw new Error('该凭据与本站发出的到访邀请不符。');
      }
      return { record: completeAtSource(site, original, voucher), alreadyCompleted: false };
    }

    if (!release && acceptance && acceptance.site === site) {
      throw new Error('原站尚未在本站登记正式让出，本站还不能核销；' +
        `原承办站 ${acceptance.source} 仍是实际承办站。`);
    }
    if (!release && !acceptance && voucher.site !== site) {
      throw new Error(`本机没有这份邀请的承办记录；请回原承办站 ${voucher.site} 核对原凭据。`);
    }
    if (!release) {
      const host = original?.site ?? acceptance?.source ?? voucher.site;
      throw new Error(`${host} 仍是这张邀请的实际承办站，本站不能先行核销；` +
        `原核验地址 ${voucher.path}。`);
    }
    if (release.destination !== site) {
      throw new Error(`这张邀请已经正式让给${release.destination}，本站不能核销；` +
        `请到 ${release.destination} 办理，已核验地址 ${release.verifiedPath ?? '见接手结果'}。`);
    }
    if (!acceptance || acceptance.site !== site || acceptance.transferId !== release.transferId) {
      throw new Error('原站已正式让出这张邀请，请先在本站登记接手，再核销。');
    }
    if (voucher.site !== release.source || !sameVoucherFacts(voucher, release) ||
        !sameVoucherFacts(voucher, acceptance)) {
      throw new Error('该凭据与改派办理的原邀请不符。');
    }
    if (![release.originalPath ?? release.path, acceptance.path].includes(voucher.path)) {
      throw new Error('该凭据的核验地址不是本次改派确认的读者地址。');
    }
    const completed = {
      type: COMPLETION_TYPE, formatVersion: 1,
      invitationId: release.invitationId, requestId: release.requestId,
      site, source: release.source,
      path: acceptance.path, originalPath: release.originalPath ?? release.path,
      version: release.version, buildId: release.buildId, publishedAt: release.publishedAt,
      issuedAt: original?.issuedAt ?? acceptance.acceptedAt,
      activatedAt: original?.activatedAt ?? acceptance.firstScreen?.verifiedAt ?? acceptance.acceptedAt,
      confirmedAt: voucher.confirmedAt, redeemedAt: new Date().toISOString(),
      transferId: release.transferId, releasedAt: release.releasedAt,
    };
    writeStore(COMPLETIONS, { ...readStore(COMPLETIONS), [release.invitationId]: completed });
    return { record: receiptFor(completed), completion: completed, alreadyCompleted: false };
  });
}

export function readArrivalReceipt(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('请选择接手站实际下载的到访核销回执。');
  }
  if (value?.type !== RECEIPT_TYPE || value.formatVersion !== 1 ||
      !ID.test(value.id ?? '') || !ID.test(value.requestId ?? '') || !stationName(value.site) ||
      !publicAlias(value.path) || !VERSION.test(value.version ?? '') ||
      !BUILD.test(value.buildId ?? '') || !isoTime(value.publishedAt) ||
      !isoTime(value.confirmedAt) || !isoTime(value.redeemedAt)) {
    throw new Error('这不是可登记的到访核销回执。');
  }
  return value;
}

// 原站登记接手站的实际核销结果。保留接手站的时间，不改写原邀请号或原已确认事实。
export function importArrivalReceipt(site, receipt) {
  const id = receipt.id;
  return withLock(id, () => {
    const original = invitationRecord(id);
    if (!original || original.site !== site) throw new Error('本站没有这份原邀请。');
    if (receipt.site === site) throw new Error('这是本站自己出具的核销回执。');
    const release = releaseFor(id);
    if (!release || release.destination !== receipt.site) throw new Error('这份核销结果不是本站已让出的改派。');
    const completion = completionFor(id);
    if (completion) {
      if (completion.site !== receipt.site || completion.redeemedAt !== receipt.redeemedAt) {
        throw new Error('本站已登记其他核销结果。');
      }
      return completion;
    }
    if (original.requestId !== receipt.requestId || original.version !== receipt.version ||
        original.buildId !== receipt.buildId || original.publishedAt !== receipt.publishedAt) {
      throw new Error('核销回执与本站原邀请不符。');
    }
    const record = {
      type: COMPLETION_TYPE, formatVersion: 1,
      invitationId: id, requestId: original.requestId,
      site: receipt.site, source: original.site,
      path: receipt.path, originalPath: original.path,
      version: original.version, buildId: original.buildId, publishedAt: original.publishedAt,
      issuedAt: original.issuedAt, activatedAt: original.activatedAt,
      firstScreen: original.firstScreen,
      confirmedAt: receipt.confirmedAt, redeemedAt: receipt.redeemedAt,
      transferId: release.transferId, releasedAt: release.releasedAt,
    };
    writeStore(COMPLETIONS, { ...readStore(COMPLETIONS), [id]: record });
    return record;
  });
}

// 按原邀请号查明实际承办站、可新办结的站点与已核验地址。
export function arrivalAuthority(invitationId) {
  const id = invitationId.trim().toLowerCase();
  const original = invitationRecord(id);
  const order = transferOrderFor(id);
  const acceptance = acceptanceFor(id);
  const release = releaseFor(id);
  const completion = completionFor(id);
  if (!original && !order && !acceptance && !release && !completion) {
    throw new Error('本机没有这个邀请号的办理记录。');
  }
  const source = original?.site ?? order?.source ?? release?.source ?? acceptance?.source;
  const originalPath = original?.path ?? order?.originalPath ?? release?.originalPath ?? acceptance?.originalPath;
  const verifiedPath = completion?.path ?? release?.verifiedPath ?? acceptance?.path ?? originalPath;
  let status;
  let actualHost;
  let canCompleteAt;
  let completionAt;
  let completionSite;
  if (completion) {
    status = `已由${completion.site}实际承办并核销`;
    actualHost = completion.site;
    completionAt = completion.redeemedAt;
    completionSite = completion.site;
  } else if (original?.redeemedAt) {
    status = `已由${original.site}核销`;
    actualHost = original.site;
    completionAt = original.redeemedAt;
    completionSite = original.site;
  } else if (release) {
    status = `已正式让给${release.destination}，由该站新办结`;
    actualHost = release.destination;
    canCompleteAt = release.destination;
  } else if (acceptance) {
    status = `${acceptance.site}已登记接手，${source}仍是实际承办站`;
    actualHost = source;
    canCompleteAt = source;
  } else if (order) {
    status = `已准备改派给${order.destination}，原承办站仍可办结`;
    actualHost = source;
    canCompleteAt = source;
  } else {
    status = '待核销';
    actualHost = source;
    canCompleteAt = source;
  }
  return {
    invitationId: id, source, actualHost, canCompleteAt,
    originalPath, verifiedPath, status, completionAt, completionSite,
    original, order, acceptance, release, completion,
  };
}
