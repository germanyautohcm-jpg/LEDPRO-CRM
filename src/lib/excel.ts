import * as XLSX from 'xlsx';
import { apiFetch } from './api';

export async function exportToExcel(
  rows: Record<string, unknown>[],
  sheetName: string,
  fileName: string,
  auditModule: string
): Promise<void> {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, `${fileName}.xlsx`);

  try {
    await apiFetch('/api/audit-export', {
      method: 'POST',
      body: JSON.stringify({
        module: auditModule,
        detail: `Xuất tệp ${fileName}.xlsx (${rows.length} dòng)`,
      }),
    });
  } catch {
    // non-blocking audit log
  }
}
