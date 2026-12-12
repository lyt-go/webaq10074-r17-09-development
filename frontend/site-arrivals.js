import { localInvitation } from './reader-arrival-store.js';
import {
  acceptanceFor, acceptArrivalTransfer, arrivalAuthority, createArrivalTransfer, createInvitation,
  downloadArrivalAcceptance, downloadArrivalRelease, downloadArrivalTransferOrder,
  importArrivalAcceptance, importArrivalReceipt, importArrivalRelease, readArrivalAcceptance,
  readArrivalReceipt, readArrivalRelease, readArrivalTransfer, reassignedInvitationAddress,
  redeemSiteArrival, releaseArrivalTransfer, transferOrderFor,
} from './reader-arrival-handover.js';
import { renderBulletin } from './bulletin.js';
import { downloadJSON } from './json-download.js';

const site = new URLSearchParams(location.search).get('site')?.trim() ?? '';
const element = id => document.querySelector('#arrival-' + id);
const ui = {
  station: element('station'),
  directions: element('directions'),
  issue: element('invite'),
  inviteStatus: element('invite-result'),
  address: element('address'),
  addressWrap: element('address-wrap'),
  print: element('print'),
  printId: element('print-id'),
  printResult: element('print-result'),
  form: element('redemption'),
  input: element('voucher'),
  redeem: element('redeem'),
  redemptionStatus: element('redemption-result'),
  download: element('receipt'),
  lookup: element('lookup'),
  lookupId: element('lookup-id'),
  lookupResult: element('lookup-result'),
  transferForm: element('transfer-form'),
  transferId: element('transfer-id'),
  transferTarget: element('transfer-target'),
  transferResult: element('transfer-result'),
  orderFile: element('order-file'),
  orderDetails: element('order-details'),
  acceptButton: element('accept'),
  acceptResult: element('accept-result'),
  downloadAcceptance: element('acceptance-download'),
  releaseFile: element('release-file'),
  releaseIntakeResult: element('release-intake-result'),
  passengerAddress: element('passenger-address'),
  passengerAddressWrap: element('passenger-address-wrap'),
  acceptanceFile: element('acceptance-file'),
  acceptanceResult: element('acceptance-result'),
  releaseForm: element('release-form'),
  releaseId: element('release-id'),
  releaseButton: element('release'),
  releaseResult: element('release-result'),
  releaseDownload: element('release-download'),
  completionFile: element('completion-file'),
  completionResult: element('completion-result'),
};

function setStatus(target, text) {
  if (target) target.textContent = text;
}

function showAuthority(authority) {
  ui.lookupResult.replaceChildren(...[
    `原邀请号 ${authority.invitationId}`,
    `原承办站 ${authority.source}`,
    `实际承办站 ${authority.actualHost}`,
    authority.completion
      ? `已实际办结于 ${authority.completionSite} · ${authority.completionAt}`
      : `可新办结站 ${authority.canCompleteAt}`,
    `原核验地址 ${authority.originalPath}`,
    `已核验地址 ${authority.verifiedPath ?? '尚未登记'}`,
    `当前状态 ${authority.status}`,
    `实际核销时间 ${authority.completionAt ?? '尚未核销'}`,
  ].map(line => {
    const item = document.createElement('p');
    item.textContent = line;
    return item;
  }));
}

let receipt;
let incomingOrder;
let releaseRecord;
let inviteBusy = false;

ui.station.textContent = site || '请先从站点接班页打开本站柜台。';
ui.issue.disabled = !site;

ui.issue.addEventListener('click', async () => {
  if (!site || inviteBusy) return;
  inviteBusy = true;
  ui.issue.disabled = true;
  ui.address.value = '';
  ui.addressWrap.hidden = true;
  setStatus(ui.inviteStatus, '正在核验本站读者地址的整次首屏流量。');
  try {
    const publicDirections = document.createElement('article');
    renderBulletin(publicDirections, ui.directions.value);
    const { record, url } = await createInvitation(site, publicDirections.innerHTML);
    ui.address.value = url.href;
    ui.addressWrap.hidden = false;
    ui.printId.value = record.id;
    setStatus(ui.inviteStatus, `已登记 ${record.site} 到访 ${record.id}。` +
      ` 本地址首屏脚本正文合计 ${record.firstScreen.bytes} 字节（${record.firstScreen.scripts} 个脚本）。`);
  } catch (error) {
    setStatus(ui.inviteStatus, error.message);
  } finally {
    inviteBusy = false;
    ui.issue.disabled = !site;
  }
});

ui.print.addEventListener('submit', event => {
  event.preventDefault();
  const id = ui.printId.value.trim().toLowerCase();
  const record = localInvitation(site, id);
  if (!record) {
    setStatus(ui.printResult, '本站没有这份邀请。');
    return;
  }
  const heading = document.createElement('h1');
  heading.textContent = `${record.site} · 到访存根 ${record.id}`;
  const instructions = document.createElement('article');
  renderBulletin(instructions, record.directions ?? '');
  const blob = new Blob(['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本站到访存根</title>',
    heading.outerHTML, instructions.outerHTML, '</html>'], {type: 'text/html;charset=utf-8'});
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = `station-arrival-counterfoil-${record.id}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(ui.printResult, `已下载本站邀请 ${record.id} 的打印件。`);
});

ui.input.addEventListener('change', () => {
  receipt = undefined;
  ui.download.disabled = true;
  setStatus(ui.redemptionStatus, '');
});

ui.form.addEventListener('submit', async event => {
  event.preventDefault();
  const file = ui.input.files[0];
  if (!site || !file || ui.redeem.disabled) return;
  ui.redeem.disabled = true;
  try {
    const text = await file.text();
    if (file !== ui.input.files[0]) return;
    const result = await redeemSiteArrival(site, text);
    if (file !== ui.input.files[0]) return;
    receipt = result.record;
    ui.download.disabled = false;
    setStatus(ui.redemptionStatus, result.message ??
      (result.alreadyCompleted
        ? `本站到访 ${result.record.id} 已于 ${result.record.redeemedAt} 核销，沿用首次核销时间。`
        : `本站到访 ${result.record.id} 已核销。`));
  } catch (error) {
    if (file === ui.input.files[0]) setStatus(ui.redemptionStatus, error.message);
  } finally {
    ui.redeem.disabled = false;
  }
});

ui.download.addEventListener('click', () => {
  if (receipt) downloadJSON(receipt, `site-reader-arrival-${receipt.id}.json`);
});

ui.lookup.addEventListener('submit', event => {
  event.preventDefault();
  ui.lookupResult.replaceChildren();
  try {
    showAuthority(arrivalAuthority(ui.lookupId.value.trim().toLowerCase()));
  } catch (error) {
    setStatus(ui.lookupResult, error.message);
  }
});

ui.transferForm.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const order = await createArrivalTransfer(site, ui.transferId.value.trim().toLowerCase(), ui.transferTarget.value.trim());
    downloadArrivalTransferOrder(order);
    setStatus(ui.transferResult,
      `已为原邀请 ${order.invitationId} 受理改派给${order.destination}。核销资格仍在本站，直到正式让出。`);
  } catch (error) {
    setStatus(ui.transferResult, error.message);
  }
});

ui.orderFile.addEventListener('change', async () => {
  const file = ui.orderFile.files[0];
  incomingOrder = undefined;
  ui.acceptButton.disabled = true;
  ui.downloadAcceptance.disabled = true;
  ui.orderDetails.textContent = '';
  setStatus(ui.acceptResult, '');
  if (!file) return;
  try {
    const order = readArrivalTransfer(await file.text());
    if (ui.orderFile.files[0] !== file) return;
    incomingOrder = order;
    ui.acceptButton.disabled = false;
    ui.orderDetails.textContent = `原邀请号 ${order.invitationId} · 原承办站 ${order.source} · ` +
      `接手站 ${order.destination} · 原核验地址 ${order.originalPath}`;
    setStatus(ui.acceptResult, order.destination === site ? '已读取改派单，可核验本站读者地址。'
      : '这份改派单指定的接手站不是本站。');
  } catch (error) {
    if (ui.orderFile.files[0] === file) setStatus(ui.acceptResult, error.message);
  }
});

ui.acceptButton.addEventListener('click', async () => {
  if (!site || !incomingOrder || ui.acceptButton.disabled) return;
  ui.acceptButton.disabled = true;
  setStatus(ui.acceptResult, '正在核验本站读者地址的整次首屏流量。');
  try {
    const acceptance = await acceptArrivalTransfer(site, incomingOrder);
    ui.downloadAcceptance.disabled = false;
    setStatus(ui.acceptResult, `已按原邀请 ${acceptance.invitationId} 核对原承办站 ${acceptance.source}，` +
      `本站核验地址 ${acceptance.path}，首屏脚本正文合计 ${acceptance.firstScreen.bytes} 字节。`);
  } catch (error) {
    setStatus(ui.acceptResult, error.message);
  } finally {
    ui.acceptButton.disabled = !incomingOrder;
  }
});

ui.downloadAcceptance.addEventListener('click', () => {
  if (!incomingOrder) return;
  const acceptance = acceptanceFor(incomingOrder.invitationId);
  if (!acceptance) {
    setStatus(ui.acceptResult, '请先完成本站按改派实际接手。');
    return;
  }
  downloadArrivalAcceptance(acceptance);
});

ui.releaseFile.addEventListener('change', async () => {
  const file = ui.releaseFile.files[0];
  setStatus(ui.releaseIntakeResult, '');
  ui.passengerAddressWrap.hidden = true;
  if (!file) return;
  try {
    const release = readArrivalRelease(await file.text());
    if (ui.releaseFile.files[0] !== file) return;
    await importArrivalRelease(site, release);
    setStatus(ui.releaseIntakeResult,
      `已登记 ${release.source} 正式让出原邀请 ${release.invitationId}，本站可按原号实际办结。`);
    const { url } = reassignedInvitationAddress(site, release.invitationId);
    ui.passengerAddress.value = url.href;
    ui.passengerAddressWrap.hidden = false;
  } catch (error) {
    if (ui.releaseFile.files[0] === file) setStatus(ui.releaseIntakeResult, error.message);
  }
});

ui.acceptanceFile.addEventListener('change', async () => {
  const file = ui.acceptanceFile.files[0];
  setStatus(ui.acceptanceResult, '');
  if (!file) return;
  try {
    const acceptance = readArrivalAcceptance(await file.text());
    if (ui.acceptanceFile.files[0] !== file) return;
    await importArrivalAcceptance(site, acceptance);
    setStatus(ui.acceptanceResult, `已登记 ${acceptance.site} 的接手确认，接手核验地址 ${acceptance.path}。` +
      '本站仍是实际承办站，可继续核销；正式让出后本站不能再核销。');
  } catch (error) {
    if (ui.acceptanceFile.files[0] === file) setStatus(ui.acceptanceResult, error.message);
  }
});

ui.releaseId.addEventListener('input', () => {
  ui.releaseButton.disabled = !transferOrderFor(ui.releaseId.value.trim().toLowerCase());
});

ui.releaseForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (ui.releaseButton.disabled) return;
  try {
    releaseRecord = await releaseArrivalTransfer(site, ui.releaseId.value.trim().toLowerCase());
    ui.releaseDownload.disabled = false;
    setStatus(ui.releaseResult, `已正式让出 ${releaseRecord.invitationId} 给${releaseRecord.destination}。本站不再核销这张邀请。`);
  } catch (error) {
    setStatus(ui.releaseResult, error.message);
  }
});

ui.releaseDownload.addEventListener('click', () => {
  if (releaseRecord) downloadArrivalRelease(releaseRecord);
});

ui.completionFile.addEventListener('change', async () => {
  const file = ui.completionFile.files[0];
  setStatus(ui.completionResult, '');
  if (!file) return;
  try {
    const value = readArrivalReceipt(await file.text());
    if (ui.completionFile.files[0] !== file) return;
    const completion = await importArrivalReceipt(site, value);
    setStatus(ui.completionResult,
      `已登记 ${completion.site} 对原邀请 ${completion.invitationId} 的实际核销时间 ${completion.redeemedAt}。`);
  } catch (error) {
    if (ui.completionFile.files[0] === file) setStatus(ui.completionResult, error.message);
  }
});

window.addEventListener('storage', () => {
  const id = ui.lookupId.value.trim().toLowerCase();
  if (!id) return;
  try {
    showAuthority(arrivalAuthority(id));
  } catch {
    // 另一窗口还没有登记这笔邀请时保持现状。
  }
});
