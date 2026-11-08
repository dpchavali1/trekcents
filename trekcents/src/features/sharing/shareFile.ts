import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

const isExport = (name: string) => name.startsWith('MoniSplit-') && name.endsWith('.csv');

/** Account switch / deletion: an exported group report must not stay on the phone for the next account. Best effort. */
export function clearCsvExports(): void {
  try {
    for (const f of new Directory(Paths.cache).list()) {
      if (f instanceof File && isExport(f.name)) {
        try { f.delete(); } catch { /* already gone */ }
      }
    }
  } catch {
    // Cache folder unreadable; the OS may purge it anyway.
  }
}

export async function shareCsv(csv: string, sample: boolean) {
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const file = new File(Paths.cache, `MoniSplit-${sample ? 'SAMPLE' : 'PARTIAL'}-${Date.now()}.csv`);
  file.create(); file.write(csv);
  await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text' });
  // OS-managed cache survives long enough for the receiving application.
}
