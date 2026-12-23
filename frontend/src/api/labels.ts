/** QR labels (Task 17): an A4 PDF of 21 stickers; each QR opens the device on a phone (`/a/<asset code>`). */
import { downloadFile } from "./reports";

export const downloadLabels = (ids: readonly string[]): Promise<string> =>
  downloadFile(`/labels?${new URLSearchParams({ ids: ids.join(",") }).toString()}`, "itops-labels.pdf");
