import { publicAlias, sameRoute } from './route-commitment.js';

const ARRIVAL = 'release-verify-desk:reader-arrival:';
const ARRIVAL_TYPE = 'public-reader-arrival';
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const BUILD = /^[a-f0-9]{64}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\da-z.-]+)?$/i;

function stationName(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 80 && value.trim() === value;
}

export function checkedInvitation(item) {
  if (!ID.test(item?.id ?? '') || !ID.test(item.requestId ?? '') || !publicAlias(item.path) ||
      !VERSION.test(item.version ?? '') || !BUILD.test(item.buildId ?? '') ||
      !Number.isFinite(Date.parse(item.publishedAt)) || !stationName(item.site)) {
    throw new Error('没有可办理的本站到访邀请。');
  }
  const { id, requestId, site, path, version, buildId, publishedAt } = item;
  return { id, requestId, site, path, version, buildId, publishedAt };
}

function readRecord(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function readInvitation(fragment) {
  const fields = new URLSearchParams(fragment);
  if (!fields.has('id')) return;
  return checkedInvitation(Object.fromEntries(fields));
}

export function arrive(invitation, notice) {
  if (!invitation || !sameRoute(invitation, { ...notice, path: invitation.path })) {
    throw new Error('当前简报与到访邀请不符。');
  }
  return { type: ARRIVAL_TYPE, formatVersion: 1, ...invitation, confirmedAt: new Date().toISOString() };
}

export function localInvitation(site, id) {
  const record = readRecord(ARRIVAL + id);
  return record.id === id && record.site === site ? record : undefined;
}
