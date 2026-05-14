/**
 * Email-safe HTML helpers — inline styles, no external CSS, table-based
 * layout where it matters. Plain enough that GMail, Outlook 365, and Apple
 * Mail render it identically. We avoid an MJML dep for now; the templates are
 * small and stable.
 */

const styles = {
  body: 'margin:0;padding:24px;background:#f5f5f4;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#1c1917;line-height:1.5;',
  card: 'max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,0.06);overflow:hidden;',
  header: 'padding:20px 24px;border-bottom:1px solid #e7e5e4;',
  brand: 'font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#c2410c;margin:0;',
  h1: 'margin:4px 0 0;font-size:20px;font-weight:600;',
  inner: 'padding:20px 24px;',
  muted: 'color:#78716c;font-size:14px;',
  table: 'width:100%;border-collapse:collapse;margin:8px 0;',
  td: 'padding:8px 0;border-bottom:1px solid #f5f5f4;font-size:14px;',
  tdRight: 'padding:8px 0;border-bottom:1px solid #f5f5f4;font-size:14px;text-align:right;font-variant-numeric:tabular-nums;',
  total: 'padding:16px 24px;background:#fafaf9;font-size:15px;display:flex;justify-content:space-between;',
  footer: 'padding:16px 24px;color:#a8a29e;font-size:12px;text-align:center;border-top:1px solid #e7e5e4;',
};

function escape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shell(args: { brand: string; title: string; body: string }): string {
  return `<!doctype html>
<html lang="cs">
<head><meta charset="utf-8" /><title>${escape(args.title)}</title></head>
<body style="${styles.body}">
  <div style="${styles.card}">
    <div style="${styles.header}">
      <p style="${styles.brand}">${escape(args.brand)}</p>
      <h1 style="${styles.h1}">${escape(args.title)}</h1>
    </div>
    ${args.body}
    <div style="${styles.footer}">Tato zpráva byla odeslána automaticky aplikací Kantýna.</div>
  </div>
</body>
</html>`;
}

export interface CookingListHtmlInput {
  date: string;
  totalPortions: number;
  dishes: Array<{
    name: string;
    qty: number;
    perTenant: Array<{ tenantSlug: string; qty: number }>;
  }>;
}

export function cookingListHtml(input: CookingListHtmlInput): string {
  if (input.dishes.length === 0) {
    return shell({
      brand: 'Kantýna · kuchyně',
      title: `Žádné objednávky na ${input.date}`,
      body: `<div style="${styles.inner}"><p style="${styles.muted}">Dnes nic.</p></div>`,
    });
  }
  const rows = input.dishes
    .map(
      (d) => `
        <tr>
          <td style="${styles.td}">
            <strong>${escape(d.name)}</strong>
            <div style="${styles.muted};margin-top:2px;">
              ${d.perTenant.map((t) => `${escape(t.tenantSlug)}: ${t.qty}×`).join(' · ')}
            </div>
          </td>
          <td style="${styles.tdRight}"><strong>${d.qty}×</strong></td>
        </tr>`,
    )
    .join('');
  return shell({
    brand: 'Kantýna · kuchyně',
    title: `Kolik čeho uvařit ${input.date}`,
    body: `
      <div style="${styles.inner}">
        <table style="${styles.table}">
          ${rows}
        </table>
      </div>
      <div style="${styles.total}">
        <span>Celkem porcí</span>
        <strong>${input.totalPortions}</strong>
      </div>`,
  });
}

export interface ConfirmationHtmlInput {
  userName: string;
  totalCents: number;
  formattedPlacedAt: string;
  lines: Array<{
    dishName: string;
    qty: number;
    menuDate: string;
    lineTotalFormatted: string;
  }>;
  totalFormatted: string;
}

export function confirmationHtml(input: ConfirmationHtmlInput): string {
  const rows = input.lines
    .map(
      (l) => `
        <tr>
          <td style="${styles.td}">
            <strong>${l.qty}× ${escape(l.dishName)}</strong>
            <div style="${styles.muted};margin-top:2px;">${escape(l.menuDate)}</div>
          </td>
          <td style="${styles.tdRight}">${escape(l.lineTotalFormatted)}</td>
        </tr>`,
    )
    .join('');
  return shell({
    brand: 'Kantýna · objednávka',
    title: `Objednávka potvrzena`,
    body: `
      <div style="${styles.inner}">
        <p style="${styles.muted}">Ahoj ${escape(input.userName)}, tvoje objednávka byla potvrzena ${escape(input.formattedPlacedAt)}.</p>
        <table style="${styles.table}">
          ${rows}
        </table>
      </div>
      <div style="${styles.total}">
        <span>Celkem</span>
        <strong>${escape(input.totalFormatted)}</strong>
      </div>`,
  });
}

export interface ReminderHtmlInput {
  userName: string;
  menuDate: string;
  formattedCutoff: string;
}

export function reminderHtml(input: ReminderHtmlInput): string {
  return shell({
    brand: 'Kantýna · připomínka',
    title: `Uzávěrka na ${input.menuDate} se blíží`,
    body: `
      <div style="${styles.inner}">
        <p>Ahoj ${escape(input.userName)},</p>
        <p>objednávkové okno pro <strong>${escape(input.menuDate)}</strong> se uzavírá <strong>${escape(input.formattedCutoff)}</strong>.</p>
        <p style="${styles.muted}">Pokud chceš oběd, mrkni do aplikace, ať to neutečeš.</p>
      </div>`,
  });
}
