/** GEV_GOOGLE_API_LIBRARY_V3: ADMIN catalog, Maps/EE/Immersive + Gemini (Google Cloud Console). */
import { catalogEntries } from '../googleApiLibrary.js';

const H = 'X-GEV-Admin';
const node = (d, t, c = '', x = '') => {
  const n = d.createElement(t);
  n.className = c;
  if (x) n.textContent = x;
  return n;
};

function api(fetchImpl = fetch) {
  const call = async (p, o = {}) => {
    const r = await fetchImpl('/api/admin' + p, {
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(o.body ? { 'Content-Type': 'application/json' } : {}),
        ...(o.method ? { [H]: '1' } : {}),
      },
      ...o,
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(b?.error?.message || b.error || `HTTP ${r.status}`);
    return b;
  };
  return {
    status: () => call('/google-library'),
    save: (b) => call('/google-library', { method: 'POST', body: JSON.stringify(b) }),
    verify: () => call('/google-library/verify', { method: 'POST' }),
  };
}

export function renderGoogleLibraryPane(container, context = {}) {
  const d = context.document || container?.ownerDocument || document;
  if (!container || !d?.createElement) return () => {};
  const c = context.client?.googleLibraryStatus
    ? {
        status: context.client.googleLibraryStatus,
        save: context.client.saveGoogleLibrary,
        verify: context.client.verifyGoogleLibrary,
      }
    : api(context.fetchImpl);

  const root = node(d, 'div', 'admin-google-library');
  const title = node(d, 'h2', 'admin-google-library-title', 'Google API Library');
  const badge = node(d, 'span', 'admin-google-library-demo', 'DEMO');
  const status = node(d, 'p', 'admin-google-library-status', 'Loading…');
  const facts = node(d, 'dl', 'admin-google-library-facts');
  const form = node(d, 'form', 'admin-google-library-form');

  const label = node(d, 'label', '', 'Google Maps API key');
  const input = node(d, 'input', 'admin-google-library-key');
  input.type = 'password';
  input.autocomplete = 'off';
  input.placeholder = 'AIza…';

  const geminiTitle = node(d, 'h3', '', 'Google Cloud Console · Gemini');
  const geminiStatus = node(d, 'p', 'admin-google-library-gemini-status', 'Loading…');
  geminiStatus.id = 'admin-google-library-gemini-status';
  const geminiLabel = node(d, 'label', '', 'Gemini API key (AI Studio / Live)');
  const geminiInput = node(d, 'input', 'admin-google-library-gemini-key');
  geminiInput.id = 'admin-google-library-gemini-key';
  geminiInput.type = 'password';
  geminiInput.autocomplete = 'off';
  geminiInput.placeholder = 'Paste Gemini key (stored server-side)';
  geminiLabel.setAttribute('for', 'admin-google-library-gemini-key');

  const eeTitle = node(d, 'h3', '', 'Earth Engine');
  const eeEmail = node(d, 'input', 'admin-google-library-ee-email');
  const eeProject = node(d, 'input', 'admin-google-library-ee-project');
  const eeKey = node(d, 'textarea', 'admin-google-library-ee-key');
  eeEmail.type = 'email';
  eeEmail.placeholder = 'service-account@project.iam.gserviceaccount.com';
  eeProject.placeholder = 'Earth Engine project ID';
  eeKey.rows = 4;
  eeKey.placeholder = 'PEM or full service-account JSON (stored server-side; blank keeps current)';

  const imTitle = node(d, 'h3', '', 'Immersive Stream for XR');
  const imProject = node(d, 'input', 'admin-google-library-im-project');
  const imLocation = node(d, 'input', 'admin-google-library-im-location');
  const imInstance = node(d, 'input', 'admin-google-library-im-instance');
  const imContent = node(d, 'input', 'admin-google-library-im-content');
  imProject.placeholder = 'Immersive project ID';
  imLocation.placeholder = 'Location (usually global)';
  imInstance.placeholder = 'Stream instance ID (optional)';
  imContent.placeholder = 'Stream content ID (optional)';

  const save = node(d, 'button', 'scene-btn', 'SAVE / UPDATE INTEGRATIONS');
  const verify = node(d, 'button', 'scene-btn', 'VERIFY GOOGLE INTEGRATIONS');
  const msg = node(d, 'p', 'admin-google-library-message');
  const list = node(d, 'div', 'admin-google-library-list');
  save.type = 'submit';
  verify.type = 'button';
  msg.hidden = true;

  label.append(input);
  geminiLabel.append(geminiInput);
  form.append(
    label,
    geminiTitle,
    geminiStatus,
    geminiLabel,
    eeTitle,
    eeEmail,
    eeProject,
    eeKey,
    imTitle,
    imProject,
    imLocation,
    imInstance,
    imContent,
    save,
  );

  function integrationText(e) {
    if (!e) return 'not configured';
    if (e.configured) return `configured${e.project ? ` · ${e.project}` : ''}`;
    return 'not configured';
  }

  function paintGemini(g) {
    geminiStatus.textContent = g?.present
      ? `PRESENT · ${g.source || 'admin'} · ${g.maskedKey || 'masked'} · Google Cloud Console`
      : 'KEY REQUIRED · Google Cloud Console';
    geminiStatus.classList.toggle('warn', !g?.present);
  }

  function paint(x) {
    badge.hidden = !x?.isDemo;
    status.textContent = x?.present
      ? `PRESENT · ${x.source} · ${x.maskedKey || 'masked'}`
      : 'KEY REQUIRED';
    status.classList.toggle('warn', !x?.present);
    paintGemini(x?.gemini);
    facts.textContent =
      `Last update: ${x?.updatedAt || '—'} · Last verify: ${x?.lastVerify?.status || '—'} · ` +
      `Earth Engine: ${integrationText(x?.integrations?.earthEngine)} · ` +
      `Immersive: ${integrationText(x?.integrations?.immersive)} · ` +
      `Gemini: ${x?.gemini?.present ? `present (${x.gemini.maskedKey || 'masked'})` : 'missing'}`;
    list.replaceChildren(
      ...catalogEntries().map((e) => {
        const r = node(d, 'div', 'admin-google-library-row');
        const state =
          e.id === 'earth-engine'
            ? integrationText(x?.integrations?.earthEngine)
            : e.id === 'immersive'
              ? integrationText(x?.integrations?.immersive)
              : x?.present
                ? 'key available'
                : 'key required';
        r.append(
          node(d, 'strong', '', e.name),
          node(d, 'span', '', `${e.slash} · ${state} · ${e.shortUsedFor}`),
        );
        return r;
      }),
    );
  }

  async function refresh() {
    try {
      paint(await c.status());
    } catch (e) {
      status.textContent = e.message;
    }
  }

  async function submit(e) {
    e.preventDefault();
    try {
      const body = {};
      const v = input.value.trim();
      if (v) {
        Object.assign(body, {
          apiKey: v,
          isDemo: v.startsWith('AIzaSyBHXDEN'),
          label: v.startsWith('AIzaSyBHXDEN') ? 'DEMO' : 'ADMIN',
        });
      }
      const gv = geminiInput.value.trim();
      if (gv) body.geminiApiKey = gv;
      if (eeEmail.value.trim() || eeProject.value.trim() || eeKey.value.trim()) {
        body.earthEngine = {
          clientEmail: eeEmail.value.trim(),
          project: eeProject.value.trim(),
          privateKey: eeKey.value,
        };
      }
      if (
        imProject.value.trim() ||
        imLocation.value.trim() ||
        imInstance.value.trim() ||
        imContent.value.trim()
      ) {
        body.immersive = {
          project: imProject.value.trim(),
          location: imLocation.value.trim(),
          instance: imInstance.value.trim(),
          content: imContent.value.trim(),
        };
      }
      if (!Object.keys(body).length) {
        throw Error('Enter a Maps key, Gemini key, or integration settings first.');
      }
      paint(await c.save(body));
      input.value = '';
      geminiInput.value = '';
      eeKey.value = '';
      msg.hidden = false;
      msg.textContent = 'Saved securely on the server.';
    } catch (err) {
      msg.hidden = false;
      msg.textContent = err.message;
    }
  }

  async function check() {
    try {
      const x = await c.verify();
      msg.hidden = false;
      msg.textContent =
        `Google verification · Aerial ${x.aerialView?.status || '—'} · ` +
        `Earth Engine ${x.earthEngine?.status || '—'} · Immersive ${x.immersive?.status || '—'}`;
      refresh();
    } catch (err) {
      msg.hidden = false;
      msg.textContent = err.message;
    }
  }

  form.addEventListener('submit', submit);
  verify.addEventListener('click', check);
  root.append(title, badge, status, facts, form, verify, msg, list);
  container.replaceChildren(root);
  refresh();
  return () => container.replaceChildren();
}

export default {
  id: 'google-library',
  label: 'Google API Library',
  description:
    'Google API catalog, Maps/EE/Immersive + Gemini (Google Cloud Console) credentials, and verification.',
  render: renderGoogleLibraryPane,
};
