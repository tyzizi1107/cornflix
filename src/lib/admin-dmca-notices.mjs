/** Return only the information needed by the notification center, never the
 * report contents or contact details. The caller must enforce admin auth. */
export function adminDmcaNotices(reports) {
  return reports.flatMap(report => {
    const reference = String(report?._id ?? '');
    if (!/^[a-f0-9]{24}$/i.test(reference) || report.status !== 'pending') return [];
    const category = report.category === 'followup' ? 'Une demande de suivi ou de contestation' : report.category === 'other' ? 'Un signalement de contenu' : 'Un signalement relatif aux droits d’auteur';
    return [{
      id: `admin-dmca-${reference}`,
      kind: 'adminDmca',
      title: 'Nouveau signalement DMCA',
      body: `${category} attend votre examen.`,
      href: `/administration/dmca?report=${reference}`,
      linkLabel: 'Consulter le signalement',
      level: 'warning',
    }];
  });
}
