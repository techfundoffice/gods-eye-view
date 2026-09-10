/**
 * ADMIN plugin: Gemini / AI Studio billing & usage deep links.
 * There is no prepaid-balance API — these open the real Google consoles in a new tab.
 *
 * @module adminPlugins/gemini-billing
 */

export const GEMINI_BILLING_PLUGIN_ID = 'gemini-billing';
export const GEMINI_BILLING_PLUGIN_LABEL = 'Gemini Billing & Usage';
export const GEMINI_GCP_PROJECT_ID = 'skillful-summer-281620';

/**
 * Canonical console URLs for credits, usage, quotas, and Cloud cost reports.
 * @returns {Array<{ id: string, label: string, href: string, blurb: string }>}
 */
export function geminiBillingLinks(projectId = GEMINI_GCP_PROJECT_ID) {
  const project = encodeURIComponent(String(projectId || GEMINI_GCP_PROJECT_ID));
  return [
    {
      id: 'aistudio-billing',
      label: 'AI Studio · Billing & credits',
      href: 'https://aistudio.google.com/billing',
      blurb: 'Prepaid credit balance, Buy credits, auto-reload, Prepay/Postpay.',
    },
    {
      id: 'aistudio-usage',
      label: 'AI Studio · Usage',
      href: 'https://aistudio.google.com/usage',
      blurb: 'Dashboard → Usage: tokens, requests, and cost breakdown.',
    },
    {
      id: 'aistudio-apikeys',
      label: 'AI Studio · API keys',
      href: 'https://aistudio.google.com/apikey',
      blurb: 'Keys, project billing tier, Set up billing / No credits status.',
    },
    {
      id: 'aistudio-projects',
      label: 'AI Studio · Projects',
      href: 'https://aistudio.google.com/projects',
      blurb: 'Per-project Billing Tier and status messages.',
    },
    {
      id: 'cloud-genlang-metrics',
      label: 'Cloud Console · Generative Language metrics',
      href: `https://console.cloud.google.com/apis/api/generativelanguage.googleapis.com/metrics?project=${project}`,
      blurb: `API traffic for project ${projectId}.`,
    },
    {
      id: 'cloud-genlang-quotas',
      label: 'Cloud Console · Generative Language quotas',
      href: `https://console.cloud.google.com/apis/api/generativelanguage.googleapis.com/quotas?project=${project}`,
      blurb: 'Rate limits / system quotas for Gemini API.',
    },
    {
      id: 'cloud-billing',
      label: 'Cloud Console · Billing',
      href: `https://console.cloud.google.com/billing?project=${project}`,
      blurb: 'Linked Cloud Billing account (not the AI Studio prepaid wallet).',
    },
    {
      id: 'cloud-billing-reports',
      label: 'Cloud Console · Cost reports',
      href: `https://console.cloud.google.com/billing/reports?project=${project}`,
      blurb: 'Filter Services → Gemini API (can lag up to ~24h vs AI Studio).',
    },
    {
      id: 'cloud-credentials',
      label: 'Cloud Console · Credentials',
      href: `https://console.cloud.google.com/apis/credentials?project=${project}`,
      blurb: 'Restrict API keys to generativelanguage.googleapis.com.',
    },
    {
      id: 'docs-billing',
      label: 'Docs · Gemini API billing',
      href: 'https://ai.google.dev/gemini-api/docs/billing',
      blurb: 'Official billing / Prepay / spend-cap reference.',
    },
  ];
}

/**
 * @param {HTMLElement} container
 * @param {object} [context]
 * @returns {() => void}
 */
export function renderGeminiBillingPane(container, context = {}) {
  const doc = context.document || container?.ownerDocument || globalThis.document;
  if (!container || typeof doc?.createElement !== 'function') return () => {};

  const projectId = String(context.projectId || GEMINI_GCP_PROJECT_ID);
  const links = typeof context.links === 'function'
    ? context.links(projectId)
    : (context.links || geminiBillingLinks(projectId));

  const root = doc.createElement('div');
  root.className = 'admin-gemini-billing';
  root.id = 'admin-gemini-billing';

  const title = doc.createElement('h2');
  title.textContent = GEMINI_BILLING_PLUGIN_LABEL;

  const lead = doc.createElement('p');
  lead.className = 'admin-gemini-billing-lead';
  lead.textContent =
    'Google does not expose a prepaid-balance API. Open these consoles (new tab) to check credits, usage, quotas, and Cloud cost reports. Sign in as techfundoffice@gmail.com for project skillful-summer-281620.';

  const note = doc.createElement('p');
  note.className = 'admin-gemini-billing-note';
  note.textContent =
    'Prepaid wallet lives only in AI Studio Billing. Cloud Billing reports can lag; Hermes Live / Weather Desk spend shows there after processing.';

  const list = doc.createElement('ul');
  list.className = 'admin-gemini-billing-links';
  list.setAttribute('role', 'list');

  for (const item of links) {
    const li = doc.createElement('li');
    li.className = 'admin-gemini-billing-item';
    li.dataset.linkId = item.id;

    const a = doc.createElement('a');
    a.className = 'scene-btn admin-gemini-billing-open';
    a.id = `admin-gemini-billing-${item.id}`;
    a.href = item.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = item.label;

    const blurb = doc.createElement('p');
    blurb.className = 'admin-gemini-billing-blurb';
    blurb.textContent = item.blurb;

    li.append(a, blurb);
    list.append(li);
  }

  root.append(title, lead, note, list);
  if (typeof container.replaceChildren === 'function') container.replaceChildren(root);
  else container.append?.(root);

  return () => {
    if (typeof container.replaceChildren === 'function') container.replaceChildren();
  };
}

const geminiBillingPlugin = {
  id: GEMINI_BILLING_PLUGIN_ID,
  label: GEMINI_BILLING_PLUGIN_LABEL,
  description:
    'Deep links (new tab) to AI Studio credits/usage and Cloud Console Gemini metrics, quotas, and billing reports.',
  render: renderGeminiBillingPane,
};

export default geminiBillingPlugin;
