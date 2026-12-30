/** Validate public reports before any persistence. No URL is fetched by the server. */
export function parseDmcaReport(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const field = (name, min, max) => {
    const raw = value[name];
    if (typeof raw !== 'string') return null;
    const text = raw.trim();
    return text.length >= min && text.length <= max ? text : null;
  };
  const optional = (name, max) => value[name] == null ? '' : field(name, 0, max);
  const name = field('name', 2, 120);
  const email = field('email', 3, 254);
  const organization = optional('organization', 160);
  const category = value.category;
  const role = category === 'copyright' ? value.role : null;
  const previousReference = category === 'followup' ? optional('previousReference', 120) : '';
  const rawUrls = field('contentUrl', 8, 12000);
  const work = field('work', 2, 500);
  const message = field('message', 10, 5000);
  const signature = field('signature', 2, 120);
  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || organization === null || previousReference === null || !rawUrls || !work || !message || !signature || value.confirmed !== true || value.goodFaith !== true) return null;
  if (!['copyright', 'followup', 'other'].includes(category) || (category === 'copyright' && !['owner', 'representative'].includes(role))) return null;
  const lines = rawUrls.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > 10 || lines.some(line => line.length > 2000)) return null;
  try {
    const contentUrls = [...new Set(lines.map(line => {
      const url = new URL(line);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('URL invalide');
      return url.href;
    }))];
    return { name, email, organization, category, role, previousReference, contentUrl: contentUrls[0], contentUrls, work, message, signature, confirmed: true, goodFaith: true };
  } catch { return null; }
}
