/**
 * Send a Proforma Invoice / Invoice on WhatsApp or Email WITH the bill image itself (no link),
 * together with the UpTeams message ("Hello …, Thanks for your business! …") as the caption.
 *
 * - Computer: the customer's WhatsApp chat opens automatically with the message typed, and the
 *   image is already on the clipboard → press Ctrl+V in the chat to add it, then Send.
 *   (A WhatsApp link can only carry text; no website can put a file into WhatsApp by itself.)
 * - Phone / tablet: the Share menu opens with the PNG attached and the message filled in.
 */
import { supabase } from '../../lib/supabase';
import type { CompanyConfig, SalesOrder } from '../../types/crm';
import { billPdfFile, billShareFiles } from './orderDocument';
import { docLabel, docName, shareMessage, type SalesContact } from './salesUtils';

type Channel = 'whatsapp' | 'email';

interface ShareInput {
  order: SalesOrder;
  contact: SalesContact;
  company: Partial<CompanyConfig>;
  paid?: number;
  productImages?: Record<string, string>;
}

type NoticeAction = { label: string; onClick?: () => void; href?: string };

/* ── small notice at the bottom of the screen (works outside React) ── */
let noticeEl: HTMLDivElement | null = null;
let noticeTimer: number | undefined;
function notice(text: string, actions: NoticeAction[] = [], ms = 9000) {
  noticeEl?.remove();
  window.clearTimeout(noticeTimer);
  const el = document.createElement('div');
  el.setAttribute('role', 'status');
  el.style.cssText =
    'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:10001;max-width:94vw;flex-wrap:wrap;' +
    'background:#1a237e;color:#fff;padding:10px 16px;border-radius:10px;font:600 12px/1.45 system-ui,Segoe UI,Arial;' +
    'box-shadow:0 10px 30px rgba(0,0,0,.25);display:flex;gap:10px;align-items:center';
  const span = document.createElement('span');
  span.textContent = text;
  el.appendChild(span);
  actions.forEach((a, i) => {
    const btn = document.createElement(a.href ? 'a' : 'button') as HTMLAnchorElement & HTMLButtonElement;
    btn.textContent = a.label;
    if (a.href) {
      btn.href = a.href;
      btn.target = '_blank';
      btn.rel = 'noreferrer';
    }
    btn.onclick = () => {
      a.onClick?.();
    };
    btn.style.cssText =
      (i === 0 ? 'background:#fff;color:#1a237e;' : 'background:transparent;color:#fff;border:1px solid rgba(255,255,255,.6);') +
      'padding:5px 12px;border-radius:6px;text-decoration:none;white-space:nowrap;cursor:pointer;font:700 12px system-ui,Segoe UI,Arial';
    if (!a.href) btn.style.border = i === 0 ? '0' : '1px solid rgba(255,255,255,.6)';
    el.appendChild(btn);
  });
  const x = document.createElement('button');
  x.textContent = '×';
  x.title = 'Close';
  x.style.cssText = 'background:none;border:0;color:#fff;font-size:16px;cursor:pointer;padding:0 2px';
  x.onclick = () => el.remove();
  el.appendChild(x);
  document.body.appendChild(el);
  noticeEl = el;
  if (ms) noticeTimer = window.setTimeout(() => el.remove(), ms);
}
const closeNotice = () => noticeEl?.remove();

async function loadProductImages(): Promise<Record<string, string>> {
  const { data } = await supabase.from('inventory').select('id,name,image_url,upteams_id');
  const m: Record<string, string> = {};
  (data || []).forEach((p: { id: string; name: string; image_url?: string; upteams_id?: string }) => {
    if (!p.image_url) return;
    m[p.id] = p.image_url;
    if (p.upteams_id) m[p.upteams_id] = p.image_url;
    if (p.name) m[p.name] = p.image_url;
  });
  return m;
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Stores the bill PDF in Storage (crm-files/bills/<order id>/…pdf) and returns a public link that
 * DOWNLOADS the file (Supabase "?download=" → Content-Disposition: attachment). '' if it fails.
 */
async function uploadBillPdf(order: SalesOrder, pdf: File): Promise<string> {
  try {
    // storage key: plain characters only; the link still downloads under the nice file name
    const path = `bills/${order.id}/${pdf.name.replace(/[^\w.-]+/g, '_')}`;
    const { error } = await supabase.storage
      .from('crm-files')
      .upload(path, pdf, { upsert: true, contentType: 'application/pdf', cacheControl: '60' });
    if (error) return '';
    return supabase.storage.from('crm-files').getPublicUrl(path, { download: pdf.name }).data.publicUrl;
  } catch {
    return '';
  }
}

async function copyImage(file: File): Promise<boolean> {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]);
    return true;
  } catch {
    return false;
  }
}

/* ───────────── Share menu: "Share PDF on WhatsApp" · "Copy link" ───────────── */

const isMobileDevice = () =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  ((navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile ?? false);

async function makePdf(input: ShareInput): Promise<File> {
  const { order, contact, company } = input;
  const productImages = input.productImages && Object.keys(input.productImages).length ? input.productImages : await loadProductImages();
  const paid = input.paid ?? (order.type === 'invoice' ? Number(order.payment_amount || 0) : 0);
  return billPdfFile({ order, contact, company, paid, productImages });
}

/**
 * Phone / tablet: the Share sheet opens with the PDF attached → pick WhatsApp → the person → Send.
 * Computer: the customer's WhatsApp chat opens with the message and a link that downloads the PDF;
 * the PDF file is also saved, so it can be attached (📎) as a document too.
 */
export async function sharePdfOnWhatsApp(input: ShareInput): Promise<void> {
  const { order, contact, company } = input;
  const label = `${docName(order.type)} ${docLabel(order)}`;
  notice(`Preparing ${label} PDF…`, [], 0);

  let pdf: File;
  try {
    pdf = await makePdf(input);
  } catch (e) {
    notice(`Could not create the PDF: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }

  const base = shareMessage(order, contact, company);
  const digits = (contact.phone || '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;

  let canShareFile = false;
  try {
    canShareFile = isMobileDevice() && !!navigator.canShare?.({ files: [pdf] });
  } catch {
    canShareFile = false;
  }

  if (canShareFile) {
    const share = async () => {
      try {
        await navigator.share({ files: [pdf], text: base, title: label });
        closeNotice();
        return true;
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') {
          closeNotice();
          return true;
        }
        return false;
      }
    };
    if (await share()) return;
    // creating the PDF takes a moment; the phone then needs one more tap to open the Share sheet
    notice(`${label} PDF is ready. Tap "Share PDF" and choose WhatsApp.`, [{ label: 'Share PDF', onClick: () => void share() }], 0);
    return;
  }

  // computer: message with a download link for the PDF + the file itself on this PC
  const pdfUrl = await uploadBillPdf(order, pdf);
  const text = pdfUrl ? base.replace(/\n\nBest Regards,/, `\n\n*Download PDF*: ${pdfUrl}\n\nBest Regards,`) : base;
  const waUrl = `https://api.whatsapp.com/send?${phone ? `phone=${phone}&` : ''}text=${encodeURIComponent(text)}`;
  download(pdf);
  const win = window.open(waUrl, '_blank');
  if (win) win.opener = null;
  const who = contact.company || contact.name || 'the customer';
  notice(
    pdfUrl
      ? `WhatsApp chat with ${who} is open with the message and the PDF link. "${pdf.name}" is also saved on this PC if you want to attach it (📎 → Document).`
      : `"${pdf.name}" saved on this PC. Attach it in WhatsApp (📎 → Document), then Send.`,
    win ? [] : [{ label: 'Open WhatsApp chat', href: waUrl }],
    win ? 20000 : 0
  );
}

/** Copies a link that downloads the PDF of this PI / Invoice (stored in the company's files). */
export async function copyBillLink(input: ShareInput): Promise<void> {
  const { order } = input;
  const label = `${docName(order.type)} ${docLabel(order)}`;
  notice(`Creating link for ${label}…`, [], 0);

  const linkPromise = (async () => {
    const pdf = await makePdf(input);
    const url = await uploadBillPdf(order, pdf);
    if (!url) throw new Error('Could not upload the PDF');
    return url;
  })();

  // Safari only allows copying inside the click: hand the clipboard a promise of the text
  let copied = false;
  try {
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/plain': linkPromise.then((u) => new Blob([u], { type: 'text/plain' })) }),
      ]);
      copied = true;
    }
  } catch {
    copied = false;
  }

  let url: string;
  try {
    url = await linkPromise;
  } catch (e) {
    notice(`Could not create the link: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  if (!copied) {
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (copied) notice(`Link copied. Anyone with the link can download the ${label} PDF.`, [], 6000);
  else
    notice(`Link for ${label} is ready.`, [
      { label: 'Open link', href: url },
      {
        label: 'Copy',
        onClick: () => {
          navigator.clipboard?.writeText(url).then(
            () => notice('Link copied.', [], 4000),
            () => window.prompt('Copy this link:', url)
          );
        },
      },
    ], 0);
}

export async function shareBillWithImage(channel: Channel, input: ShareInput): Promise<void> {
  const { order, contact, company } = input;
  const label = `${docName(order.type)} ${docLabel(order)}`;
  notice(`Preparing ${label} image…`, [], 0);

  let file: File;
  let pdfFile: File;
  try {
    const productImages = input.productImages && Object.keys(input.productImages).length ? input.productImages : await loadProductImages();
    const paid = input.paid ?? (order.type === 'invoice' ? Number(order.payment_amount || 0) : 0);
    ({ image: file, pdf: pdfFile } = await billShareFiles({ order, contact, company, paid, productImages }));
  } catch (e) {
    notice(`Could not create the image: ${e instanceof Error ? e.message : String(e)}`);
    return;
  }

  // "Download PDF" link in the message: the PDF is stored and the link downloads it directly
  const pdfUrl = await uploadBillPdf(order, pdfFile);
  const base = shareMessage(order, contact, company);
  const withPdf = pdfUrl ? base.replace(/\n\nBest Regards,/, `\n\n*Download PDF*: ${pdfUrl}\n\nBest Regards,`) : base;
  const text = channel === 'whatsapp' ? withPdf : withPdf.replace(/\*/g, '');
  const subject = `${label} - ${company.company_name || ''}`;
  const digits = (contact.phone || '').replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;
  const waUrl = `https://api.whatsapp.com/send?${phone ? `phone=${phone}&` : ''}text=${encodeURIComponent(text)}`;
  const mailUrl = `mailto:${contact.email || ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  const app = channel === 'whatsapp' ? 'WhatsApp' : 'Mail';

  /* Fallback: chat / mail opens with the message and the image is on the clipboard (Ctrl+V) */
  const openChatAndPaste = async () => {
    // copy first, while this page still has focus (the new WhatsApp tab takes the focus)
    const copied = await copyImage(file);
    if (!copied) download(file);
    let opened = true;
    if (channel === 'whatsapp') {
      const win = window.open(waUrl, '_blank');
      if (win) win.opener = null;
      else opened = false; // pop-up blocked → show a button
    } else {
      window.location.href = mailUrl;
    }
    const who = contact.company || contact.name || 'the customer';
    notice(
      copied
        ? `${app} chat with ${who} is open with the message typed. Press Ctrl+V in the message box to add the ${label} image, then Send.`
        : `${label} image downloaded (${file.name}). Attach it in ${app} (📎), then Send.`,
      opened ? [] : [{ label: `Open ${app} chat`, href: channel === 'whatsapp' ? waUrl : mailUrl }],
      opened ? 25000 : 0
    );
  };

  /* Main way: system Share window with the image file + message (no link) */
  const shareFile = async (): Promise<'done' | 'blocked' | 'failed'> => {
    try {
      await navigator.share({ files: [file], text, title: subject });
      closeNotice();
      return 'done';
    } catch (e) {
      const name = (e as Error)?.name;
      if (name === 'AbortError') {
        closeNotice();
        return 'done';
      }
      return name === 'NotAllowedError' ? 'blocked' : 'failed';
    }
  };

  // Phones/tablets: the Share menu (WhatsApp links cannot carry files there either).
  // Computers: open the customer's chat directly (no need to pick the person) + image on the clipboard.
  const isMobile =
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    ((navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile ?? false);
  let canShareFiles = false;
  try {
    canShareFiles = isMobile && !!navigator.canShare?.({ files: [file] });
  } catch {
    canShareFiles = false;
  }

  if (canShareFiles) {
    const res = await shareFile();
    if (res === 'done') return;
    // Making the image can take a moment, after which the browser needs one more click to share
    notice(
      `${label} image is ready. Click "Share" and choose ${app} → select the person → Send.`,
      [
        {
          label: `Share on ${app}`,
          onClick: async () => {
            const r = await shareFile();
            if (r !== 'done') openChatAndPaste();
          },
        },
        { label: 'Open chat & paste instead', onClick: () => openChatAndPaste() },
      ],
      0
    );
    return;
  }

  await openChatAndPaste();
}
