export function adminDmcaNotices(reports: Array<{ _id?: unknown; status?: string; category?: string }>): Array<{
  id: string; kind: "adminDmca"; title: string; body: string; href: string; linkLabel: string; level: "warning";
}>;
