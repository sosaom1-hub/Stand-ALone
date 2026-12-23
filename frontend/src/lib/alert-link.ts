/** §56.5: the unknown-programs alert ends with a line "ดูรายการทั้งหมด: /clients?…". Only that exact shape becomes a link. */
const LINK = /^ดูรายการทั้งหมด: (\/clients\?[A-Za-z0-9/?=&#_-]*)$/;

export const alertLinkPath = (line: string): string | null => LINK.exec(line)?.[1] ?? null;
