export function parseDmcaReport(value: unknown): {
  name: string; email: string; organization: string; category: "copyright" | "followup" | "other";
  role: "owner" | "representative" | null; previousReference: string; contentUrl: string; contentUrls: string[];
  work: string; message: string; signature: string; confirmed: true; goodFaith: true;
} | null;
